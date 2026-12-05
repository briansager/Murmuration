# Murmuration

An interactive, browser-based audiovisual instrument that pairs 5 live-switchable particle physics modes with a native Web Audio polyphonic synthesizer, beat-synced music reactivity, and 1-click client-side recording—100% client-side with zero backend dependencies.

**Live Demo:** [https://briansager.github.io/Murmuration/](https://briansager.github.io/Murmuration/)

---

## Features

- **5 Live-Switchable Physics Modes:** Smoothly transition particles in real time without resetting the canvas across `Murmuration` (2-octave curl-noise streams), `Vortex` (orbital swirl), `Boids` (spatial-hash flocking with directional streaks), `Harmonic Grid` (elastic spring lattice), and `Gravity Wells` (temporary glowing orbital slingshots).
- **Built-In Polyphonic Web Audio Synth & Curated Presets:** Playable ambient instrument with 4 musical scales (`Pentatonic`, `Lydian`, `Minor`, `Hirajoshi`), 3 timbres (`Glass`, `Warm`, `Ethereal`), feedback delay, voice-limiting (`max 9 voices`), master dynamics compression, and 5 one-click presets (`Deep Space`, `Bioluminescent Swarm`, `Gravity Harp`, `Solar Vortex`, `Cyber Grid`).
- **Beat-Synced Music Reactivity & Center Playback Hub:** Connect **System / Tab Audio**, **Microphone**, or local **Audio / MP4 Video** files (`.mp3`, `.wav`, `.m4a`, `.mp4`, `.webm`, `.mov`). Includes a centered **Now Playing & Playback Hub** inside the radial spectrum ring (Play/Pause, `±10s` seek, scrubbable progress slider), frequency-mapped particle choreography, hard visualizer keep-out, and circular radial waves synced to kick drops and visualizer bar spikes.
- **Shareable Presets, Zen Mode & 1-Click Recording:** Encode and share your exact visual + synth state via `#patch=...` URL hashes, hide all chrome in **Zen Mode** (`H` / `Esc`), inspect live metrics with the optional **Performance HUD** (`P`), and capture up to 15-second `.webm` video + audio clips directly in the browser using `canvas.captureStream` and `MediaRecorder`.

---

## Controls

| Input | Action |
| :--- | :--- |
| **Move / Drag** | Attract nearby particles (ripples lattice in `Grid` mode; triggers soft plucks in `Synth` mode) |
| **Hold (`> 200ms`)** | Continuous repel field |
| **Quick Click / Tap** | Spawn a radial shockwave (or a glowing gravity well in `Wells` mode) + harmonic chord swell in `Synth` mode |
| **`Space`** | True pause / resume (freezes both physics and trail fade) |
| **`R`** | Randomize flow-field seed and scatter particles |
| **`H` / `Esc`** | Toggle **Zen Mode** (`Esc` or corner tap exits) |
| **`P`** | Toggle optional top-right Performance HUD (smoothed FPS + particle count) |

---

## Architecture Highlights

- **Coarse 2D Curl-Noise Flow Grid (`src/engine/Simulation.ts`):** Evaluates 2-octave 3D scalar noise once per `40px` grid vertex, derives discrete curl via central differences, and bilinearly interpolates forces per particle—decoupling noise cost from particle count.
- **Zero-Allocation Spatial Hash Grid:** Flat `Int32Array` linked lists (`65px` cells) power O(n) neighbor queries for separation, Boids flocking, and forward-only constellation links with zero per-frame garbage collection.
- **Batched Canvas 2D Rendering & HiDPI Zoom Resilience:** Particles are grouped into 32 pre-computed HSL buckets and constellation links into 4 opacity buckets to minimize draw calls; `ResizeObserver`, `visualViewport`, and per-frame `devicePixelRatio` checks keep rendering sharp across `50%–250%` browser zoom and mobile viewports.
- **`deltaTime`-Normalized Physics & Managed Web Audio (`src/audio/AudioEngine.ts`):** Clamped `deltaTime` (`<= 0.05s`) ensures consistent speed across 60Hz and 120Hz+ displays. A single lazily initialized `AudioContext` manages polyphonic synthesis, `fftSize = 1024` adaptive kick-flux + visualizer-spike detection, and `MediaStreamAudioDestinationNode` recording taps with clean stream/URL teardown.
- **Automated GitHub Pages CI/CD (`.github/workflows/deploy.yml`):** Builds and deploys `./dist` automatically on pushes to `main` via GitHub Actions.

---

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```
