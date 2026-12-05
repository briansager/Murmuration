import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import { ControlDock } from './components/ControlDock';
import { Simulation } from './engine/Simulation';
import type { AudioSourceMode, PatchState } from './types/patch';
import { decodePatchFromHash } from './utils/patchUrl';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simulationRef = useRef<Simulation | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);

  const [patch, setPatch] = useState<PatchState>(() =>
    decodePatchFromHash(window.location.hash)
  );
  const [audioMode, setAudioMode] = useState<AudioSourceMode>('muted');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [showPerfHud, setShowPerfHud] = useState(false);
  const [perfStats, setPerfStats] = useState({ fps: 60, particleCount: 800 });

  // Mount Simulation & AudioEngine once with clean teardown
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const audio = new AudioEngine();
    audio.setSynthParams(patch.scale, patch.timbre);
    audioRef.current = audio;

    const simulation = new Simulation(
      canvas,
      {
        onPauseChange: (isPaused) => setPaused(isPaused),
        onShockwave: (nx, ny) => audio.triggerShockwave(nx, ny),
        onGesture: (nx, ny, isRepelling) => audio.triggerGesture(nx, ny, isRepelling),
        onClusterEnergy: (nx, ny, energy) => audio.triggerClusterNote(nx, ny, energy),
        sampleAudio: () => audio.sampleAnalysis(),
      },
      {
        turbulence: patch.turbulence,
        trailLength: patch.trailLength,
        palette: patch.palette,
        audioMode: 'muted',
      }
    );
    simulationRef.current = simulation;
    simulation.start();

    return () => {
      simulation.destroy();
      simulationRef.current = null;
      audio.destroy();
      audioRef.current = null;
    };
    // Intentionally mount-only; subsequent patch/audio changes flow via live setters below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push live patch updates to Simulation & AudioEngine without resetting particles
  useEffect(() => {
    audioRef.current?.setSynthParams(patch.scale, patch.timbre);
    simulationRef.current?.updateConfig({
      turbulence: patch.turbulence,
      trailLength: patch.trailLength,
      palette: patch.palette,
      audioMode,
    });
  }, [patch, audioMode]);

  // Hydrate if user navigates to a different #patch=... hash
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash.startsWith('#patch=')) {
        setPatch(decodePatchFromHash(window.location.hash));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Toggle lightweight Performance HUD on 'P' key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLButtonElement
      ) {
        return;
      }
      if (e.code === 'KeyP') {
        setShowPerfHud((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Poll smoothed FPS & particle count only while Performance HUD is visible
  useEffect(() => {
    if (!showPerfHud) return;
    const updateStats = () => {
      const stats = simulationRef.current?.getStats();
      if (stats) setPerfStats(stats);
    };
    updateStats();
    const id = window.setInterval(updateStats, 250);
    return () => window.clearInterval(id);
  }, [showPerfHud]);

  const handlePatchChange = useCallback((partial: Partial<PatchState>) => {
    setPatch((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleSelectAudioMode = useCallback(
    async (nextMode: AudioSourceMode, file?: File) => {
      const audio = audioRef.current;
      if (!audio) return;

      setAudioError(null);
      const result = await audio.setMode(nextMode, file);
      if (result.ok) {
        setAudioMode(audio.getMode());
        setLoadedFileName(audio.getFileName());
      } else {
        setAudioMode(audio.getMode());
        setLoadedFileName(audio.getFileName());
        setAudioError(result.error ?? 'Failed to switch audio source.');
      }
    },
    []
  );

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0a0a12] select-none touch-none">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      {/* Top-left floating title & pause indicator */}
      <header className="pointer-events-none fixed top-5 left-5 z-10 flex items-center gap-3">
        <h1 className="font-mono text-xs font-medium tracking-[0.28em] text-white/65">
          MURMURATION
        </h1>
        {paused && (
          <span className="rounded border border-amber-300/35 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] tracking-[0.2em] text-amber-200/90">
            PAUSED
          </span>
        )}
      </header>

      {/* Optional top-right Performance HUD (toggled via 'P') */}
      {showPerfHud && (
        <div className="pointer-events-none fixed top-5 right-5 z-10 rounded-full border border-white/10 bg-[#0f0f1a]/70 px-3 py-1 font-mono text-[11px] text-white/75 backdrop-blur-md">
          <span>{perfStats.fps} FPS</span>
          <span className="mx-1.5 text-white/30">·</span>
          <span>{perfStats.particleCount} particles</span>
        </div>
      )}

      {/* Bottom-left compact controls legend (condensed for narrow touch viewports) */}
      <footer className="pointer-events-none fixed bottom-4 left-4 z-10 max-w-[calc(100vw-10.5rem)] sm:left-5 sm:max-w-[calc(100vw-14rem)]">
        <p className="hidden font-mono text-[11px] leading-relaxed text-white/45 sm:block">
          Move: Attract · Hold: Repel · Click/Tap: Shockwave · Space: Pause · R: Scatter
        </p>
        <p className="block font-mono text-[10px] leading-snug text-white/45 sm:hidden">
          Drag: Attract · Hold: Repel · Tap: Pulse
        </p>
      </footer>

      {/* Bottom-right collapsible control dock */}
      <ControlDock
        patch={patch}
        audioMode={audioMode}
        audioError={audioError}
        loadedFileName={loadedFileName}
        onPatchChange={handlePatchChange}
        onSelectAudioMode={handleSelectAudioMode}
      />
    </main>
  );
}
