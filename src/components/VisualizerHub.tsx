import { useState } from 'react';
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
  onSeekTo: (seconds: number) => void;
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
  onSeekTo,
}: VisualizerHubProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [dragTime, setDragTime] = useState(0);

  const isVisible =
    !isZenMode &&
    (audioMode === 'file' || audioMode === 'system' || audioMode === 'mic');

  const stopCanvasEvent = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const safeDuration =
    Number.isFinite(playbackState.duration) && playbackState.duration > 0
      ? playbackState.duration
      : 0;
  const displayedTime = isDragging
    ? dragTime
    : Math.min(safeDuration || playbackState.currentTime, playbackState.currentTime);
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (displayedTime / safeDuration) * 100)) : 0;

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
                  className="mt-0.5 line-clamp-2 max-w-full text-[11px] leading-tight font-medium text-white/90 sm:text-xs"
                >
                  {playbackState.title || 'Audio Track'}
                </p>

                <div
                  onPointerDown={stopCanvasEvent}
                  onPointerMove={stopCanvasEvent}
                  onPointerUp={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  className="pointer-events-auto mt-1.5 flex items-center justify-center gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onSeekBy(-10)}
                    title="Rewind 10 seconds"
                    aria-label="Rewind 10 seconds"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/15 hover:text-white sm:h-7 sm:w-7"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    onClick={onTogglePlay}
                    title={playbackState.isPlaying ? 'Pause' : 'Play'}
                    aria-label={playbackState.isPlaying ? 'Pause' : 'Play'}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-sky-300/40 bg-sky-400/20 text-sky-100 transition-colors hover:bg-sky-400/30 hover:text-white sm:h-8 sm:w-8"
                  >
                    {playbackState.isPlaying ? (
                      <Pause className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
                    ) : (
                      <Play className="ml-0.5 h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSeekBy(10)}
                    title="Forward 10 seconds"
                    aria-label="Forward 10 seconds"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/15 hover:text-white sm:h-7 sm:w-7"
                  >
                    <RotateCw className="h-3 w-3" />
                  </button>
                </div>

                {/* Scrubbable Progress Slider */}
                <div
                  onPointerDown={stopCanvasEvent}
                  onPointerMove={stopCanvasEvent}
                  onPointerUp={stopCanvasEvent}
                  onClick={stopCanvasEvent}
                  className="pointer-events-auto mt-2 flex w-[78%] items-center"
                >
                  <input
                    type="range"
                    min={0}
                    max={safeDuration}
                    step={0.1}
                    value={displayedTime}
                    disabled={safeDuration <= 0}
                    aria-label="Seek track position"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setIsDragging(true);
                      setDragTime(displayedTime);
                    }}
                    onChange={(e) => {
                      const next = parseFloat(e.target.value);
                      setDragTime(next);
                      onSeekTo(next);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      setIsDragging(false);
                    }}
                    onPointerCancel={() => setIsDragging(false)}
                    onBlur={() => setIsDragging(false)}
                    style={{
                      background: `linear-gradient(to right, rgba(125, 211, 252, 0.85) ${progressPct}%, rgba(255, 255, 255, 0.16) ${progressPct}%)`,
                    }}
                    className="h-1 w-full cursor-pointer appearance-none rounded-full outline-none disabled:cursor-default disabled:opacity-40 [&::-moz-range-thumb]:h-2.5 [&::-moz-range-thumb]:w-2.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-sky-200 [&::-moz-range-thumb]:shadow-[0_0_8px_rgba(125,211,252,0.9)] [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-sky-200 [&::-webkit-slider-thumb]:shadow-[0_0_8px_rgba(125,211,252,0.9)]"
                  />
                </div>

                <span className="mt-1 text-[9px] text-white/45 tabular-nums sm:text-[10px]">
                  {formatTime(displayedTime)} / {formatTime(safeDuration)}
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
