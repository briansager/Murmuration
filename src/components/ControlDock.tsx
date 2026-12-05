import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  Circle,
  EyeOff,
  FileAudio,
  Layers,
  Mic,
  MonitorSpeaker,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BEHAVIOR_MODES,
  BEHAVIOR_MODE_LABELS,
  CURATED_PRESETS,
  PALETTES,
  PALETTE_SPECS,
  SCALES,
  TIMBRES,
  matchesPatch,
  type AudioSourceMode,
  type PatchState,
} from '../types/patch';
import { buildShareUrl, encodePatchToHash } from '../utils/patchUrl';
import { formatRecordingTime } from '../utils/recorder';

interface ControlDockProps {
  patch: PatchState;
  audioMode: AudioSourceMode;
  audioError: string | null;
  loadedFileName: string | null;
  systemAudioSupported: boolean;
  isRecording: boolean;
  recordingElapsed: number;
  recordingSupported: boolean;
  recordingError: string | null;
  onPatchChange: (next: Partial<PatchState>) => void;
  onSelectAudioMode: (mode: AudioSourceMode, file?: File) => void;
  onToggleRecording: () => void;
  onEnterZen: () => void;
}

export function ControlDock({
  patch,
  audioMode,
  audioError,
  loadedFileName,
  systemAudioSupported,
  isRecording,
  recordingElapsed,
  recordingSupported,
  recordingError,
  onPatchChange,
  onSelectAudioMode,
  onToggleRecording,
  onEnterZen,
}: ControlDockProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const stopCanvasEvent = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const handleQuickAudioToggle = () => {
    if (audioMode === 'muted') {
      onSelectAudioMode('synth');
    } else {
      onSelectAudioMode('muted');
    }
  };

  const handleCycleMode = () => {
    const idx = BEHAVIOR_MODES.indexOf(patch.mode);
    const nextMode = BEHAVIOR_MODES[(idx + 1) % BEHAVIOR_MODES.length];
    onPatchChange({ mode: nextMode });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectAudioMode('file', file);
    }
    e.target.value = '';
  };

  const handleCopyShareLink = async () => {
    const shareUrl = buildShareUrl(patch);
    const hash = encodePatchToHash(patch);
    try {
      window.history.replaceState(null, '', hash);
    } catch {
      // Ignore history errors in restricted contexts
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = shareUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }

    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const audioBadgeLabel =
    audioMode === 'muted'
      ? 'Muted'
      : audioMode === 'synth'
        ? 'Synth'
        : audioMode === 'system'
          ? 'System'
          : audioMode === 'mic'
            ? 'Mic'
            : 'File';

  return (
    <aside
      onPointerDown={stopCanvasEvent}
      onPointerMove={stopCanvasEvent}
      onPointerUp={stopCanvasEvent}
      onClick={stopCanvasEvent}
      className="fixed right-3 bottom-3 z-20 flex max-w-[calc(100vw-1.5rem)] flex-col items-end gap-2 font-mono text-white/90 sm:right-4 sm:bottom-4"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,video/mp4,video/webm,.mp4,.m4a,.mov"
        onChange={handleFileChange}
        className="hidden"
      />

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="dock-panel"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="max-h-[calc(100dvh-5.5rem)] w-[296px] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[#0f0f1a]/82 p-4 shadow-2xl backdrop-blur-md"
          >
            {/* Curated Presets Row */}
            <div className="mb-3.5">
              <div className="mb-1.5 text-[10px] tracking-[0.18em] text-white/45 uppercase">
                Presets
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CURATED_PRESETS.map((preset) => {
                  const active = matchesPatch(patch, preset.patch);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onPatchChange(preset.patch)}
                      className={`cursor-pointer rounded-lg border px-2 py-1 text-[10px] transition-colors ${
                        active
                          ? 'border-violet-300/55 bg-violet-400/20 text-violet-100 shadow-sm'
                          : 'border-white/10 bg-white/[0.04] text-white/65 hover:border-white/20 hover:text-white/90'
                      }`}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Prominent Mode Selector */}
            <div className="mb-3.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] tracking-[0.18em] text-white/45 uppercase">
                <span>Mode</span>
                <span className="tracking-normal text-sky-200/80 normal-case">
                  {BEHAVIOR_MODE_LABELS[patch.mode]}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BEHAVIOR_MODES.map((mode) => {
                  const active = patch.mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onPatchChange({ mode })}
                      className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                        active
                          ? 'border-sky-300/50 bg-sky-400/20 text-sky-100 shadow-sm'
                          : 'border-white/10 bg-white/[0.04] text-white/65 hover:border-white/20 hover:text-white/90'
                      }`}
                    >
                      {BEHAVIOR_MODE_LABELS[mode]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Audio Source */}
            <div className="mb-3.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] tracking-[0.18em] text-white/45 uppercase">
                <span>Audio Source</span>
                {audioMode === 'file' && loadedFileName && (
                  <span className="max-w-[130px] truncate text-[10px] tracking-normal text-sky-300/80 normal-case">
                    {loadedFileName}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1 rounded-lg bg-white/[0.04] p-1">
                {(
                  [
                    { id: 'muted', label: 'Mute', Icon: VolumeX, disabled: false, title: 'Mute audio' },
                    { id: 'synth', label: 'Synth', Icon: Sparkles, disabled: false, title: 'Built-in ambient synth' },
                    {
                      id: 'system',
                      label: 'Tab',
                      Icon: MonitorSpeaker,
                      disabled: !systemAudioSupported,
                      title: systemAudioSupported
                        ? 'Capture Tab or System Audio'
                        : 'Tab/System audio capture requires a desktop browser (Chrome/Edge)',
                    },
                    { id: 'mic', label: 'Mic', Icon: Mic, disabled: false, title: 'Microphone input' },
                    { id: 'file', label: 'File', Icon: FileAudio, disabled: false, title: 'Upload audio or MP4 video' },
                  ] as const
                ).map(({ id, label, Icon, disabled, title }) => {
                  const active = audioMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={disabled}
                      title={title}
                      aria-label={title}
                      onClick={() => {
                        if (disabled) return;
                        if (id === 'file') {
                          fileInputRef.current?.click();
                        } else {
                          onSelectAudioMode(id);
                        }
                      }}
                      className={`flex flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1.5 text-[10px] transition-colors ${
                        disabled
                          ? 'cursor-not-allowed text-white/25'
                          : active
                            ? 'cursor-pointer bg-white/15 text-white shadow-sm'
                            : 'cursor-pointer text-white/55 hover:bg-white/[0.06] hover:text-white/85'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
              {audioError && (
                <p className="mt-1.5 text-[10px] leading-snug text-rose-300/90">
                  {audioError}
                </p>
              )}
            </div>

            {/* Scale */}
            <div className="mb-3.5">
              <div className="mb-1.5 text-[10px] tracking-[0.18em] text-white/45 uppercase">
                Scale
              </div>
              <div className="grid grid-cols-2 gap-1">
                {SCALES.map((scale) => {
                  const active = patch.scale === scale;
                  return (
                    <button
                      key={scale}
                      type="button"
                      onClick={() => onPatchChange({ scale })}
                      className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors ${
                        active
                          ? 'border-sky-300/40 bg-sky-400/15 text-sky-100'
                          : 'border-white/5 bg-white/[0.03] text-white/60 hover:border-white/15 hover:text-white/85'
                      }`}
                    >
                      {scale}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Timbre */}
            <div className="mb-3.5">
              <div className="mb-1.5 text-[10px] tracking-[0.18em] text-white/45 uppercase">
                Timbre
              </div>
              <div className="grid grid-cols-3 gap-1">
                {TIMBRES.map((timbre) => {
                  const active = patch.timbre === timbre;
                  return (
                    <button
                      key={timbre}
                      type="button"
                      onClick={() => onPatchChange({ timbre })}
                      className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors ${
                        active
                          ? 'border-sky-300/40 bg-sky-400/15 text-sky-100'
                          : 'border-white/5 bg-white/[0.03] text-white/60 hover:border-white/15 hover:text-white/85'
                      }`}
                    >
                      {timbre}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Palette Swatches */}
            <div className="mb-3.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] tracking-[0.18em] text-white/45 uppercase">
                <span>Palette</span>
                <span className="tracking-normal text-white/65 normal-case">
                  {patch.palette}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {PALETTES.map((paletteName) => {
                  const spec = PALETTE_SPECS[paletteName];
                  const active = patch.palette === paletteName;
                  return (
                    <button
                      key={paletteName}
                      type="button"
                      title={paletteName}
                      aria-label={`Palette ${paletteName}`}
                      onClick={() => onPatchChange({ palette: paletteName })}
                      className={`h-7 cursor-pointer rounded-lg border transition-all ${
                        active
                          ? 'scale-[1.03] border-white/80 ring-2 ring-white/30'
                          : 'border-white/15 opacity-75 hover:opacity-100'
                      }`}
                      style={{ background: spec.swatch }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Sliders */}
            <div className="mb-4 space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-[10px] tracking-[0.18em] text-white/45 uppercase">
                  <span>Turbulence</span>
                  <span className="text-white/75">{patch.turbulence.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={2.0}
                  step={0.05}
                  value={patch.turbulence}
                  onChange={(e) =>
                    onPatchChange({ turbulence: parseFloat(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/15 accent-sky-300"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[10px] tracking-[0.18em] text-white/45 uppercase">
                  <span>Trail Length</span>
                  <span className="text-white/75">
                    {Math.round(patch.trailLength * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.95}
                  step={0.01}
                  value={patch.trailLength}
                  onChange={(e) =>
                    onPatchChange({ trailLength: parseFloat(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/15 accent-sky-300"
                />
              </div>
            </div>

            {/* Action Buttons: Record + Zen + Copy Share Link */}
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!recordingSupported}
                  title={
                    recordingSupported
                      ? isRecording
                        ? 'Stop recording and download WebM'
                        : 'Record up to 15s WebM clip'
                      : 'Video recording is not supported in this browser'
                  }
                  onClick={onToggleRecording}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-medium transition-colors ${
                    !recordingSupported
                      ? 'cursor-not-allowed border-white/5 bg-white/[0.02] text-white/30'
                      : isRecording
                        ? 'cursor-pointer border-rose-400/50 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                        : 'cursor-pointer border-white/12 bg-white/[0.05] text-white/80 hover:bg-white/[0.11] hover:text-white'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3 w-3 fill-rose-300 text-rose-300" />
                      <span>{formatRecordingTime(recordingElapsed)}</span>
                    </>
                  ) : (
                    <>
                      <Circle className="h-3 w-3 fill-rose-400/80 text-rose-400/80" />
                      <span>Record</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onEnterZen}
                  title="Enter Zen Mode (H)"
                  className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 py-2 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/[0.11] hover:text-white"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Zen Mode</span>
                </button>
              </div>

              {recordingError && (
                <p className="text-[10px] leading-snug text-rose-300/90">
                  {recordingError}
                </p>
              )}

              <button
                type="button"
                onClick={handleCopyShareLink}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-[11px] font-medium text-white/85 transition-colors hover:bg-white/[0.12] hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="text-emerald-200">Copied!</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Copy Share Link</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Collapsed / Anchor Pill with Live Recording Indicator + Quick Mode Cycle + Audio + Zen + Expand */}
      <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-[#0f0f1a]/75 p-1 shadow-xl backdrop-blur-md">
        {isRecording && (
          <>
            <button
              type="button"
              onClick={onToggleRecording}
              title="Stop recording and save WebM"
              className="flex cursor-pointer items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-1.5 text-[11px] text-rose-200 transition-colors hover:bg-rose-500/30"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
              <span>{formatRecordingTime(recordingElapsed)}</span>
            </button>
            <div className="h-4 w-px bg-white/10" />
          </>
        )}

        <button
          type="button"
          onClick={handleCycleMode}
          title="Cycle Particle Mode"
          className="flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] text-white/75 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Layers className="h-3.5 w-3.5 text-sky-300/80" />
          <span>{BEHAVIOR_MODE_LABELS[patch.mode]}</span>
        </button>

        <div className="h-4 w-px bg-white/10" />

        <button
          type="button"
          onClick={handleQuickAudioToggle}
          title={audioMode === 'muted' ? 'Unmute Synth' : 'Mute Audio'}
          className={`flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] transition-colors ${
            audioMode === 'muted'
              ? 'text-white/65 hover:bg-white/10 hover:text-white'
              : 'bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
          }`}
        >
          {audioMode === 'muted' ? (
            <VolumeX className="h-3.5 w-3.5" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">{audioBadgeLabel}</span>
        </button>

        <div className="h-4 w-px bg-white/10" />

        <button
          type="button"
          onClick={onEnterZen}
          title="Zen Mode (H)"
          aria-label="Enter Zen Mode"
          className="flex cursor-pointer items-center justify-center rounded-full p-1.5 text-white/65 transition-colors hover:bg-white/10 hover:text-white"
        >
          <EyeOff className="h-3.5 w-3.5" />
        </button>

        <div className="h-4 w-px bg-white/10" />

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={expanded ? 'Collapse Controls' : 'Expand Controls'}
          className="flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <SlidersHorizontal className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">{expanded ? 'Hide' : 'Controls'}</span>
        </button>
      </div>
    </aside>
  );
}
