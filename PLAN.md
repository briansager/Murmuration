# Murmuration Synth — Interactive Audiovisual Flow-Field Instrument

## 1. Product Concept
A browser-based, playable audiovisual instrument that evolves a curl-noise particle murmuration into an interactive Web Audio synthesizer. Users sculpt a living flock with mouse or touch while the simulation generates harmonic ambient audio in real time—plus optional microphone/audio-file reactivity and zero-backend URL preset sharing.

## 2. Zero-Cost Tech Stack
- **Framework:** React + Vite + TypeScript
- **Styling & Motion:** Tailwind CSS v4 (`@tailwindcss/vite`), Framer Motion
- **Graphics:** HTML5 Canvas 2D (HiDPI / `devicePixelRatio` aware, batched rendering)
- **Audio:** Native Web Audio API (built-in polyphonic synth + optional `AnalyserNode` for mic/file input)
- **Hosting:** GitHub Pages via GitHub Actions ($0, zero backend/APIs)

## 3. Architecture & Key Upgrades Over v1
- **Single `requestAnimationFrame` Loop:** `deltaTime`-normalized physics (consistent speed on 60Hz and 120Hz+ displays) with clean pause that halts both physics and trail fade.
- **Coarse Flow-Field Grid:** Pre-compute 2-octave curl noise on a lightweight grid per frame and bilinearly sample per particle to eliminate per-particle trig bottlenecks.
- **Spatial Hash Grid:** O(n) neighbor lookup so separation forces and constellation lines connect genuinely adjacent particles.
- **Unified Pointer Events:** Full mouse + touch support with click-vs-hold threshold so releasing a repel gesture never fires an accidental shockwave.
- **Leak-Free Audio Lifecycle:** Single managed `AudioContext` with explicit start/mute/disconnect cleanup for synth, mic, and audio-file sources.
- **URL-Hash Presets:** Serialize synth scale, timbre, turbulence, trail length, and color palette into `window.location.hash` for instant link sharing.

## 4. Milestones

### Milestone 1: Core Simulation Engine & App Shell
- Initialize Vite + React + TypeScript + Tailwind CSS v4 (`@tailwindcss/vite`).
- Implement HiDPI full-viewport Canvas 2D component (`src/engine/Simulation.ts`).
- Build coarse curl-noise flow field, spatial hash grid for neighbor links/separation, and `deltaTime` physics.
- Add unified Pointer Events (move = attract, hold > 200ms = repel, tap/click < 200ms = shockwave), `Space` true-pause, and `R` scatter/randomize.
- Minimal floating top-left title + bottom-left keyboard/pointer hint.

### Milestone 2: Web Audio Synth, Reactivity & Control Dock
- Build `src/audio/SynthEngine.ts`: native Web Audio polyphonic synth with selectable musical scales, soft attack/release envelopes, low-pass filter, and feedback delay.
- Trigger notes musically from shockwaves, high-velocity particle clusters, and pointer gestures.
- Add optional audio-reactive mode (Microphone or local Audio File upload) with clean disconnect/teardown and live radial spectrum overlay.
- Build a collapsible Framer Motion control dock (Scale, Mode, Turbulence, Palette, Mute/Audio Source, Share Link).
- Implement URL-hash state encoding/decoding (`#patch=...`).

### Milestone 3: Responsive QA, Deployment & Portfolio Polish
- Tune particle counts and touch ergonomics for mobile viewports.
- Add performance HUD toggle (FPS + particle count) and verify smooth 60fps.
- Configure `vite.config.ts` `base` path and `.github/workflows/deploy.yml` for automated GitHub Pages deployment.
- Add SEO/OpenGraph metadata in `index.html` and write a clean `README.md` with controls, architecture notes, and live demo link.