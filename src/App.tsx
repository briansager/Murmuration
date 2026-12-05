import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles, VolumeX } from 'lucide-react';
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
  const [showWelcome, setShowWelcome] = useState(true);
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
        mode: patch.mode,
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
      mode: patch.mode,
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

  const handleStartWithSound = useCallback(async () => {
    setShowWelcome(false);
    await handleSelectAudioMode('synth');
  }, [handleSelectAudioMode]);

  const handleExploreSilently = useCallback(() => {
    setShowWelcome(false);
  }, []);

  const clickActionLabel = patch.mode === 'wells' ? 'Spawn Well' : 'Shockwave';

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

      {/* First-Visit Welcome Overlay */}
      <AnimatePresence>
        {showWelcome && (
          <motion.div
            key="welcome-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0a12]/35 px-4 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0f0f1a]/82 p-6 text-center font-mono shadow-2xl backdrop-blur-xl sm:p-7"
            >
              <h2 className="text-base font-medium tracking-[0.34em] text-white/95 sm:text-lg">
                MURMURATION
              </h2>
              <p className="mt-3 text-xs leading-relaxed text-white/65 sm:text-[13px]">
                An interactive audiovisual flock &amp; Web Audio synthesizer. Move to sculpt,
                hold to repel, click to spark harmonic shockwaves—or sync to your mic or audio.
              </p>

              <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={handleStartWithSound}
                  className="flex cursor-pointer items-center justify-center gap-2 rounded-full border border-sky-300/45 bg-sky-400/20 px-5 py-2.5 text-xs font-medium text-sky-100 shadow-lg shadow-sky-500/10 transition-colors hover:bg-sky-400/30 hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Start with Sound</span>
                </button>
                <button
                  type="button"
                  onClick={handleExploreSilently}
                  className="flex cursor-pointer items-center justify-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-5 py-2.5 text-xs text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
                >
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>Explore Silently</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-left compact controls legend (condensed for narrow touch viewports) */}
      <footer className="pointer-events-none fixed bottom-4 left-4 z-10 max-w-[calc(100vw-13.5rem)] sm:left-5 sm:max-w-[calc(100vw-18rem)]">
        <p className="hidden font-mono text-[11px] leading-relaxed text-white/45 sm:block">
          Move: Attract · Hold: Repel · Click/Tap: {clickActionLabel} · Space: Pause · R: Scatter
        </p>
        <p className="block font-mono text-[10px] leading-snug text-white/45 sm:hidden">
          Drag: Attract · Hold: Repel · Tap: {patch.mode === 'wells' ? 'Well' : 'Pulse'}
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
