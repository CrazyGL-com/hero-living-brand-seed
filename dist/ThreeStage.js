import { jsx as _jsx } from "react/jsx-runtime";
import * as React from 'react';
import * as THREE from 'three';
import { useHeroAnimationFrame, useHeroAssetGate } from '@crazygl/core';
import { loadLogo3D } from '@crazygl/core/three/loadLogo3D';
/* Pollen field — instanced THREE.Points with a custom ShaderMaterial.
 *
 * Per-vertex attributes:
 *   aBasePos    — base XY position in clip-ish range [-1.6, +1.6]² + a
 *                 base Z near 0; randomised once at mount.
 *   aSeed       — per-grain random in [0, 1] driving phase + size jitter.
 *
 * Uniforms:
 *   uTime         — seconds since mount.
 *   uPxScale      — DPR × user pollenSize × DPR-safe canvas scale; multiplied
 *                   into gl_PointSize.
 *   uSpeed        — base drift speed.
 *   uWind         — signed horizontal wind force from cursor.
 *   uColor        — pollen tint.
 *   uOpacity      — global opacity scalar (lets us fade pollen with
 *                   reducedMotion or stage transitions).
 *
 * Fragment renders a soft radial disc. No alpha-cutoff; relies on additive
 * blending against the warm bg to read as glowy specks.
 */
