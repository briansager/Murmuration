import type { AudioSourceMode, ScaleName, TimbreName } from '../types/patch';

export interface AudioAnalysisSnapshot {
  active: boolean;
  bass: number;
  mids: number;
  highs: number;
  energy: number;
  beat: number;
  beatTriggered: boolean;
  bins: Uint8Array;
}

export interface PlaybackState {
  title: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
}

interface ActiveVoice {
  endTime: number;
  stopEarly: (now: number) => void;
}

const SCALE_INTERVALS: Record<ScaleName, readonly number[]> = {
  Pentatonic: [0, 2, 4, 7, 9],
  Lydian: [0, 2, 4, 6, 7, 9, 11],
  Minor: [0, 2, 3, 5, 7, 8, 10],
  Hirajoshi: [0, 2, 3, 7, 8],
};

const MAX_VOICES = 9;
const GESTURE_COOLDOWN_MS = 115;
const CLUSTER_COOLDOWN_MS = 450;
const BEAT_COOLDOWN_MS = 400;
const FLUX_WINDOW_SIZE = 36;
const FLUX_SENSITIVITY = 2.1;
const FLUX_NOISE_FLOOR = 0.035;
const FLUX_RELATIVE_MULT = 1.65;
const VIS_BAR_SAMPLES = 48;
const VIS_TOP_COUNT = 10; // top ~20% tallest rendered bars
const VIS_BASELINE_WINDOW = 28;
const VIS_DELTA_THRESHOLD = 0.085;
const VIS_BASELINE_MULT = 1.28;
const VIS_MIN_PEAK = 0.22;
const BASE_MIDI_NOTE = 48; // C3

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function isSystemAudioSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return false;
  // Most mobile browsers do not support getDisplayMedia tab/system audio capture
  const isMobileUa = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return !isMobileUa;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private synthBus: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;

  // External reactive sources
  private systemStream: MediaStream | null = null;
  private systemSource: MediaStreamAudioSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private fileElement: HTMLMediaElement | null = null;
  private fileSource: MediaElementAudioSourceNode | null = null;
  private fileObjectUrl: string | null = null;
  private fileName: string | null = null;
  private trackTitle = '';

  // State & lifecycle callback
  private mode: AudioSourceMode = 'muted';
  private scale: ScaleName = 'Pentatonic';
  private timbre: TimbreName = 'Glass';
  private onModeChange?: (mode: AudioSourceMode) => void;

  // Voice limiting & trigger throttling
  private activeVoices: ActiveVoice[] = [];
  private lastGestureTime = 0;
  private lastClusterTime = 0;

  // Analyzer & adaptive visualizer-spike + kick-flux beat detection (sampled inside Simulation's rAF loop)
  private freqBins = new Uint8Array(512);
  private prevLowBins = new Float32Array(16);
  private fluxHistory = new Float32Array(FLUX_WINDOW_SIZE);
  private fluxCursor = 0;
  private fluxCount = 0;
  private visBarScratch = new Float32Array(VIS_BAR_SAMPLES);
  private visHistory = new Float32Array(VIS_BASELINE_WINDOW);
  private visCursor = 0;
  private visCount = 0;
  private prevVisPeak = 0;
  private smoothBass = 0;
  private smoothMids = 0;
  private smoothHighs = 0;
  private beatImpulse = 0;
  private lastBeatTime = 0;

  constructor(callbacks?: { onModeChange?: (mode: AudioSourceMode) => void }) {
    this.onModeChange = callbacks?.onModeChange;
  }

  public getMode(): AudioSourceMode {
    return this.mode;
  }

  public getFileName(): string | null {
    return this.fileName;
  }

  public toggleFilePlayback(): void {
    if (this.mode !== 'file' || !this.fileElement) return;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.fileElement.paused) {
      void this.fileElement.play().catch(() => {});
    } else {
      this.fileElement.pause();
    }
  }

  public seekFileBy(seconds: number): void {
    if (this.mode !== 'file' || !this.fileElement) return;
    this.seekFileTo(this.fileElement.currentTime + seconds);
  }

  public seekFileTo(seconds: number): void {
    if (this.mode !== 'file' || !this.fileElement) return;
    if (!Number.isFinite(seconds)) return;
    const duration = this.fileElement.duration;
    if (Number.isFinite(duration) && duration > 0) {
      this.fileElement.currentTime = Math.min(duration, Math.max(0, seconds));
    } else {
      this.fileElement.currentTime = Math.max(0, seconds);
    }
  }

  public getPlaybackState(): PlaybackState {
    if (this.mode !== 'file' || !this.fileElement) {
      return { title: '', isPlaying: false, currentTime: 0, duration: 0 };
    }
    const { currentTime, duration, paused, ended } = this.fileElement;
    return {
      title: this.trackTitle,
      isPlaying: !paused && !ended,
      currentTime: Number.isFinite(currentTime) ? currentTime : 0,
      duration: Number.isFinite(duration) ? duration : 0,
    };
  }

  public setSynthParams(scale: ScaleName, timbre: TimbreName): void {
    this.scale = scale;
    this.timbre = timbre;
  }

  public getAudioStream(): MediaStream | null {
    if (this.mode === 'muted') return null;
    if (this.mode === 'system' && this.systemStream) {
      return this.systemStream;
    }
    if (this.mode === 'mic' && this.micStream) {
      return this.micStream;
    }
    return this.recordDest?.stream ?? null;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      compressor.knee.setValueAtTime(18, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.005, ctx.currentTime);
      compressor.release.setValueAtTime(0.18, ctx.currentTime);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.85, ctx.currentTime);

      const synthBus = ctx.createGain();
      synthBus.gain.setValueAtTime(0.9, ctx.currentTime);

      const masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.setValueAtTime(4200, ctx.currentTime);
      masterFilter.Q.setValueAtTime(0.7, ctx.currentTime);

      const delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.setValueAtTime(0.34, ctx.currentTime);

      const delayFeedback = ctx.createGain();
      delayFeedback.gain.setValueAtTime(0.32, ctx.currentTime);

      const delayWet = ctx.createGain();
      delayWet.gain.setValueAtTime(0.26, ctx.currentTime);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.66;
      this.freqBins = new Uint8Array(analyser.frequencyBinCount);

      synthBus.connect(masterFilter);
      masterFilter.connect(compressor);
      masterFilter.connect(delayNode);
      delayNode.connect(delayFeedback);
      delayFeedback.connect(delayNode);
      delayNode.connect(delayWet);
      delayWet.connect(compressor);

      const recordDest = ctx.createMediaStreamDestination();

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);
      masterGain.connect(recordDest);

      this.compressor = compressor;
      this.masterGain = masterGain;
      this.synthBus = synthBus;
      this.analyser = analyser;
      this.recordDest = recordDest;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    return this.ctx;
  }

  public async connectSystemAudio(): Promise<{ ok: boolean; error?: string }> {
    if (!isSystemAudioSupported()) {
      return {
        ok: false,
        error: 'Tab/System audio capture requires a desktop browser (Chrome or Edge).',
      };
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      // Immediately discard video tracks — we only need audio analysis
      stream.getVideoTracks().forEach((track) => track.stop());
      const audioTracks = stream.getAudioTracks();

      if (audioTracks.length === 0) {
        return {
          ok: false,
          error:
            "No audio shared — check 'Share tab audio' or 'Share system audio' in the prompt.",
        };
      }

      this.teardownExternalSources();
      this.stopAllVoices();

      const audioOnlyStream = new MediaStream([audioTracks[0]]);
      const systemSource = ctx.createMediaStreamSource(audioOnlyStream);
      // Route ONLY to AnalyserNode (never to destination) so there is zero double-audio echo
      systemSource.connect(this.analyser!);

      audioTracks[0].addEventListener('ended', () => {
        if (this.mode === 'system') {
          void this.setMode('muted');
        }
      });

      this.systemStream = audioOnlyStream;
      this.systemSource = systemSource;
      this.mode = 'system';
      this.resetAnalysisState();
      this.rampMasterGain(0.0001);
      this.onModeChange?.('system');
      return { ok: true };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        return { ok: false, error: 'Audio share cancelled.' };
      }
      const message =
        err instanceof Error ? err.message : 'Unable to capture tab or system audio.';
      return { ok: false, error: message };
    }
  }

  public async connectAudioFile(file: File): Promise<{ ok: boolean; error?: string }> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.teardownExternalSources();
    this.stopAllVoices();

    try {
      const objectUrl = URL.createObjectURL(file);
      const isVideoFile =
        file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);

      let mediaEl: HTMLMediaElement;
      if (isVideoFile) {
        const videoEl = document.createElement('video');
        videoEl.playsInline = true;
        mediaEl = videoEl;
      } else {
        mediaEl = new Audio();
      }

      mediaEl.src = objectUrl;
      mediaEl.loop = true;
      mediaEl.crossOrigin = 'anonymous';
      mediaEl.preload = 'auto';

      const fileSource = ctx.createMediaElementSource(mediaEl);
      fileSource.connect(this.analyser!);
      this.analyser!.connect(this.compressor!);

      this.fileElement = mediaEl;
      this.fileSource = fileSource;
      this.fileObjectUrl = objectUrl;
      this.fileName = file.name;
      this.trackTitle = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
      this.mode = 'file';
      this.resetAnalysisState();
      this.rampMasterGain(0.85);
      this.onModeChange?.('file');

      await mediaEl.play();
      return { ok: true };
    } catch (err) {
      this.teardownExternalSources();
      this.mode = 'muted';
      this.onModeChange?.('muted');
      const isUnsupportedCodec =
        err instanceof DOMException &&
        (err.name === 'NotSupportedError' || err.name === 'AbortError');
      const message = isUnsupportedCodec
        ? 'Unsupported media format or codec. Try an MP3, WAV, M4A, or standard MP4 file.'
        : err instanceof Error
          ? err.message
          : 'Could not play selected audio or video file.';
      return { ok: false, error: message };
    }
  }

  public async setMode(
    nextMode: AudioSourceMode,
    file?: File
  ): Promise<{ ok: boolean; error?: string }> {
    if (nextMode === 'muted') {
      this.teardownExternalSources();
      this.stopAllVoices();
      this.mode = 'muted';
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.04);
      }
      this.onModeChange?.('muted');
      return { ok: true };
    }

    if (nextMode === 'system') {
      return this.connectSystemAudio();
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (nextMode === 'synth') {
      this.teardownExternalSources();
      this.mode = 'synth';
      this.rampMasterGain(0.85);
      this.onModeChange?.('synth');
      return { ok: true };
    }

    if (nextMode === 'mic') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return { ok: false, error: 'Microphone capture is not supported in this browser.' };
      }
      this.teardownExternalSources();
      this.stopAllVoices();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          video: false,
        });

        const micSource = ctx.createMediaStreamSource(stream);
        // Route Mic ONLY to analyser (never to destination) to prevent feedback loops
        micSource.connect(this.analyser!);

        stream.getAudioTracks().forEach((track) => {
          track.addEventListener('ended', () => {
            if (this.mode === 'mic') {
              void this.setMode('muted');
            }
          });
        });

        this.micStream = stream;
        this.micSource = micSource;
        this.mode = 'mic';
        this.resetAnalysisState();
        this.rampMasterGain(0.0001);
        this.onModeChange?.('mic');
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Microphone permission denied.';
        this.mode = 'muted';
        this.onModeChange?.('muted');
        return { ok: false, error: message };
      }
    }

    if (nextMode === 'file') {
      if (!file) {
        return { ok: false, error: 'Select an audio or MP4 video file to enable File reactive mode.' };
      }
      return this.connectAudioFile(file);
    }

    return { ok: false, error: 'Unsupported audio mode.' };
  }

  private resetAnalysisState(): void {
    this.prevLowBins.fill(0);
    this.fluxHistory.fill(0);
    this.fluxCursor = 0;
    this.fluxCount = 0;
    this.visHistory.fill(0);
    this.visCursor = 0;
    this.visCount = 0;
    this.prevVisPeak = 0;
    this.beatImpulse = 0;
    this.lastBeatTime = 0;
  }

  private rampMasterGain(target: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.04);
  }

  private teardownExternalSources(): void {
    if (this.systemSource) {
      try {
        this.systemSource.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      this.systemSource = null;
    }

    if (this.systemStream) {
      this.systemStream.getTracks().forEach((track) => track.stop());
      this.systemStream = null;
    }

    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      this.micSource = null;
    }

    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }

    if (this.fileElement) {
      this.fileElement.pause();
      this.fileElement.removeAttribute('src');
      this.fileElement.load();
      this.fileElement = null;
    }

    if (this.fileSource) {
      try {
        this.fileSource.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      this.fileSource = null;
    }

    if (this.analyser && this.compressor) {
      try {
        this.analyser.disconnect(this.compressor);
      } catch {
        // Not connected in system/mic/synth mode
      }
    }

    if (this.fileObjectUrl) {
      URL.revokeObjectURL(this.fileObjectUrl);
      this.fileObjectUrl = null;
    }

    this.fileName = null;
    this.trackTitle = '';
  }

  private stopAllVoices(): void {
    if (!this.ctx) {
      this.activeVoices = [];
      return;
    }
    const now = this.ctx.currentTime;
    for (const voice of this.activeVoices) {
      voice.stopEarly(now);
    }
    this.activeVoices = [];
  }

  public destroy(): void {
    this.teardownExternalSources();
    this.stopAllVoices();
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.compressor = null;
      this.synthBus = null;
      this.analyser = null;
      this.recordDest = null;
      void ctx.close().catch(() => {});
    }
    this.mode = 'muted';
  }

  // ---------- Musical Note Mapping & Polyphonic Voice Synthesis ----------

  private getScaleFreq(normPos: number, octaveSpan = 2, octaveOffset = 0): number {
    const intervals = SCALE_INTERVALS[this.scale];
    const totalSteps = intervals.length * octaveSpan;
    const step = Math.min(totalSteps - 1, Math.max(0, Math.floor(clamp01(normPos) * totalSteps)));
    const octave = Math.floor(step / intervals.length) + octaveOffset;
    const degree = step % intervals.length;
    const midi = BASE_MIDI_NOTE + octave * 12 + intervals[degree];
    return midiToFreq(midi);
  }

  private playVoice(
    freq: number,
    options: {
      velocity: number;
      attack: number;
      decay: number;
      release: number;
      brightness: number;
      startOffset?: number;
    }
  ): void {
    if (this.mode !== 'synth' || !this.ctx || !this.synthBus) return;
    if (this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const startTime = ctx.currentTime + (options.startOffset ?? 0);

    this.activeVoices = this.activeVoices.filter((v) => v.endTime > ctx.currentTime);
    while (this.activeVoices.length >= MAX_VOICES) {
      const oldest = this.activeVoices.shift();
      oldest?.stopEarly(ctx.currentTime);
    }

    const voiceGain = ctx.createGain();
    const voiceFilter = ctx.createBiquadFilter();
    voiceFilter.type = 'lowpass';

    const oscNodes: OscillatorNode[] = [];
    const peakGain = Math.min(0.24, Math.max(0.02, options.velocity * 0.2));

    let attack = options.attack;
    let release = options.release;
    let cutoff = 1200 + clamp01(options.brightness) * 2800;

    if (this.timbre === 'Glass') {
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, startTime);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(freq * 2, startTime);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.18, startTime);

      osc1.connect(voiceFilter);
      osc2.connect(harmGain);
      harmGain.connect(voiceFilter);
      oscNodes.push(osc1, osc2);
      cutoff = 2000 + clamp01(options.brightness) * 3200;
    } else if (this.timbre === 'Warm') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.connect(voiceFilter);
      oscNodes.push(osc);
      cutoff = 750 + clamp01(options.brightness) * 1400;
      attack = Math.max(attack, 0.045);
    } else {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq, startTime);
      osc1.detune.setValueAtTime(-7, startTime);
      osc2.detune.setValueAtTime(7, startTime);

      const padMix = ctx.createGain();
      padMix.gain.setValueAtTime(0.55, startTime);
      osc1.connect(padMix);
      osc2.connect(padMix);
      padMix.connect(voiceFilter);
      oscNodes.push(osc1, osc2);

      attack = Math.max(attack, 0.16);
      release = Math.max(release, 1.35);
      cutoff = 1100 + clamp01(options.brightness) * 2000;
    }

    voiceFilter.frequency.setValueAtTime(cutoff, startTime);
    voiceFilter.Q.setValueAtTime(0.8, startTime);
    voiceFilter.connect(voiceGain);
    voiceGain.connect(this.synthBus);

    const sustainLevel = peakGain * 0.45;
    const endTime = startTime + attack + options.decay + release + 0.05;

    voiceGain.gain.setValueAtTime(0.0001, startTime);
    voiceGain.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    voiceGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, sustainLevel),
      startTime + attack + options.decay
    );
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    for (const osc of oscNodes) {
      osc.start(startTime);
      osc.stop(endTime + 0.02);
    }

    let stopped = false;
    const stopEarly = (now: number): void => {
      if (stopped) return;
      stopped = true;
      try {
        voiceGain.gain.cancelScheduledValues(now);
        voiceGain.gain.setTargetAtTime(0.0001, now, 0.025);
        for (const osc of oscNodes) {
          osc.stop(now + 0.09);
        }
      } catch {
        // Oscillator may already have stopped
      }
    };

    this.activeVoices.push({ endTime, stopEarly });
  }

  public triggerShockwave(normX: number, normY: number): void {
    if (this.mode !== 'synth') return;
    const x = clamp01(normX);
    const brightness = 1 - clamp01(normY);

    const chordOffsets = [0, 0.16, 0.32];
    for (let i = 0; i < chordOffsets.length; i++) {
      const freq = this.getScaleFreq(Math.min(0.99, x * 0.72 + chordOffsets[i]), 2, 0);
      this.playVoice(freq, {
        velocity: 0.78 - i * 0.12,
        attack: 0.03 + i * 0.02,
        decay: 0.28,
        release: 1.15,
        brightness,
        startOffset: i * 0.048,
      });
    }
  }

  public triggerGesture(normX: number, normY: number, isRepelling: boolean): void {
    if (this.mode !== 'synth') return;
    const nowMs = performance.now();
    if (nowMs - this.lastGestureTime < GESTURE_COOLDOWN_MS) return;
    this.lastGestureTime = nowMs;

    const brightness = (1 - clamp01(normY)) * (isRepelling ? 1.0 : 0.7);
    const freq = this.getScaleFreq(normX, 2, isRepelling ? 1 : 0);

    this.playVoice(freq, {
      velocity: isRepelling ? 0.42 : 0.28,
      attack: 0.015,
      decay: 0.14,
      release: 0.55,
      brightness,
    });
  }

  public triggerClusterNote(normX: number, normY: number, energy: number): void {
    if (this.mode !== 'synth') return;
    const nowMs = performance.now();
    if (nowMs - this.lastClusterTime < CLUSTER_COOLDOWN_MS) return;
    this.lastClusterTime = nowMs;

    const freq = this.getScaleFreq(normX, 3, 0);
    this.playVoice(freq, {
      velocity: 0.18 + clamp01(energy) * 0.24,
      attack: 0.09,
      decay: 0.24,
      release: 0.95,
      brightness: (1 - clamp01(normY)) * 0.75,
    });
  }

  // ---------- Reactive Audio Analysis + Beat Detection (called in Simulation's rAF) ----------

  public sampleAnalysis(): AudioAnalysisSnapshot {
    const reactive =
      (this.mode === 'system' || this.mode === 'mic' || this.mode === 'file') &&
      this.analyser !== null &&
      this.ctx !== null;

    if (!reactive || !this.analyser || !this.ctx) {
      this.smoothBass *= 0.88;
      this.smoothMids *= 0.88;
      this.smoothHighs *= 0.88;
      this.beatImpulse *= 0.84;
      if (this.smoothBass < 0.001) this.smoothBass = 0;
      if (this.smoothMids < 0.001) this.smoothMids = 0;
      if (this.smoothHighs < 0.001) this.smoothHighs = 0;
      if (this.beatImpulse < 0.001) this.beatImpulse = 0;

      return {
        active: false,
        bass: this.smoothBass,
        mids: this.smoothMids,
        highs: this.smoothHighs,
        energy: 0,
        beat: this.beatImpulse,
        beatTriggered: false,
        bins: this.freqBins,
      };
    }

    this.analyser.getByteFrequencyData(this.freqBins);
    const binHz = this.ctx.sampleRate / this.analyser.fftSize;
    const binCount = this.freqBins.length;

    // Kick / sub-bass band (~40Hz–110Hz) for tight kick-only spectral flux
    const lowStart = Math.max(1, Math.floor(40 / binHz));
    const lowEnd = Math.min(binCount - 1, Math.max(lowStart + 1, Math.ceil(110 / binHz)));
    const lowSpan = Math.min(this.prevLowBins.length, lowEnd - lowStart + 1);

    let lowSum = 0;
    let positiveFlux = 0;
    for (let k = 0; k < lowSpan; k++) {
      const mag = this.freqBins[lowStart + k] / 255;
      lowSum += mag;
      const diff = mag - this.prevLowBins[k];
      if (diff > 0) {
        positiveFlux += diff;
      }
      this.prevLowBins[k] = mag;
    }
    const rawBass = lowSum / lowSpan;
    const flux = positiveFlux / lowSpan;
    this.smoothBass += (rawBass - this.smoothBass) * 0.28;

    // Mids (~200Hz–2.4kHz)
    const midStart = Math.min(binCount - 1, Math.max(lowEnd + 1, Math.floor(200 / binHz)));
    const midEnd = Math.min(binCount - 1, Math.max(midStart + 1, Math.ceil(2400 / binHz)));
    let midSum = 0;
    for (let i = midStart; i <= midEnd; i++) {
      midSum += this.freqBins[i];
    }
    const rawMids = midSum / ((midEnd - midStart + 1) * 255);
    this.smoothMids += (rawMids - this.smoothMids) * 0.22;

    // Highs (~2.5kHz–11kHz)
    const highStart = Math.min(binCount - 1, midEnd + 1);
    const highEnd = Math.min(binCount - 1, Math.max(highStart + 1, Math.ceil(11000 / binHz)));
    let highSum = 0;
    for (let i = highStart; i <= highEnd; i++) {
      highSum += this.freqBins[i];
    }
    const rawHighs = highSum / ((highEnd - highStart + 1) * 255);
    this.smoothHighs += (rawHighs - this.smoothHighs) * 0.24;

    // 1. Visualizer-synced peak metric: average of top ~20% tallest rendered spectrum bars
    const visMaxBin = Math.min(binCount - 1, Math.floor(binCount * 0.32));
    for (let i = 0; i < VIS_BAR_SAMPLES; i++) {
      const frac = (i + 0.5) / VIS_BAR_SAMPLES;
      const binIdx = Math.min(visMaxBin, Math.floor(frac * visMaxBin));
      this.visBarScratch[i] = this.freqBins[binIdx] / 255;
    }
    this.visBarScratch.sort();
    let topBarSum = 0;
    for (let i = VIS_BAR_SAMPLES - VIS_TOP_COUNT; i < VIS_BAR_SAMPLES; i++) {
      topBarSum += this.visBarScratch[i];
    }
    const visPeak = topBarSum / VIS_TOP_COUNT;

    let visBaseline = 0;
    if (this.visCount > 0) {
      let visSum = 0;
      for (let i = 0; i < this.visCount; i++) {
        visSum += this.visHistory[i];
      }
      visBaseline = visSum / this.visCount;
    }

    const visDelta = visPeak - this.prevVisPeak;
    const visSpike =
      this.visCount >= 6 &&
      visDelta > VIS_DELTA_THRESHOLD &&
      visPeak > visBaseline * VIS_BASELINE_MULT &&
      visPeak > VIS_MIN_PEAK;

    const visStrength = visSpike
      ? clamp01(
          0.65 +
            Math.min(
              1,
              (visDelta - VIS_DELTA_THRESHOLD) / 0.16 +
                Math.max(0, visPeak - visBaseline * VIS_BASELINE_MULT) / 0.28
            ) *
              0.35
        )
      : 0;

    // 2. Kick-only spectral-flux onset check (40Hz–110Hz)
    let kickDrop = false;
    let kickStrength = 0;
    if (this.fluxCount >= 8) {
      let sum = 0;
      let sumSq = 0;
      for (let i = 0; i < this.fluxCount; i++) {
        const v = this.fluxHistory[i];
        sum += v;
        sumSq += v * v;
      }
      const mean = sum / this.fluxCount;
      const variance = Math.max(0, sumSq / this.fluxCount - mean * mean);
      const stdDev = Math.sqrt(variance);
      const adaptiveThreshold = Math.max(
        FLUX_NOISE_FLOOR,
        mean + FLUX_SENSITIVITY * stdDev
      );

      if (
        rawBass > 0.14 &&
        flux > adaptiveThreshold &&
        flux > mean * FLUX_RELATIVE_MULT
      ) {
        kickDrop = true;
        const excess = flux - adaptiveThreshold;
        const normExcess = excess / Math.max(0.025, stdDev * 1.5 + 0.03);
        kickStrength = clamp01(0.65 + Math.min(1, normExcess) * 0.35);
      }
    }

    // 3. Unified refractory cooldown (~400ms) across visualizer spike & kick drop
    let beatTriggered = false;
    this.beatImpulse *= 0.86;
    if (this.beatImpulse < 0.005) this.beatImpulse = 0;

    const now = performance.now();
    if ((visSpike || kickDrop) && now - this.lastBeatTime >= BEAT_COOLDOWN_MS) {
      this.beatImpulse = Math.max(visStrength, kickStrength);
      this.lastBeatTime = now;
      beatTriggered = true;
    }

    // Push current visualizer peak & kick flux into rolling windows
    this.prevVisPeak = visPeak;
    this.visHistory[this.visCursor] = visPeak;
    this.visCursor = (this.visCursor + 1) % VIS_BASELINE_WINDOW;
    if (this.visCount < VIS_BASELINE_WINDOW) {
      this.visCount++;
    }

    this.fluxHistory[this.fluxCursor] = flux;
    this.fluxCursor = (this.fluxCursor + 1) % FLUX_WINDOW_SIZE;
    if (this.fluxCount < FLUX_WINDOW_SIZE) {
      this.fluxCount++;
    }

    const energy = clamp01(
      this.smoothBass * 0.45 + this.smoothMids * 0.35 + this.smoothHighs * 0.2
    );

    return {
      active: true,
      bass: this.smoothBass,
      mids: this.smoothMids,
      highs: this.smoothHighs,
      energy,
      beat: this.beatImpulse,
      beatTriggered,
      bins: this.freqBins,
    };
  }
}
