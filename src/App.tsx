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

      {/* Bottom-left compact controls legend */}
      <footer className="pointer-events-none fixed bottom-4 left-5 z-10 max-w-[calc(100vw-13rem)]">
        <p className="font-mono text-[11px] leading-relaxed text-white/45">
          Move: Attract · Hold: Repel · Click/Tap: Shockwave · Space: Pause · R: Scatter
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
