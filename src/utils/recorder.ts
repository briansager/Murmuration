export const MAX_RECORDING_SECONDS = 15;

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

export function isRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

export function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function formatRecordingTime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface RecorderCallbacks {
  onTick?: (elapsedSec: number) => void;
  onStop?: (error?: string) => void;
}

export class CanvasRecorder {
  private recorder: MediaRecorder | null = null;
  private canvasStream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private tickTimer: number | null = null;
  private maxDurationTimer: number | null = null;
  private startTime = 0;
  private aborted = false;

  public isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  public start(
    canvas: HTMLCanvasElement,
    audioStream: MediaStream | null,
    callbacks: RecorderCallbacks = {}
  ): { ok: boolean; error?: string } {
    if (!isRecordingSupported()) {
      return { ok: false, error: 'Recording is not supported in this browser.' };
    }
    if (this.isRecording()) {
      return { ok: false, error: 'Recording is already in progress.' };
    }

    try {
      const canvasStream = canvas.captureStream(60);
      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

      if (audioStream) {
        for (const audioTrack of audioStream.getAudioTracks()) {
          if (audioTrack.readyState === 'live') {
            tracks.push(audioTrack);
          }
        }
      }

      const combinedStream = new MediaStream(tracks);
      const mimeType = selectSupportedMimeType();
      const options: MediaRecorderOptions = {
        videoBitsPerSecond: 6_000_000,
      };
      if (mimeType) {
        options.mimeType = mimeType;
      }

      const recorder = new MediaRecorder(combinedStream, options);

      this.canvasStream = canvasStream;
      this.recorder = recorder;
      this.chunks = [];
      this.aborted = false;
      this.startTime = performance.now();

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        this.cleanupStreamsAndTimers();
        this.chunks = [];
        this.recorder = null;
        callbacks.onStop?.('Recording failed due to a browser media error.');
      };

      recorder.onstop = () => {
        this.cleanupStreamsAndTimers();
        const recordedChunks = this.chunks;
        const outputMime = recorder.mimeType || mimeType || 'video/webm';
        this.chunks = [];
        this.recorder = null;

        if (!this.aborted && recordedChunks.length > 0) {
          this.downloadBlob(new Blob(recordedChunks, { type: outputMime }));
        }
        callbacks.onStop?.();
      };

      recorder.start(250);
      callbacks.onTick?.(0);

      this.tickTimer = window.setInterval(() => {
        const elapsed = (performance.now() - this.startTime) / 1000;
        callbacks.onTick?.(Math.min(MAX_RECORDING_SECONDS, elapsed));
      }, 200);

      this.maxDurationTimer = window.setTimeout(() => {
        this.stop();
      }, MAX_RECORDING_SECONDS * 1000);

      return { ok: true };
    } catch (err) {
      this.cleanupStreamsAndTimers();
      this.chunks = [];
      this.recorder = null;
      const message = err instanceof Error ? err.message : 'Unable to start recording.';
      return { ok: false, error: message };
    }
  }

  public stop(): void {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        this.cleanupStreamsAndTimers();
        this.chunks = [];
        this.recorder = null;
      }
    }
  }

  public destroy(): void {
    this.aborted = true;
    this.stop();
    this.cleanupStreamsAndTimers();
    this.chunks = [];
    this.recorder = null;
  }

  private cleanupStreamsAndTimers(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.maxDurationTimer !== null) {
      window.clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    // Stop ONLY canvas capture tracks; audio tracks belong to AudioEngine
    if (this.canvasStream) {
      this.canvasStream.getTracks().forEach((track) => track.stop());
      this.canvasStream = null;
    }
  }

  private downloadBlob(blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19);
    const link = document.createElement('a');
    link.href = url;
    link.download = `murmuration-${timestamp}.webm`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Delay revoke slightly so browser finishes initiating download, then release memory
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1500);
  }
}
