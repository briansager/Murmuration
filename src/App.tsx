import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Eye, Sparkles, VolumeX } from 'lucide-react';
import { AudioEngine, isSystemAudioSupported, type PlaybackState } from './audio/AudioEngine';
import { ControlDock } from './components/ControlDock';
import { VisualizerHub } from './components/VisualizerHub';
import { Simulation } from './engine/Simulation';
import type { AudioSourceMode, PatchState } from './types/patch';
import { decodePatchFromHash } from './utils/patchUrl';
import { CanvasRecorder, isRecordingSupported } from './utils/recorder';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simulationRef = useRef<Simulation | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const recorderRef = useRef<CanvasRecorder | null>(null);
  const zenToastTimerRef = useRef<number | null>(null);

  const [patch, setPatch] = useState<PatchState>(() =>
    decodePatchFromHash(window.location.hash)
  );
  const [audioMode, setAudioMode] = useState<AudioSourceMode>('muted');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [showWelcome, setShowWelcome] = useState(true);
  const [zenMode, setZenMode] = useState(false);
  const [showZenToast, setShowZenToast] = useState(false);
  const [showPerfHud, setShowPerfHud] = useState(false);
  const [perfStats, setPerfStats] = useState({ fps: 60, particleCount: 800 });

  const [recordingSupported] = useState(() => isRecordingSupported());
  const [systemAudioSupported] = useState(() => isSystemAudioSupported());
  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsed, setRecordingElapsed] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<PlaybackState>({
    title: '',
    isPlaying: false,
    currentTime: 0,
    duration: 0,
  });

  // Mount Simulation, AudioEngine, and CanvasRecorder once with clean teardown
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const audio = new AudioEngine({
      onModeChange: (nextMode) => {
        setAudioMode(nextMode);
        if (nextMode === 'muted') {
          setLoadedFileName(null);
        }
      },
    });
    audio.setSynthParams(patch.scale, patch.timbre);
    audioRef.current = audio;

    const recorder = new CanvasRecorder();
    recorderRef.current = recorder;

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
      recorder.destroy();
      recorderRef.current = null;
      simulation.destroy();
      simulationRef.current = null;
      audio.destroy();
      audioRef.current = null;
      if (zenToastTimerRef.current !== null) {
        window.clearTimeout(zenToastTimerRef.current);
      }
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

  const setZenState = useCallback((nextZen: boolean) => {
    setZenMode(nextZen);
    if (zenToastTimerRef.current !== null) {
      window.clearTimeout(zenToastTimerRef.current);
      zenToastTimerRef.current = null;
    }
    if (nextZen) {
      setShowZenToast(true);
      zenToastTimerRef.current = window.setTimeout(() => {
        setShowZenToast(false);
        zenToastTimerRef.current = null;
      }, 2500);
    } else {
      setShowZenToast(false);
    }
  }, []);

  // Toggle Performance HUD ('P') and Zen Mode ('H' / 'Escape' to exit)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setZenState(false);
        return;
      }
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
      } else if (e.code === 'KeyH') {
        setZenMode((prev) => {
          const next = !prev;
          if (zenToastTimerRef.current !== null) {
            window.clearTimeout(zenToastTimerRef.current);
            zenToastTimerRef.current = null;
          }
          if (next) {
            setShowZenToast(true);
            zenToastTimerRef.current = window.setTimeout(() => {
              setShowZenToast(false);
              zenToastTimerRef.current = null;
            }, 2500);
          } else {
            setShowZenToast(false);
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setZenState]);

  // Poll smoothed FPS & particle count only while Performance HUD is visible
  useEffect(() => {
    if (!showPerfHud || zenMode) return;
    const updateStats = () => {
      const stats = simulationRef.current?.getStats();
      if (stats) setPerfStats(stats);
    };
    updateStats();
    const id = window.setInterval(updateStats, 250);
    return () => window.clearInterval(id);
  }, [showPerfHud, zenMode]);

  // Poll playback state at 250ms ONLY while in 'file' mode
  useEffect(() => {
    if (audioMode !== 'file') {
      setPlaybackState({ title: '', isPlaying: false, currentTime: 0, duration: 0 });
      return;
    }
    const syncPlayback = () => {
      const next = audioRef.current?.getPlaybackState();
      if (next) setPlaybackState(next);
    };
    syncPlayback();
    const id = window.setInterval(syncPlayback, 250);
    return () => window.clearInterval(id);
  }, [audioMode, loadedFileName]);

  const handleToggleFilePlay = useCallback(() => {
    audioRef.current?.toggleFilePlayback();
    const next = audioRef.current?.getPlaybackState();
    if (next) setPlaybackState(next);
  }, []);

  const handleSeekFileBy = useCallback((seconds: number) => {
    audioRef.current?.seekFileBy(seconds);
    const next = audioRef.current?.getPlaybackState();
    if (next) setPlaybackState(next);
  }, []);

  const handleSeekFileTo = useCallback((seconds: number) => {
    audioRef.current?.seekFileTo(seconds);
    const next = audioRef.current?.getPlaybackState();
    if (next) setPlaybackState(next);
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

  const handleToggleRecording = useCallback(() => {
    const recorder = recorderRef.current;
    const canvas = canvasRef.current;
    if (!recorder || !canvas) return;

    if (recorder.isRecording()) {
      recorder.stop();
      return;
    }

    setRecordingError(null);
    const audioStream = audioRef.current?.getAudioStream() ?? null;
    const result = recorder.start(canvas, audioStream, {
      onTick: (elapsed) => setRecordingElapsed(elapsed),
      onStop: (error) => {
        setIsRecording(false);
        setRecordingElapsed(0);
        if (error) setRecordingError(error);
      },
    });

    if (result.ok) {
      setIsRecording(true);
      setRecordingElapsed(0);
    } else {
      setRecordingError(result.error ?? 'Unable to start recording.');
    }
  }, []);

  const handleStartWithSound = useCallback(async () => {
    setShowWelcome(false);
    await handleSelectAudioMode('synth');
  }, [handleSelectAudioMode]);

  const handleExploreSilently = useCallback(() => {
    setShowWelcome(false);
  }, []);

  const handleZenCornerExit = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      setZenState(false);
    },
    [setZenState]
  );

  const clickActionLabel = patch.mode === 'wells' ? 'Spawn Well' : 'Shockwave';

  return (
    <main className="fixed inset-0 h-dvh w-dvw overflow-hidden bg-[#0a0a12] select-none touch-none">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      {/* Centered Now Playing & Playback Hub inside the radial visualizer ring */}
      <VisualizerHub
        audioMode={audioMode}
        playbackState={playbackState}
        isZenMode={zenMode}
        onTogglePlay={handleToggleFilePlay}
        onSeekBy={handleSeekFileBy}
        onSeekTo={handleSeekFileTo}
      />

      {/* HUD Chrome (fades out completely in Zen Mode) */}
      <AnimatePresence>
        {!zenMode && (
          <motion.div
            key="hud-layer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="pointer-events-none fixed inset-0 z-10"
          >
            {/* Top-left floating title & pause indicator */}
            <header className="pointer-events-none fixed top-5 left-5 flex items-center gap-3">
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
              <div className="pointer-events-none fixed top-5 right-5 rounded-full border border-white/10 bg-[#0f0f1a]/70 px-3 py-1 font-mono text-[11px] text-white/75 backdrop-blur-md">
                <span>{perfStats.fps} FPS</span>
                <span className="mx-1.5 text-white/30">·</span>
                <span>{perfStats.particleCount} particles</span>
              </div>
            )}

            {/* Bottom-left compact controls legend (hidden on short viewports to prevent dock collision) */}
            <footer className="pointer-events-none fixed bottom-4 left-4 max-w-[calc(100vw-14rem)] sm:left-5 sm:max-w-[calc(100vw-20rem)] [@media(max-height:500px)]:hidden">
              <p className="hidden font-mono text-[11px] leading-relaxed text-white/45 sm:block">
                Move: Attract · Hold: Repel · Click/Tap: {clickActionLabel} · Space: Pause · R: Scatter · H: Zen
              </p>
              <p className="block font-mono text-[10px] leading-snug text-white/45 sm:hidden">
                Drag: Attract · Hold: Repel · Tap: {patch.mode === 'wells' ? 'Well' : 'Pulse'}
              </p>
            </footer>

            {/* Bottom-right collapsible control dock */}
            <div className="pointer-events-auto">
              <ControlDock
                patch={patch}
                audioMode={audioMode}
                audioError={audioError}
                loadedFileName={loadedFileName}
                systemAudioSupported={systemAudioSupported}
                isRecording={isRecording}
                recordingElapsed={recordingElapsed}
                recordingSupported={recordingSupported}
                recordingError={recordingError}
                onPatchChange={handlePatchChange}
                onSelectAudioMode={handleSelectAudioMode}
                onToggleRecording={handleToggleRecording}
                onEnterZen={() => setZenState(true)}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Zen Mode Brief Toast (auto-fades after 2.5s) */}
      <AnimatePresence>
        {zenMode && showZenToast && (
          <motion.div
            key="zen-toast"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none fixed top-6 left-1/2 z-20 max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full border border-white/10 bg-[#0f0f1a]/75 px-4 py-1.5 font-mono text-[11px] text-white/75 shadow-lg backdrop-blur-md"
          >
            Zen Mode · Press Esc / H or tap corner to exit
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Low-Opacity Corner Exit Button while in Zen Mode */}
      {zenMode && (
        <button
          type="button"
          onPointerDown={handleZenCornerExit}
          onClick={(e) => e.stopPropagation()}
          title="Exit Zen Mode (Esc / H)"
          aria-label="Exit Zen Mode"
          className="fixed right-3 bottom-3 z-20 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-[#0f0f1a]/50 text-white/75 opacity-20 backdrop-blur-sm transition-opacity hover:opacity-85 active:opacity-90 sm:right-4 sm:bottom-4"
        >
          <Eye className="h-4 w-4" />
        </button>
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
              className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-white/12 bg-[#0f0f1a]/82 p-6 text-center font-mono shadow-2xl backdrop-blur-xl sm:p-7"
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
    </main>
  );
}