const POLLEN_VERTEX = /* glsl */ `
	uniform float uTime;
	uniform float uPxScale;
	uniform float uSpeed;
	uniform float uWind;
	attribute vec3 aBasePos;
	attribute float aSeed;
	varying float vOpacity;
	varying float vSeed;

	// 2D pseudo-rotated drift per grain. Slow vertical rise + sinusoidal
	// sideways sway. Wind biases the sideways amplitude AND adds a
	// horizontal drift term so the cursor "blows" pollen.
	void main() {
		float t = uTime;
		float s = aSeed;
		// Per-grain phase offsets so grains don't drift in lockstep.
		float phaseY = s * 6.2831;
		float phaseX = s * 9.42 + 1.7;
		// Vertical motion: slow upward, wraps via fract.
		float rise = fract(s + t * uSpeed * 0.07);
		// World-Y in [-1.6, +1.6] anchored at aBasePos.y + rise band.
		float y = aBasePos.y + (rise - 0.5) * 2.6;
		// Horizontal sway, amplitude grows slightly with wind.
		float swayAmp = 0.18 + abs(uWind) * 0.22;
		float sway = sin(t * (0.5 + 0.4 * s) + phaseX) * swayAmp;
		// Wind pushes a slow constant-direction drift on top.
		float windDrift = uWind * (0.55 + 0.4 * s) * sin(t * 0.6 + phaseY) * 0.35
		                + uWind * (0.6 + 0.4 * s) * 0.15;
		float x = aBasePos.x + sway + windDrift;
		// Z stays small but jitters so depth-fade reads.
		float z = aBasePos.z + sin(t * 0.3 + phaseY) * 0.25;

		vec4 mv = modelViewMatrix * vec4(x, y, z, 1.0);
		gl_Position = projectionMatrix * mv;

		// Size: depth-attenuated. Closer = bigger.
		float dist = max(0.001, -mv.z);
		gl_PointSize = uPxScale * (3.5 + 6.0 * (1.0 / dist));

		// Opacity pulse: per-grain sine, never hits 0 fully (keeps the
		// field alive). Combined with depth-fade so far grains read as
		// atmosphere.
		float pulse = 0.55 + 0.45 * sin(t * (0.9 + 0.6 * s) + phaseY);
		float depthFade = clamp(1.0 - (dist - 3.0) * 0.3, 0.0, 1.0);
		vOpacity = pulse * depthFade;
		vSeed = s;
	}
`;
const POLLEN_FRAGMENT = /* glsl */ `
	precision highp float;
	uniform vec3 uColor;
	uniform float uOpacity;
	varying float vOpacity;
	varying float vSeed;

	void main() {
		// gl_PointCoord is [0,1]; centre the disc at 0.5.
		vec2 p = gl_PointCoord - 0.5;
		float r = length(p);
		// Soft radial falloff. The inner core stays bright, falls off
		// gently to zero at r = 0.5.
		float core = smoothstep(0.5, 0.04, r);
		float halo = smoothstep(0.5, 0.18, r) * 0.4;
		float a = (core + halo) * vOpacity * uOpacity;
		if (a <= 0.001) discard;
		// Slight per-grain hue jitter — warmer for some, cooler-amber for
		// others, so the field doesn't read as a single uniform tint.
		float warm = 0.85 + 0.25 * vSeed;
		vec3 col = uColor * warm;
		gl_FragColor = vec4(col, a);
	}
`;
// Build a hex string into a THREE.Color.
function hexToColor(hex) {
    return new THREE.Color(hex);
}
// Convert a Shape (and its holes) into a list of polylines — one per
// outer ring + one per hole. Each polyline is an Array<Vector2> sampled
// densely enough for the contour stroke to look smooth on screen.
function shapesToPolylines(shapes) {
    const out = [];
    for (const s of shapes) {
        const { shape, holes } = s.extractPoints(48);
        if (shape.length >= 3) {
            // Close the loop so the stroke meets back at the start.
            const closed = shape.slice();
            closed.push(closed[0].clone());
            out.push(closed);
        }
        for (const h of holes) {
            if (h.length < 3)
                continue;
            const closed = h.slice();
            closed.push(closed[0].clone());
            out.push(closed);
        }
    }
    return out;
}
// Concatenate polylines into a single LineSegments-friendly position
// buffer + a parallel "cumulative length" array so we can clip via
// setDrawRange(0, count) where count grows linearly with the drawn
// fraction of the total contour length.
function polylinesToBuffer(polylines, z) {
    // We render with THREE.Line using "LineStrip" semantics PER polyline.
    // To collapse N polylines into a single draw, we use LineSegments
    // instead: emit each polyline as a sequence of [v0,v1, v1,v2, ...]
    // segment pairs. setDrawRange then clips at vertex count which
    // corresponds to "how many segments are revealed".
    const segments = [];
    for (const pl of polylines) {
        for (let i = 1; i < pl.length; i++) {
            segments.push({ a: pl[i - 1], b: pl[i] });
        }
    }
    const positions = new Float32Array(segments.length * 2 * 3);
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const j = i * 6;
        positions[j + 0] = seg.a.x;
        positions[j + 1] = seg.a.y;
        positions[j + 2] = z;
        positions[j + 3] = seg.b.x;
        positions[j + 4] = seg.b.y;
        positions[j + 5] = z;
    }
    return { positions, segments };
}
// Eased "organic" 0..1. easeOutCubic — feels like growth settling rather
// than a linear sweep.
function easeOutCubic(t) {
    const c = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - c, 3);
}
// Light overshoot ease for GLB scale-in. Reads as "sprout + settle".
function easeOutBackLight(t) {
    const c = Math.max(0, Math.min(1, t));
    const s = 1.4;
    const x = c - 1;
    return 1 + (s + 1) * x * x * x + s * x * x;
}
export default function ThreeStage(props) {
    const { rootRef, size, input, reducedMotion, layout, logo, useGlbMaterials, logoColor, logoSize, growDuration, replayInterval, pollenCount, pollenColor, pollenSpeed, pollenSize, windStrength, pointerParallax, transparentBackground, } = props;
    // Hold the hero "not ready" until the 3D logo asset (SVG/PNG/GLB) has been
    // fetched and parsed by loadLogo3D — the DOM can't observe this load.
    const [assetReady, setAssetReady] = React.useState(false);
    useHeroAssetGate(assetReady);
    const canvasRef = React.useRef(null);
    const rendererRef = React.useRef(null);
    const sceneRef = React.useRef(null);
    const cameraRef = React.useRef(null);
    // Logo group — translated for layout, rotated for parallax + bob.
    const logoGroupRef = React.useRef(null);
    const logoNodeRef = React.useRef(null);
    // Pollen
    const pollenRef = React.useRef(null);
    const pollenMaterialRef = React.useRef(null);
    const pollenAllocatedRef = React.useRef(0);
    // Animation refs (no per-frame allocation).
    const yawRef = React.useRef(0);
    const pitchRef = React.useRef(0);
    const bobYRef = React.useRef(0);
    const windRef = React.useRef(0);
    const growStartRef = React.useRef(0); // performance.now-style ms at start of current grow.
    const lastReplayRef = React.useRef(0);
    const mountTimeRef = React.useRef(0);
    const elapsedRef = React.useRef(0);
    // One-time scene setup.
    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas)
            return;
        const renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            premultipliedAlpha: false,
            powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.setClearColor(0x000000, 0);
        rendererRef.current = renderer;
        const scene = new THREE.Scene();
        sceneRef.current = scene;
        const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
        camera.position.set(0, 0, 4.5);
        camera.lookAt(0, 0, 0);
        cameraRef.current = camera;
        // Lighting — warm key + soft fill + amber rim.
        // Hemi fill stands in for soft sky-from-above bounce.
        const hemi = new THREE.HemisphereLight(0xfff5e2, 0xb98c5e, 0.85);
        scene.add(hemi);
        const key = new THREE.DirectionalLight(0xffd9a0, 1.6);
        key.position.set(-3.2, 4.0, 3.5);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xf5a96b, 0.9);
        rim.position.set(3.0, -1.2, -2.0);
        scene.add(rim);
        const logoGroup = new THREE.Group();
        scene.add(logoGroup);
        logoGroupRef.current = logoGroup;
        mountTimeRef.current = performance.now();
        growStartRef.current = performance.now();
        lastReplayRef.current = performance.now();
        return () => {
            renderer.dispose();
            // Dispose logo geometry.
            const node = logoNodeRef.current;
            if (node) {
                if (node.kind === 'shapes') {
                    node.strokeLine.geometry.dispose();
                    node.strokeMaterial.dispose();
                    node.fillMesh.geometry.dispose();
                    node.fillMaterial.dispose();
                }
                else {
                    node.object.traverse((c) => {
                        if (c.isMesh)
                            c.geometry?.dispose?.();
                    });
                }
            }
            // Dispose pollen.
            pollenRef.current?.geometry.dispose();
            pollenMaterialRef.current?.dispose();
            rendererRef.current = null;
            sceneRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // Size sync.
    React.useEffect(() => {
        const renderer = rendererRef.current;
        const camera = cameraRef.current;
        if (!renderer || !camera)
            return;
        const w = Math.max(1, Math.floor(size.width));
        const h = Math.max(1, Math.floor(size.height));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }, [size.width, size.height]);
    // Build / rebuild pollen field when count or colour change.
    React.useEffect(() => {
        const scene = sceneRef.current;
        if (!scene)
            return;
        const count = Math.max(0, Math.floor(pollenCount));
        // If material exists, just push uniform updates that don't need rebuild.
        const existingMat = pollenMaterialRef.current;
        if (existingMat) {
            existingMat.uniforms.uColor.value.set(pollenColor);
            existingMat.uniforms.uSpeed.value = pollenSpeed;
        }
        // If count matches, no rebuild.
        if (pollenAllocatedRef.current === count && pollenRef.current)
            return;
        // Tear down existing pollen.
        if (pollenRef.current) {
            scene.remove(pollenRef.current);
            pollenRef.current.geometry.dispose();
            pollenRef.current = null;
        }
        if (existingMat) {
            existingMat.dispose();
            pollenMaterialRef.current = null;
        }
        if (count === 0) {
            pollenAllocatedRef.current = 0;
            return;
        }
        const geom = new THREE.BufferGeometry();
        // Dummy position attribute — required by three.js even though we
        // pull real positions from aBasePos. Using zeros so the bbox is
        // trivial (we disable frustum culling on the Points object).
        const dummy = new Float32Array(count * 3);
        const base = new Float32Array(count * 3);
        const seeds = new Float32Array(count);
        // Deterministic-ish seeded RNG so the pattern is stable across
        // reloads (useStableSeed not threaded here, but render is purely
        // visual — recomputing per-mount is fine).
        let seed = 1234567 + count * 7919;
        const rand = () => {
            seed = (seed * 9301 + 49297) % 233280;
            return seed / 233280;
        };
        for (let i = 0; i < count; i++) {
            const j = i * 3;
            base[j + 0] = (rand() - 0.5) * 4.2; // wider than the view so wind drift can carry grains across
            base[j + 1] = (rand() - 0.5) * 2.6;
            base[j + 2] = (rand() - 0.5) * 1.4;
            seeds[i] = rand();
        }
        geom.setAttribute('position', new THREE.BufferAttribute(dummy, 3));
        geom.setAttribute('aBasePos', new THREE.BufferAttribute(base, 3));
        geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
        const mat = new THREE.ShaderMaterial({
            vertexShader: POLLEN_VERTEX,
            fragmentShader: POLLEN_FRAGMENT,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            uniforms: {
                uTime: { value: 0 },
                uPxScale: { value: 1 },
                uSpeed: { value: pollenSpeed },
                uWind: { value: 0 },
                uColor: { value: hexToColor(pollenColor) },
                uOpacity: { value: 1 },
            },
        });
        pollenMaterialRef.current = mat;
        const points = new THREE.Points(geom, mat);
        points.frustumCulled = false;
        scene.add(points);
        pollenRef.current = points;
        pollenAllocatedRef.current = count;
    }, [pollenCount, pollenColor, pollenSpeed]);
    // Push live uniform updates that DON'T require rebuild.
    React.useEffect(() => {
        const mat = pollenMaterialRef.current;
        if (!mat)
            return;
        mat.uniforms.uColor.value.set(pollenColor);
    }, [pollenColor]);
    React.useEffect(() => {
        const mat = pollenMaterialRef.current;
        if (!mat)
            return;
        mat.uniforms.uSpeed.value = pollenSpeed;
    }, [pollenSpeed]);
    // Load + build the logo. Runs on logo URL change OR useGlbMaterials toggle
    // (the toggle affects which materials apply to a loaded GLB scene).
    React.useEffect(() => {
        const group = logoGroupRef.current;
        if (!group)
            return;
        const controller = new AbortController();
        loadLogo3D(logo, {
            signal: controller.signal,
            svgCurveResolution: 64,
            maxRasterGrid: 220,
        })
            .then((result) => {
            if (controller.signal.aborted)
                return;
            // Tear down previous logo node.
            const prev = logoNodeRef.current;
            if (prev) {
                group.remove(prev.container);
                if (prev.kind === 'shapes') {
                    prev.strokeLine.geometry.dispose();
                    prev.strokeMaterial.dispose();
                    prev.fillMesh.geometry.dispose();
                    prev.fillMaterial.dispose();
                }
                else {
                    prev.object.traverse((c) => {
                        if (c.isMesh)
                            c.geometry?.dispose?.();
                    });
                }
                logoNodeRef.current = null;
            }
            const container = new THREE.Group();
            if (result.kind === 'shapes') {
                if (result.shapes.length === 0) {
                    console.warn('[living-brand-seed] no shapes parsed from', logo);
                    setAssetReady(true);
                    return;
                }
                // Build polylines for the stroke pass.
                const polylines = shapesToPolylines(result.shapes);
                const buf = polylinesToBuffer(polylines, 0.02);
                const lineGeom = new THREE.BufferGeometry();
                lineGeom.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
                // Each segment is 2 vertices; setDrawRange clips at vertex count.
                const totalVerts = buf.segments.length * 2;
                lineGeom.setDrawRange(0, 0);
                const lineMat = new THREE.LineBasicMaterial({
                    color: hexToColor(logoColor),
                    transparent: true,
                    opacity: 0.95,
                    // LineBasicMaterial linewidth is ignored on most platforms but
                    // set it anyway so platforms that do honour it get a slightly
                    // thicker stroke (reads more like ink).
                    linewidth: 1.5,
                });
                const line = new THREE.LineSegments(lineGeom, lineMat);
                container.add(line);
                // Build the fill mesh — flat extrude with zero depth (so it
                // reads as 2D paper-cut against the bg). depth=0.0001 keeps
                // ExtrudeGeometry happy without producing visible thickness.
                const fillGeom = new THREE.ExtrudeGeometry(result.shapes, {
                    depth: 0.001,
                    bevelEnabled: false,
                    curveSegments: 32,
                    steps: 1,
                });
                fillGeom.translate(0, 0, -0.0005);
                const fillMat = new THREE.MeshBasicMaterial({
                    color: hexToColor(logoColor),
                    transparent: true,
                    opacity: 0,
                    side: THREE.DoubleSide,
                });
                const fillMesh = new THREE.Mesh(fillGeom, fillMat);
                container.add(fillMesh);
                // Normalise: loadLogoShapes returns shapes in roughly [-1,+1]
                // already. Centre + fit so the longest axis is ~1.5 world units.
                // We apply user logoSize on top in the rAF loop.
                container.scale.setScalar(1.5);
                group.add(container);
                logoNodeRef.current = {
                    kind: 'shapes',
                    container,
                    strokeLine: line,
                    strokeMaterial: lineMat,
                    fillMesh,
                    fillMaterial: fillMat,
                    strokeSegmentCount: totalVerts,
                    aspect: result.aspect,
                };
            }
            else {
                // GLB / GLTF branch.
                const sceneRoot = result.object;
                if (!useGlbMaterials) {
                    const override = new THREE.MeshStandardMaterial({
                        color: hexToColor(logoColor),
                        metalness: 0.1,
                        roughness: 0.6,
                    });
                    sceneRoot.traverse((c) => {
                        if (c.isMesh)
                            c.material = override;
                    });
                }
                container.add(sceneRoot);
                container.scale.setScalar(1.5);
                group.add(container);
                logoNodeRef.current = {
                    kind: 'object',
                    container,
                    object: sceneRoot,
                    aspect: result.aspect,
                };
            }
            // Reset grow timing whenever the logo changes — a freshly loaded
            // asset should announce itself with a full grow cycle.
            growStartRef.current = performance.now();
            lastReplayRef.current = performance.now();
            setAssetReady(true);
        })
            .catch((err) => {
            if (controller.signal.aborted)
                return;
            console.warn('[living-brand-seed] logo load failed:', err);
            setAssetReady(true);
        });
        return () => controller.abort();
    }, [logo, useGlbMaterials, logoColor]);
    // Push live colour updates onto an already-loaded shapes-branch logo
    // (avoid rebuilding geometry for a colour-only tweak).
    React.useEffect(() => {
        const node = logoNodeRef.current;
        if (!node || node.kind !== 'shapes')
            return;
        node.strokeMaterial.color.set(logoColor);
        node.fillMaterial.color.set(logoColor);
    }, [logoColor]);
    // Compute layout X offset for the logo group.
    const layoutOffsetX = layout === 'content-left' ? 1.05 : layout === 'content-right' ? -1.05 : 0;
    // rAF loop. Allocate-once: no per-frame `new` calls. Uses delta from
    // the helper for frame-rate independent integration.
    useHeroAnimationFrame(rootRef, ({ delta }) => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        if (!renderer || !scene || !camera)
            return;
        const now = performance.now();
        elapsedRef.current += delta;
        // === Pointer parallax + bob ===
        const px = (input?.x ?? 0.5) - 0.5; // -0.5..0.5
        const py = (input?.y ?? 0.5) - 0.5;
        const tgtYaw = px * 0.35 * pointerParallax;
        const tgtPitch = -py * 0.18 * pointerParallax;
        const tgtBob = -py * 0.12 * pointerParallax;
        // Time-constant smoothing — ~250ms tau.
        const lerp = 1 - Math.exp(-delta / 0.25);
        yawRef.current += (tgtYaw - yawRef.current) * lerp;
        pitchRef.current += (tgtPitch - pitchRef.current) * lerp;
        bobYRef.current += (tgtBob - bobYRef.current) * lerp;
        // Cursor wind: x-only, signed. Smoothed for inertia.
        const tgtWind = px * 2 * windStrength;
        windRef.current += (tgtWind - windRef.current) * lerp;
        // Subtle ambient bob (independent of cursor) for "alive on a still page".
        const ambientBob = Math.sin(elapsedRef.current * 0.6) * 0.04;
        const group = logoGroupRef.current;
        if (group) {
            group.position.x = layoutOffsetX;
            group.position.y = bobYRef.current + ambientBob;
            group.rotation.y = yawRef.current;
            group.rotation.x = pitchRef.current;
        }
        // === Grow animation ===
        const dur = Math.max(0.1, growDuration);
        // Replay logic. If replayInterval > 0, every (interval + dur) starts
        // a new grow cycle. While growing, freeze the timer so the cycle
        // doesn't restart mid-animation.
        const sinceGrowStart = (now - growStartRef.current) / 1000;
        if (replayInterval > 0 && sinceGrowStart > dur) {
            const sinceLast = (now - lastReplayRef.current) / 1000;
            if (sinceLast >= replayInterval) {
                growStartRef.current = now;
                lastReplayRef.current = now;
            }
        }
        else if (replayInterval > 0 && sinceGrowStart <= dur) {
            // keep lastReplayRef anchored at the start of THIS cycle so the
            // next replay measures from cycle start.
            lastReplayRef.current = growStartRef.current;
        }
        const growPhase = Math.max(0, Math.min(1, sinceGrowStart / dur));
        const node = logoNodeRef.current;
        if (node) {
            if (node.kind === 'shapes') {
                // 0..0.7 → stroke draws in; 0.7..1.0 → fill fades up.
                const strokeT = Math.min(1, growPhase / 0.7);
                const fillT = Math.max(0, (growPhase - 0.7) / 0.3);
                const drawCount = Math.max(2, Math.floor(easeOutCubic(strokeT) * node.strokeSegmentCount));
                node.strokeLine.geometry.setDrawRange(0, drawCount);
                // Stroke opacity dips slightly as fill arrives so the eye
                // transitions to the body.
                node.strokeMaterial.opacity =
                    0.95 * (1 - 0.55 * easeOutCubic(fillT));
                node.fillMaterial.opacity = 0.92 * easeOutCubic(fillT);
                // Container scale: start at 0.85 and ease to 1 over the
                // stroke phase for a "growing toward you" feel.
                const settleScale = 0.85 + 0.15 * easeOutCubic(strokeT);
                node.container.scale.setScalar(1.5 * settleScale * logoSize);
            }
            else {
                // GLB: scale 0→1 with overshoot ease over the full duration.
                const s = easeOutBackLight(growPhase);
                node.container.scale.setScalar(Math.max(0.001, 1.5 * s * logoSize));
            }
        }
        // === Pollen uniforms ===
        const pmat = pollenMaterialRef.current;
        if (pmat) {
            pmat.uniforms.uTime.value = elapsedRef.current;
            pmat.uniforms.uWind.value = windRef.current;
            // DPR-aware px scale. PointSize is in pixels.
            const dpr = renderer.getPixelRatio();
            pmat.uniforms.uPxScale.value = dpr * pollenSize * 0.9;
            // Pause-ish under reducedMotion: freeze time, keep grains visible.
            if (reducedMotion) {
                // hold uTime at 0 so the field is static.
                pmat.uniforms.uTime.value = 0;
                pmat.uniforms.uWind.value = 0;
            }
            pmat.uniforms.uOpacity.value = transparentBackground ? 0.85 : 1.0;
        }
        // Reduced-motion: freeze grow at fully-settled state.
        if (reducedMotion && node) {
            if (node.kind === 'shapes') {
                node.strokeLine.geometry.setDrawRange(0, node.strokeSegmentCount);
                node.strokeMaterial.opacity = 0.0;
                node.fillMaterial.opacity = 0.92;
                node.container.scale.setScalar(1.5 * logoSize);
            }
            else {
                node.container.scale.setScalar(1.5 * logoSize);
            }
            // Cancel parallax bob under reduced motion.
            if (group) {
                group.position.y = 0;
                group.rotation.set(0, 0, 0);
            }
        }
        renderer.render(scene, camera);
    });
    return (_jsx("canvas", { ref: canvasRef, className: "crazygl-lbs-canvas", "aria-hidden": "true" }));
}
