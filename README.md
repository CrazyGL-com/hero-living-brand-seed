<sub>*Hero made by [@ybouane](https://x.com/ybouane).*</sub>
<p align="center">
  <img src="https://crazygl.com/heroes/hero-living-brand-seed/banner-full.png" alt="Living Brand Seed" width="640">
</p>

# @crazygl/hero-living-brand-seed

Your logo grows from delicate organic contour lines — like roots reaching across paper — then settles into its solid form beside the heading. Warm cream backdrop, drifting amber pollen, and a cursor-driven breeze keep the scene quietly alive.

## Demo
[Living Brand Seed](https://crazygl.com/hero/living-brand-seed)

## Install

```bash
npm install @crazygl/hero-living-brand-seed
```

## Usage

```tsx
import LivingBrandSeed from '@crazygl/hero-living-brand-seed';

export default function Page() {
  return (
    <LivingBrandSeed
      logo="https://example.com/logo.svg"
      heading={"Grow something\nworth keeping."}
      growDuration={3.5}
      pollenColor="#f5c97a"
    />
  );
}
```

## Customise

- **Logo** — `logo` (SVG/PNG silhouette stroked-then-filled, or a GLB/GLTF scaled from a seed), `logoColor` (stroke + fill tint), `logoSize`, `useGlbMaterials`.
- **Growth** — `growDuration` (seed-to-settled time; the 70/30 stroke-to-fill split holds across the range), `replayInterval` (seconds between replays; 0 = grow once).
- **Pollen** — `pollenCount`, `pollenColor`, `pollenSpeed`, `pollenSize`, `windStrength` (how hard the cursor blows the grains sideways).
- **Layout & motion** — `layout` (centered / content-left / content-right), `pointerParallax` (logo tilt + bob toward the cursor).
- **Background & type** — `transparentBackground`, `bgTop`/`bgBottom`, `headingFontFamily`.

## Best for

- Wellness, meditation, and slow-living brands
- Sustainability and hand-made / artisanal sites
- Education and coaching platforms
- Anything that wants to feel grown rather than rendered



This hero is part of [CrazyGL](https://crazygl.com), a collection of production-ready WebGL, canvas, 3D, and typography effects. Every CrazyGL hero ships with an agent-ready `SKILL.md` file that helps developers and coding agents adapt the effect into custom landing pages and interactive experiences.
