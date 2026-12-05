import type { AudioSourceMode, ScaleName, TimbreName } from '../types/patch';

export interface AudioAnalysisSnapshot {
  active: boolean;
  bass: number;
  mids: number;
  highs: number;
  energy: number;
  beat: number;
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
const BEAT_COOLDOWN_MS = 160;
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

  // Analyzer & beat detection state (sampled inside Simulation's single rAF loop)
  private freqBins = new Uint8Array(256);
  private smoothBass = 0;
  private smoothMids = 0;
  private smoothHighs = 0;
  private rollingBassAvg = 0;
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
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.76;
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
    this.rollingBassAvg = 0;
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
      this.analyser !== null;

    if (!reactive || !this.analyser) {
      this.smoothBass *= 0.88;
      this.smoothMids *= 0.88;
      this.smoothHighs *= 0.88;
      this.beatImpulse *= 0.82;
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
        bins: this.freqBins,
      };
    }

    this.analyser.getByteFrequencyData(this.freqBins);

    // Sub-bass & kick (bins 1..10 of 256)
    let bassSum = 0;
    for (let i = 1; i < 11; i++) {
      bassSum += this.freqBins[i];
    }
    const rawBass = bassSum / (10 * 255);
    this.smoothBass += (rawBass - this.smoothBass) * 0.26;

    // Mids: vocals, synth chords, snare body (bins 11..48)
    let midSum = 0;
    for (let i = 11; i < 49; i++) {
      midSum += this.freqBins[i];
    }
    const rawMids = midSum / (38 * 255);
    this.smoothMids += (rawMids - this.smoothMids) * 0.22;

    // Highs: hi-hats, cymbals, air/shimmer (bins 49..128)
    let highSum = 0;
    for (let i = 49; i < 129; i++) {
      highSum += this.freqBins[i];
    }
    const rawHighs = highSum / (80 * 255);
    this.smoothHighs += (rawHighs - this.smoothHighs) * 0.24;

    // Rolling-average beat / onset detection with ~160ms cooldown
    const now = performance.now();
    this.beatImpulse *= 0.85;
    if (this.beatImpulse < 0.005) this.beatImpulse = 0;

    if (this.rollingBassAvg === 0) {
      this.rollingBassAvg = rawBass;
    } else {
      this.rollingBassAvg += (rawBass - this.rollingBassAvg) * 0.05;
    }

    const threshold = Math.max(0.16, this.rollingBassAvg * 1.26 + 0.035);
    if (rawBass > threshold && now - this.lastBeatTime >= BEAT_COOLDOWN_MS) {
      const overshoot = rawBass - this.rollingBassAvg;
      this.beatImpulse = clamp01(0.72 + overshoot * 1.6);
      this.lastBeatTime = now;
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
      bins: this.freqBins,
    };
  }
}
