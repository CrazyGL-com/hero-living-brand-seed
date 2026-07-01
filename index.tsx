import * as React from 'react';
import CrazyGLWrapper, {
	useContent,
	useHeroReady,
	type HeroComponentProps,
} from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';

/* ─────────────────────────────────────────────────────────────────────────
   Living Brand Seed — the user's logo grows from organic root-like
   contour lines and settles into its final filled form.

   Approach
     - Dual input via `loadLogo3D` (SVG / PNG silhouette OR GLB/GLTF).
     - SVG/PNG branch: each parsed THREE.Shape is sampled into a polyline
       (Shape.extractPoints + holes). The contour is rendered as a
       THREE.Line whose `setDrawRange` count is animated from 0 to total
       across the first ~70% of the grow window — reads as ink drawing
       itself in across the silhouette edge. After the contour is fully
       drawn, an ExtrudeGeometry'd fill mesh fades up in opacity over
       the last ~30%. Result: roots, then body.
     - GLB/GLTF branch: the loaded scene scales 0→1 with the same organic
       easing across the full grow window. No stroke pass (the model is
       already real geometry, drawing its silhouette would be ambiguous).
     - Pollen field: THREE.Points with a custom ShaderMaterial. Each pollen
       grain has a per-instance seed, base position, base opacity. The
       fragment shader renders a soft circular sprite; the vertex shader
       drifts each grain on a slow upward + sinusoidal-sideways path and
       opacity-pulses on per-grain phase. Cursor wind biases the
       horizontal motion proportional to (cursorX - 0.5) * windStrength.
     - Lighting: warm key (#ffd9a0) upper-left, soft fill (#fff5e2)
       hemispheric, amber accent rim (#f5a96b) lower-right.
     - Background: cream→peach vertical gradient on the stage element
       (CSS, not WebGL — keeps the canvas alpha clean for transparency).

   Easings
     - Stroke draw uses easeOutSine (relaxed pull, like ink settling).
     - GLB scale uses a smoothstep-ish elastic-light overshoot so the
       mark looks like it sprouts and settles, not "pops to size".
     - Pointer parallax + logo bob lerp with a tau of ~250 ms for
       weight-feel.

   References
     - SVG/PNG silhouette pipeline reuses `loadLogo3D` from @crazygl/core,
       same as hero-extruded-logo-monolith.
     - THREE.Line + setDrawRange is the canonical "draw a polyline
       progressively" pattern (three.js examples webgl_lines_dashed
       variant; here without the dash pass).
     - Pollen sprite shader is a 1-tap radial alpha falloff —
       inverse-square-ish smooth disc, additive over the cream bg so it
       glows lightly.

   Coordinate spaces
     fragCoord  — pixel coords on the canvas [0..res.x] × [0..res.y]
     ndc        — Three normalised device coords [-1..1]²
     world      — Three scene world units; logo near origin, camera at
                  (0, 0, 4.5), looking at origin.
     logoLocal  — logo's own bbox-centred XY space, roughly [-1, +1]².
     u_input    — runtime pointer 0..1 (top-left origin); mapped to
                  small yaw / pitch on the logo group + wind bias on
                  the pollen.
   ───────────────────────────────────────────────────────────────────── */

const ThreeStage = React.lazy(() => import('./ThreeStage'));

type LayoutMode = 'centered' | 'content-left' | 'content-right';

function LivingBrandSeedHero(props: HeroComponentProps) {
	const {
		size,
		input,
		reducedMotion,
		rootRef,
		layout = 'content-left' as LayoutMode,
		logo = 'https://crazygl.com/samples/crazygl.png',
		useGlbMaterials = true,
		logoColor = '#312f2e',
		logoSize = 0.54,
		growDuration = 3.5,
		replayInterval = 12,
		pollenCount = 85,
		pollenColor = '#f5c97a',
		pollenSpeed = 0.5,
		pollenSize = 1.55,
		windStrength = 1.56,
		pointerParallax = 0.5,
		transparentBackground = false,
		bgTop = '#fff4e2',
		bgBottom = '#f4cfae',
	} = props as any;

	const content = useContent(props);
	useHeroReady(props);
	const [mounted, setMounted] = React.useState(false);
	React.useEffect(() => setMounted(true), []);

	const contentAlign: React.CSSProperties =
		layout === 'content-left'
			? { justifyContent: 'flex-start', textAlign: 'left' }
			: layout === 'content-right'
				? { justifyContent: 'flex-end', textAlign: 'right' }
				: { justifyContent: 'center', textAlign: 'center' };

	const bgStyle: React.CSSProperties = transparentBackground
		? { background: 'transparent' }
		: { background: `linear-gradient(180deg, ${bgTop} 0%, ${bgBottom} 100%)` };

	return (
		<>
			<crazygl-stage
				style={
					{ position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden', ...bgStyle } as React.CSSProperties
				}
			>
				{mounted ? (
					<React.Suspense fallback={null}>
						<ThreeStage
							rootRef={rootRef}
							size={size}
							input={input}
							reducedMotion={reducedMotion}
							layout={layout}
							logo={logo}
							useGlbMaterials={useGlbMaterials}
							logoColor={logoColor}
							logoSize={logoSize}
							growDuration={growDuration}
							replayInterval={replayInterval}
							pollenCount={pollenCount}
							pollenColor={pollenColor}
							pollenSpeed={pollenSpeed}
							pollenSize={pollenSize}
							windStrength={windStrength}
							pointerParallax={pointerParallax}
							transparentBackground={transparentBackground}
						/>
					</React.Suspense>
				) : null}
			</crazygl-stage>
			<crazygl-content
				style={
					{
						position: 'absolute',
						inset: 0,
						display: 'flex',
						alignItems: 'center',
						zIndex: 1,
						pointerEvents: 'none',
						...contentAlign,
					} as React.CSSProperties
				}
			>
				<div className="crazygl-lbs-content">{content.node}</div>
			</crazygl-content>
		</>
	);
}

export { metadata };
export default function LivingBrandSeed(props: any) {
	return <CrazyGLWrapper hero={LivingBrandSeedHero} metadata={metadata as any} {...props} />;
}
