# Murmuration

An interactive, browser-based audiovisual instrument that pairs a real-time 2-octave curl-noise particle simulation with a native Web Audio polyphonic synthesizer and live audio reactivity—100% client-side with zero backend dependencies.

**Live Demo:** [https://briansager.github.io/Murmuration/](https://briansager.github.io/Murmuration/)

---

## Key Features

- **HiDPI Curl-Noise Particle Field:** Smooth, divergence-free swirling streams with frame-rate-independent physics (`deltaTime` clamped to `<= 0.05s`) for identical motion on 60Hz and 120Hz+ displays.
- **Built-In Polyphonic Web Audio Synth:** Playable ambient instrument with 4 musical scales (`Pentatonic`, `Lydian`, `Minor`, `Hirajoshi`), 3 timbres (`Glass`, `Warm`, `Ethereal`), feedback delay, master dynamics compression, and voice-limiting (`max 9 voices`).
- **Live Audio Reactivity:** Switch seamlessly between `Synth`, `Mic` (`getUserMedia`), local `Audio File` playback, or `Muted`. In `Mic`/`File` modes, particles orbit gracefully around a center radial spectrum ring while pulsing with bass and highs.
- **Collapsible Glassmorphic Control Dock:** Live-tune turbulence, trail length, curated palettes (`Nebula`, `Bioluminescent`, `Solar`, `Monochrome`), scale, and timbre without resetting the flock.
- **Zero-Backend Preset Sharing:** Encode and share your exact visual + synth patch directly in the URL hash (`#patch=...`).

---

## Controls

| Input | Action |
| :--- | :--- |
| **Move / Drag** | Attract nearby particles (triggers soft melodic plucks in Synth mode) |
| **Hold (`> 200ms`)** | Continuous repel field |
| **Quick Click / Tap** | Spawn a decaying radial shockwave (triggers a 3-note chord swell in Synth mode) |
| **`Space`** | True pause / resume (freezes both physics and trail fade) |
| **`R`** | Randomize flow-field seed and scatter particles |
| **`P`** | Toggle minimal top-right Performance HUD (smoothed FPS + particle count) |

---

## Architecture Highlights

- **Coarse 2D Flow-Field Grid (`src/engine/Simulation.ts`):** Evaluates 2-octave 3D scalar noise once per `40px` grid vertex, computes discrete curl via central differences, and bilinearly interpolates forces per particle—decoupling noise cost from particle count.
- **Zero-Allocation Spatial Hash Grid:** Flat `Int32Array` linked lists (`65px` cells) provide O(n) neighbor queries for particle separation and forward-only constellation links with zero per-frame garbage collection.
- **Batched Canvas 2D Rendering:** Particles are grouped into 32 pre-computed HSL hue buckets and constellation links into 4 opacity buckets, minimizing Canvas state changes and string allocations.
- **Managed Web Audio Lifecycle (`src/audio/AudioEngine.ts`):** Lazily initializes a single `AudioContext` on user gesture, enforces polyphony limits with smooth voice stealing, routes Mic input strictly to the `AnalyserNode` (no feedback), samples frequency bins inside the single main `requestAnimationFrame` loop, and cleanly stops streams / revokes object URLs on switch or unmount.
- **URL-Hash Presets (`src/utils/patchUrl.ts`):** Serializes patch parameters to compact URL-safe base64 JSON with strict validation and safe fallback defaults.

---

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```
