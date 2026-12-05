import { AnimatePresence, motion } from 'framer-motion';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { PlaybackState } from '../audio/AudioEngine';
import type { AudioSourceMode } from '../types/patch';

interface VisualizerHubProps {
  audioMode: AudioSourceMode;
  playbackState: PlaybackState;
  isZenMode: boolean;
  onTogglePlay: () => void;
  onSeekBy: (seconds: number) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function VisualizerHub({
  audioMode,
  playbackState,
  isZenMode,
  onTogglePlay,
  onSeekBy,
}: VisualizerHubProps) {
  const isVisible =
    !isZenMode &&
    (audioMode === 'file' || audioMode === 'system' || audioMode === 'mic');

  const stopCanvasEvent = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
      <AnimatePresence>
        {isVisible && (
          <motion.div
            key={`hub-${audioMode}`}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="flex h-[clamp(7.5rem,22vmin,11.5rem)] w-[clamp(7.5rem,22vmin,11.5rem)] flex-col items-center justify-center rounded-full px-3 text-center font-mono select-none"
          >
            {audioMode === 'file' ? (
              <>
                <span className="text-[8px] tracking-[0.22em] text-white/45 uppercase sm:text-[9px]">
                  Now Playing
                </span>

                <p
                  title={playbackState.title}
                  className="mt-1 line-clamp-2 max-w-full text-[11px] leading-tight font-medium text-white/90 sm:text-xs"
                >
                  {playbackState.title || 'Audio Track'}
                </p>

                <div
                  onPointerDown={stopCanvasEvent}
                  onPointerUp={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  className="pointer-events-auto mt-2 flex items-center justify-center gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onSeekBy(-10)}
                    title="Rewind 10 seconds"
                    aria-label="Rewind 10 seconds"
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    onClick={onTogglePlay}
                    title={playbackState.isPlaying ? 'Pause' : 'Play'}
                    aria-label={playbackState.isPlaying ? 'Pause' : 'Play'}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-sky-300/40 bg-sky-400/20 text-sky-100 transition-colors hover:bg-sky-400/30 hover:text-white"
                  >
                    {playbackState.isPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSeekBy(10)}
                    title="Forward 10 seconds"
                    aria-label="Forward 10 seconds"
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <RotateCw className="h-3 w-3" />
                  </button>
                </div>

                <span className="mt-1.5 text-[9px] text-white/45 tabular-nums sm:text-[10px]">
                  {formatTime(playbackState.currentTime)} /{' '}
                  {formatTime(playbackState.duration)}
                </span>
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                  <span className="text-[8px] tracking-[0.22em] text-white/50 uppercase sm:text-[9px]">
                    {audioMode === 'system' ? 'Now Playing' : 'Live Input'}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] font-medium text-white/85 sm:text-xs">
                  {audioMode === 'system' ? 'System Audio' : 'Microphone'}
                </p>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
