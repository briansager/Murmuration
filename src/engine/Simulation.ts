import type { AudioAnalysisSnapshot } from '../audio/AudioEngine';
import {
  DEFAULT_PATCH,
  PALETTE_SPECS,
  type AudioSourceMode,
  type BehaviorMode,
  type PaletteName,
} from '../types/patch';

export interface SimulationConfig {
  mode: BehaviorMode;
  turbulence: number;
  trailLength: number;
  palette: PaletteName;
  audioMode: AudioSourceMode;
}

export interface SimulationCallbacks {
  onPauseChange?: (paused: boolean) => void;
  onShockwave?: (normX: number, normY: number) => void;
  onGesture?: (normX: number, normY: number, isRepelling: boolean) => void;
  onClusterEnergy?: (normX: number, normY: number, energy: number) => void;
  sampleAudio?: () => AudioAnalysisSnapshot;
}

interface Shockwave {
  x: number;
  y: number;
  life: number; // 1 -> 0
  radius: number;
}

interface GravityWell {
  x: number;
  y: number;
  life: number; // 1 -> 0 over WELL_LIFETIME_SEC
  spin: number; // +1 or -1 orbital direction
}

interface BeatWave {
  radius: number;
  startRadius: number;
  maxRadius: number;
  life: number; // 1 -> 0
  strength: number; // 0.6..1.0
}

interface PointerState {
  id: number | null;
  x: number;
  y: number;
  lastMoveX: number;
  lastMoveY: number;
  active: boolean;
  down: boolean;
  repelling: boolean;
  downX: number;
  downY: number;
  downTime: number;
  movedTooFar: boolean;
  pointerType: string;
}

const TWO_PI = Math.PI * 2;
const DESKTOP_PARTICLES = 800;
const MOBILE_PARTICLES = 400;
const MOBILE_BREAKPOINT = 768;

// Flow field (coarse 2D curl-noise grid)
const FLOW_CELL_SIZE = 40;
const BASE_NOISE_SCALE = 0.0022;
const FLOW_STRENGTH = 0.042;
const FLOW_TIME_SPEED = 0.0038;

// Spatial hash & neighbor interactions
const SPATIAL_CELL_SIZE = 65;
const LINK_DISTANCE = 65;
const MAX_LINKS_PER_PARTICLE = 4;
const SEPARATION_RADIUS = 16;
const SEPARATION_RADIUS_SQ = SEPARATION_RADIUS * SEPARATION_RADIUS;
const SEPARATION_STRENGTH = 0.045;
const MAX_SEPARATION_CHECKS = 8;

// Boids flocking constants
const BOID_PERCEPTION = 62;
const BOID_PERCEPTION_SQ = BOID_PERCEPTION * BOID_PERCEPTION;
const BOID_SEPARATION_SQ = 20 * 20;
const MAX_BOID_NEIGHBORS = 12;

// Gravity wells constants
const MAX_WELLS = 4;
const WELL_LIFETIME_SEC = 8.0;
const WELL_RADIUS = 320;
const WELL_RADIUS_SQ = WELL_RADIUS * WELL_RADIUS;

// Visualizer exclusion zone padding
const VISUALIZER_KEEP_OUT_PAD = 28;

// Pointer & shockwave physics
const HOLD_REPEL_MS = 200;
const TAP_MAX_DIST = 10;
const POINTER_RADIUS = 220;
const POINTER_RADIUS_SQ = POINTER_RADIUS * POINTER_RADIUS;
const POINTER_PULL = 0.09;
const POINTER_REPEL = 0.26;
const SHOCKWAVE_MAX_RADIUS = 270;
const SHOCKWAVE_POWER = 16;
const SHOCKWAVE_DECAY_PER_SEC = 1.8;

// Batched rendering constants
const HUE_BUCKETS = 32;
const LINK_BUCKETS = 4;
const MAX_LINKS_PER_BUCKET = 1200;
const BG_COLOR = '#0a0a12';

function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function noise3D(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = smoothstep(xf);
  const v = smoothstep(yf);
  const w = smoothstep(zf);

  const c000 = hash3(xi, yi, zi);
  const c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi);
  const c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1);
  const c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1);
  const c111 = hash3(xi + 1, yi + 1, zi + 1);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);

  const y0 = lerp(x00, x10, v);
  const y1 = lerp(x01, x11, v);

  return lerp(y0, y1, w);
}

export class Simulation {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: SimulationCallbacks;

  private width = 0;
  private height = 0;
  private lastDpr = 1;
  private resizeObserver: ResizeObserver | null = null;

  // Live config (updated without resetting particles)
  private config: SimulationConfig = {
    mode: DEFAULT_PATCH.mode,
    turbulence: DEFAULT_PATCH.turbulence,
    trailLength: DEFAULT_PATCH.trailLength,
    palette: DEFAULT_PATCH.palette,
    audioMode: 'muted',
  };

  // Structure-of-Arrays particle buffers for cache locality & zero GC churn
  private count = 0;
  private px = new Float32Array(DESKTOP_PARTICLES);
  private py = new Float32Array(DESKTOP_PARTICLES);
  private vx = new Float32Array(DESKTOP_PARTICLES);
  private vy = new Float32Array(DESKTOP_PARTICLES);
  private radius = new Float32Array(DESKTOP_PARTICLES);
  private speedMult = new Float32Array(DESKTOP_PARTICLES);
  private phase = new Float32Array(DESKTOP_PARTICLES);
  private gridX = new Float32Array(DESKTOP_PARTICLES);
  private gridY = new Float32Array(DESKTOP_PARTICLES);
  private bandRole = new Uint8Array(DESKTOP_PARTICLES); // 0=bass, 1=mids, 2=highs

  // Coarse 2D flow-field grid
  private flowCols = 0;
  private flowRows = 0;
  private flowPot = new Float32Array(0);
  private flowX = new Float32Array(0);
  private flowY = new Float32Array(0);

  // Zero-allocation spatial hash grid
  private spatialCols = 0;
  private spatialRows = 0;
  private cellHead = new Int32Array(0);
  private particleNext = new Int32Array(DESKTOP_PARTICLES);
  private linkCounts = new Uint8Array(DESKTOP_PARTICLES);

  // Batched render buckets
  private hueStyles: string[] = [];
  private hueBuckets: Int32Array[] = [];
  private hueBucketSizes = new Int32Array(HUE_BUCKETS);

  private linkStyles: string[] = [];
  private shockwaveRgb: [number, number, number] = [195, 225, 255];
  private linkBuckets: Float32Array[] = [];
  private linkBucketSizes = new Int32Array(LINK_BUCKETS);

  // Simulation time & state
  private t = Math.random() * 1000;
  private seedOffsetX = Math.random() * 500;
  private seedOffsetY = Math.random() * 500;
  private paused = false;
  private rafId: number | null = null;
  private lastTime = 0;
  private smoothedFps = 60;
  private lastClusterCheckTime = 0;

  // Latest audio analysis snapshot (sampled once per frame in loop)
  private audioSnapshot: AudioAnalysisSnapshot = {
    active: false,
    bass: 0,
    mids: 0,
    highs: 0,
    energy: 0,
    beat: 0,
    beatTriggered: false,
    bins: new Uint8Array(512),
  };

  private shockwaves: Shockwave[] = [];
  private wells: GravityWell[] = [];
  private beatWaves: BeatWave[] = [];
  private pointer: PointerState = {
    id: null,
    x: 0,
    y: 0,
    lastMoveX: 0,
    lastMoveY: 0,
    active: false,
    down: false,
    repelling: false,
    downX: 0,
    downY: 0,
    downTime: 0,
    movedTooFar: false,
    pointerType: 'mouse',
  };

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: SimulationCallbacks = {},
    initialConfig?: Partial<SimulationConfig>
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not acquire 2D rendering context');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.callbacks = callbacks;

    if (initialConfig) {
      this.config = { ...this.config, ...initialConfig };
    }

    for (let b = 0; b < HUE_BUCKETS; b++) {
      this.hueBuckets.push(new Int32Array(DESKTOP_PARTICLES));
    }
    for (let b = 0; b < LINK_BUCKETS; b++) {
      this.linkBuckets.push(new Float32Array(MAX_LINKS_PER_BUCKET * 4));
    }

    this.rebuildPaletteStyles(this.config.palette);
    this.handleResize();
    this.initParticles(this.getTargetCount());
    this.computeGridAnchors();
    this.clearCanvasSolid();
    this.bindEvents();
  }

  public updateConfig(partial: Partial<SimulationConfig>): void {
    const paletteChanged =
      partial.palette !== undefined && partial.palette !== this.config.palette;
    const modeChanged = partial.mode !== undefined && partial.mode !== this.config.mode;

    this.config = { ...this.config, ...partial };

    if (paletteChanged) {
      this.rebuildPaletteStyles(this.config.palette);
    }
    if (modeChanged) {
      if (this.config.mode === 'grid') {
        this.computeGridAnchors();
      }
      if (this.config.mode !== 'wells') {
        this.wells = [];
      }
    }
  }

  private rebuildPaletteStyles(paletteName: PaletteName): void {
    const spec = PALETTE_SPECS[paletteName];
    this.hueStyles = [];
    for (let b = 0; b < HUE_BUCKETS; b++) {
      const frac = b / (HUE_BUCKETS - 1);
      const wave = Math.sin(frac * Math.PI);
      const hue = (spec.hueStart + wave * spec.hueSpan) % 360;
      const lightness =
        paletteName === 'Monochrome'
          ? Math.round(52 + wave * 36)
          : spec.lightness;
      this.hueStyles.push(`hsl(${Math.round(hue)}, ${spec.saturation}%, ${lightness}%)`);
    }

    const [lr, lg, lb] = spec.linkRgb;
    this.linkStyles = [
      `rgba(${lr}, ${lg}, ${lb}, 0.06)`,
      `rgba(${lr}, ${lg}, ${lb}, 0.13)`,
      `rgba(${lr}, ${lg}, ${lb}, 0.21)`,
      `rgba(${lr}, ${lg}, ${lb}, 0.30)`,
    ];
    this.shockwaveRgb = spec.shockwaveRgb;
  }

  private computeGridAnchors(): void {
    if (this.count <= 0 || this.width <= 0 || this.height <= 0) return;
    const aspect = this.width / this.height;
    const cols = Math.max(4, Math.round(Math.sqrt(this.count * aspect)));
    const rows = Math.max(4, Math.ceil(this.count / cols));
    const padX = Math.min(48, this.width * 0.05);
    const padY = Math.min(48, this.height * 0.05);
    const usableW = Math.max(1, this.width - padX * 2);
    const usableH = Math.max(1, this.height - padY * 2);
    const stepX = cols > 1 ? usableW / (cols - 1) : 0;
    const stepY = rows > 1 ? usableH / (rows - 1) : 0;

    for (let i = 0; i < this.count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      this.gridX[i] = padX + col * stepX;
      this.gridY[i] = padY + row * stepY;
    }
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
  }

  public togglePause(): boolean {
    this.paused = !this.paused;
    this.callbacks.onPauseChange?.(this.paused);
    return this.paused;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public getStats(): { fps: number; particleCount: number } {
    return {
      fps: this.paused ? 0 : Math.round(this.smoothedFps),
      particleCount: this.count,
    };
  }

  public scatter(): void {
    this.t = Math.random() * 1000;
    this.seedOffsetX = Math.random() * 500;
    this.seedOffsetY = Math.random() * 500;

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    for (let i = 0; i < this.count; i++) {
      const angle = Math.random() * TWO_PI;
      const burst = 2.5 + Math.random() * 5.5;
      const dx = this.px[i] - cx;
      const dy = this.py[i] - cy;
      const dist = Math.hypot(dx, dy) || 1;
      this.vx[i] = Math.cos(angle) * burst + (dx / dist) * 1.6;
      this.vy[i] = Math.sin(angle) * burst + (dy / dist) * 1.6;
      if (this.config.mode !== 'grid' && Math.random() < 0.45) {
        this.px[i] = Math.random() * this.width;
        this.py[i] = Math.random() * this.height;
      }
    }

    if (this.paused) {
      this.buildSpatialHash();
      this.render(1);
    }
  }

  private getTargetCount(): number {
    return this.width < MOBILE_BREAKPOINT ? MOBILE_PARTICLES : DESKTOP_PARTICLES;
  }

  private initParticles(targetCount: number): void {
    this.count = targetCount;
    for (let i = 0; i < targetCount; i++) {
      this.spawnParticle(i);
    }
  }

  private spawnParticle(i: number): void {
    this.px[i] = Math.random() * this.width;
    this.py[i] = Math.random() * this.height;
    this.vx[i] = (Math.random() - 0.5) * 3;
    this.vy[i] = (Math.random() - 0.5) * 3;
    this.radius[i] = Math.random() * 1.5 + 0.7;
    this.speedMult[i] = 0.8 + Math.random() * 0.45;
    this.phase[i] = Math.random() * TWO_PI;
    this.bandRole[i] = i % 3;
  }

  private isReactiveMusicMode(): boolean {
    const m = this.config.audioMode;
    return m === 'system' || m === 'mic' || m === 'file';
  }

  private clearCanvasSolid(): void {
    this.ctx.fillStyle = BG_COLOR;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const newWidth = Math.max(
      1,
      Math.round(parent?.clientWidth || window.visualViewport?.width || window.innerWidth)
    );
    const newHeight = Math.max(
      1,
      Math.round(parent?.clientHeight || window.visualViewport?.height || window.innerHeight)
    );
    const newDpr = Math.min(window.devicePixelRatio || 1, 2);

    if (newWidth === this.width && newHeight === this.height && newDpr === this.lastDpr) {
      return;
    }

    const prevWidth = this.width || newWidth;
    const prevHeight = this.height || newHeight;

    this.width = newWidth;
    this.height = newHeight;
    this.lastDpr = newDpr;

    this.canvas.width = Math.floor(newWidth * newDpr);
    this.canvas.height = Math.floor(newHeight * newDpr);
    this.canvas.style.width = `${newWidth}px`;
    this.canvas.style.height = `${newHeight}px`;
    this.ctx.setTransform(newDpr, 0, 0, newDpr, 0, 0);

    this.flowCols = Math.ceil(newWidth / FLOW_CELL_SIZE) + 3;
    this.flowRows = Math.ceil(newHeight / FLOW_CELL_SIZE) + 3;
    const flowSize = this.flowCols * this.flowRows;
    if (this.flowPot.length < flowSize) {
      this.flowPot = new Float32Array(flowSize);
      this.flowX = new Float32Array(flowSize);
      this.flowY = new Float32Array(flowSize);
    }

    this.spatialCols = Math.max(1, Math.ceil(newWidth / SPATIAL_CELL_SIZE));
    this.spatialRows = Math.max(1, Math.ceil(newHeight / SPATIAL_CELL_SIZE));
    const spatialSize = this.spatialCols * this.spatialRows;
    if (this.cellHead.length < spatialSize) {
      this.cellHead = new Int32Array(spatialSize);
    }

    const sx = newWidth / prevWidth;
    const sy = newHeight / prevHeight;

    if (this.count > 0) {
      for (let i = 0; i < this.count; i++) {
        this.px[i] = Math.min(newWidth - 0.01, Math.max(0, this.px[i] * sx));
        this.py[i] = Math.min(newHeight - 0.01, Math.max(0, this.py[i] * sy));
      }

      const targetCount = this.getTargetCount();
      if (targetCount > this.count) {
        for (let i = this.count; i < targetCount; i++) {
          this.spawnParticle(i);
        }
      }
      this.count = targetCount;
      this.computeGridAnchors();
    }

    for (const well of this.wells) {
      well.x = Math.min(newWidth, Math.max(0, well.x * sx));
      well.y = Math.min(newHeight, Math.max(0, well.y * sy));
    }
    for (const sw of this.shockwaves) {
      sw.x = Math.min(newWidth, Math.max(0, sw.x * sx));
      sw.y = Math.min(newHeight, Math.max(0, sw.y * sy));
    }

    this.clearCanvasSolid();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.pointer.id !== null && this.pointer.id !== e.pointerId) return;

    this.pointer.id = e.pointerId;
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.lastMoveX = e.clientX;
    this.pointer.lastMoveY = e.clientY;
    this.pointer.active = true;
    this.pointer.down = true;
    this.pointer.repelling = false;
    this.pointer.downX = e.clientX;
    this.pointer.downY = e.clientY;
    this.pointer.downTime = performance.now();
    this.pointer.movedTooFar = false;
    this.pointer.pointerType = e.pointerType;

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.pointer.id !== null && this.pointer.id !== e.pointerId) return;

    const moveDx = e.clientX - this.pointer.lastMoveX;
    const moveDy = e.clientY - this.pointer.lastMoveY;
    const moveDistSq = moveDx * moveDx + moveDy * moveDy;

    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.active = true;
    this.pointer.pointerType = e.pointerType;

    if (moveDistSq > 196) {
      this.pointer.lastMoveX = e.clientX;
      this.pointer.lastMoveY = e.clientY;
      if (this.config.audioMode === 'synth' && !this.paused) {
        this.callbacks.onGesture?.(
          e.clientX / this.width,
          e.clientY / this.height,
          this.pointer.repelling
        );
      }
    }

    if (this.pointer.down && !this.pointer.movedTooFar) {
      const dx = e.clientX - this.pointer.downX;
      const dy = e.clientY - this.pointer.downY;
      if (dx * dx + dy * dy >= TAP_MAX_DIST * TAP_MAX_DIST) {
        this.pointer.movedTooFar = true;
      }
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.pointer.id !== e.pointerId) return;

    const elapsed = performance.now() - this.pointer.downTime;
    const dx = e.clientX - this.pointer.downX;
    const dy = e.clientY - this.pointer.downY;
    const distSq = dx * dx + dy * dy;

    if (
      !this.pointer.repelling &&
      !this.pointer.movedTooFar &&
      elapsed < HOLD_REPEL_MS &&
      distSq < TAP_MAX_DIST * TAP_MAX_DIST
    ) {
      if (this.config.mode === 'wells') {
        if (this.wells.length >= MAX_WELLS) {
          this.wells.shift();
        }
        this.wells.push({
          x: e.clientX,
          y: e.clientY,
          life: 1,
          spin: this.wells.length % 2 === 0 ? 1 : -1,
        });
      } else {
        this.shockwaves.push({
          x: e.clientX,
          y: e.clientY,
          life: 1,
          radius: 0,
        });
      }

      if (this.config.audioMode === 'synth') {
        this.callbacks.onShockwave?.(e.clientX / this.width, e.clientY / this.height);
      }
    }

    this.releasePointer(e.pointerId, e.pointerType);
  };

  private handlePointerCancel = (e: PointerEvent): void => {
    if (this.pointer.id !== e.pointerId) return;
    this.releasePointer(e.pointerId, e.pointerType);
  };

  private handlePointerLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && !this.pointer.down) {
      this.pointer.active = false;
    }
  };

  private releasePointer(pointerId: number, pointerType: string): void {
    try {
      if (this.canvas.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release errors
    }
    this.pointer.id = null;
    this.pointer.down = false;
    this.pointer.repelling = false;
    this.pointer.movedTooFar = false;
    if (pointerType !== 'mouse') {
      this.pointer.active = false;
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLButtonElement
    ) {
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      this.togglePause();
    } else if (e.code === 'KeyR') {
      this.scatter();
    }
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      const target = this.canvas.parentElement ?? this.canvas;
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(target);
    }
    window.addEventListener('keydown', this.handleKeyDown);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    window.removeEventListener('keydown', this.handleKeyDown);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
  }

  private getVisualizerBaseRadius(bass: number): number {
    const minDim = Math.min(this.width, this.height);
    const base = Math.max(32, Math.min(115, minDim * 0.14));
    const bassLift = Math.min(26, minDim * 0.045) * bass;
    return base + bassLift;
  }

  private getVisualizerMaxBarLen(): number {
    const minDim = Math.min(this.width, this.height);
    return Math.max(24, Math.min(110, minDim * 0.13));
  }

  private getVisualizerOuterSpectrumRadius(bass: number): number {
    const minDim = Math.min(this.width, this.height);
    const outer = this.getVisualizerBaseRadius(bass) + this.getVisualizerMaxBarLen() * 0.85;
    return Math.min(minDim * 0.41, outer);
  }

  private getVisualizerKeepOutRadius(bass: number): number {
    const minDim = Math.min(this.width, this.height);
    // Clamp so keep-out circle never exceeds 44% of the shortest viewport axis
    return Math.min(
      minDim * 0.44,
      this.getVisualizerOuterSpectrumRadius(bass) + VISUALIZER_KEEP_OUT_PAD
    );
  }

  private computeFlowField(): void {
    const cols = this.flowCols;
    const rows = this.flowRows;
    const pot = this.flowPot;
    const fx = this.flowX;
    const fy = this.flowY;

    const turb = this.config.turbulence;
    const s1 = BASE_NOISE_SCALE * (0.75 + turb * 0.25);
    const s2 = s1 * 2.5;
    const t1 = this.t;
    const t2 = this.t * 1.5;
    const ox = this.seedOffsetX;
    const oy = this.seedOffsetY;

    for (let gy = 0; gy < rows; gy++) {
      const wy = (gy - 1) * FLOW_CELL_SIZE;
      const rowOffset = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const wx = (gx - 1) * FLOW_CELL_SIZE;
        const n1 = noise3D(wx * s1 + ox, wy * s1 + oy, t1);
        const n2 = noise3D(wx * s2 + ox * 1.7, wy * s2 + oy * 1.7, t2);
        pot[rowOffset + gx] = n1 + n2 * (0.3 + turb * 0.12);
      }
    }

    const invTwoEps = 1 / (2 * FLOW_CELL_SIZE * s1);
    for (let gy = 1; gy < rows - 1; gy++) {
      const rowOffset = gy * cols;
      const upOffset = (gy - 1) * cols;
      const downOffset = (gy + 1) * cols;
      for (let gx = 1; gx < cols - 1; gx++) {
        const idx = rowOffset + gx;
        const dPotDy = (pot[downOffset + gx] - pot[upOffset + gx]) * invTwoEps;
        const dPotDx = (pot[idx + 1] - pot[idx - 1]) * invTwoEps;
        fx[idx] = dPotDy;
        fy[idx] = -dPotDx;
      }
    }
  }

  private buildSpatialHash(): void {
    const totalCells = this.spatialCols * this.spatialRows;
    const cellHead = this.cellHead;
    const particleNext = this.particleNext;

    cellHead.fill(-1, 0, totalCells);

    const cols = this.spatialCols;
    const rows = this.spatialRows;
    const invCell = 1 / SPATIAL_CELL_SIZE;

    for (let i = 0; i < this.count; i++) {
      let cx = (this.px[i] * invCell) | 0;
      let cy = (this.py[i] * invCell) | 0;
      if (cx < 0) cx = 0;
      else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0;
      else if (cy >= rows) cy = rows - 1;

      const cellIdx = cy * cols + cx;
      particleNext[i] = cellHead[cellIdx];
      cellHead[cellIdx] = i;
    }
  }

  private sampleFlowField(x: number, y: number): [number, number] {
    const flowCols = this.flowCols;
    const gxF = x / FLOW_CELL_SIZE + 1;
    const gyF = y / FLOW_CELL_SIZE + 1;
    const gx0 = Math.max(0, Math.min(flowCols - 2, gxF | 0));
    const gy0 = Math.max(0, Math.min(this.flowRows - 2, gyF | 0));
    const tx = gxF - gx0;
    const ty = gyF - gy0;
    const oneMinusTx = 1 - tx;
    const oneMinusTy = 1 - ty;

    const idx00 = gy0 * flowCols + gx0;
    const idx10 = idx00 + 1;
    const idx01 = idx00 + flowCols;
    const idx11 = idx01 + 1;

    const w00 = oneMinusTx * oneMinusTy;
    const w10 = tx * oneMinusTy;
    const w01 = oneMinusTx * ty;
    const w11 = tx * ty;

    return [
      this.flowX[idx00] * w00 +
        this.flowX[idx10] * w10 +
        this.flowX[idx01] * w01 +
        this.flowX[idx11] * w11,
      this.flowY[idx00] * w00 +
        this.flowY[idx10] * w10 +
        this.flowY[idx01] * w01 +
        this.flowY[idx11] * w11,
    ];
  }

  private updatePhysics(dt: number, now: number): void {
    const dtScale = dt * 60;
    const bass = this.audioSnapshot.bass;
    const mids = this.audioSnapshot.mids;
    const highs = this.audioSnapshot.highs;
    const energy = this.audioSnapshot.energy;
    const beat = this.audioSnapshot.beat;
    const turb = this.config.turbulence;
    const mode = this.config.mode;
    const reactiveMusic = this.isReactiveMusicMode();

    this.t +=
      (FLOW_TIME_SPEED * (0.65 + turb * 0.35) + bass * 0.011 + mids * 0.006) * dtScale;

    if (this.pointer.down && !this.pointer.repelling) {
      if (now - this.pointer.downTime >= HOLD_REPEL_MS) {
        this.pointer.repelling = true;
      }
    }

    if (this.pointer.repelling && this.config.audioMode === 'synth') {
      this.callbacks.onGesture?.(
        this.pointer.x / this.width,
        this.pointer.y / this.height,
        true
      );
    }

    // Update decaying shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= SHOCKWAVE_DECAY_PER_SEC * dt;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
      } else {
        sw.radius = (1 - sw.life) * SHOCKWAVE_MAX_RADIUS;
      }
    }

    // Update decaying gravity wells (~8s lifetime)
    for (let i = this.wells.length - 1; i >= 0; i--) {
      this.wells[i].life -= dt / WELL_LIFETIME_SEC;
      if (this.wells[i].life <= 0) {
        this.wells.splice(i, 1);
      }
    }

    const W = this.width;
    const H = this.height;
    const centerX = W * 0.5;
    const centerY = H * 0.5;
    const minDim = Math.min(W, H);

    // Hard exclusion zone for System / Mic / File reactive visualizer
    const keepOutRadius = reactiveMusic ? this.getVisualizerKeepOutRadius(bass) : 0;
    const steerRadius = keepOutRadius + 44;
    const steerRadiusSq = steerRadius * steerRadius;
    const keepOutRadiusSq = keepOutRadius * keepOutRadius;

    // Emit & advance consistent circular beat waves starting at outerSpectrumRadius
    if (reactiveMusic) {
      if (this.audioSnapshot.beatTriggered) {
        const startRadius = this.getVisualizerOuterSpectrumRadius(bass);
        if (this.beatWaves.length >= 2) {
          this.beatWaves.shift();
        }
        this.beatWaves.push({
          radius: startRadius,
          startRadius,
          maxRadius: Math.hypot(W, H) * 0.56,
          life: 1,
          strength: Math.max(0.65, beat),
        });
      }

      for (let i = this.beatWaves.length - 1; i >= 0; i--) {
        const bw = this.beatWaves[i];
        const waveSpeed = 310 + bw.strength * 95 + energy * 55;
        bw.radius += waveSpeed * dt;
        const span = Math.max(1, bw.maxRadius - bw.startRadius);
        bw.life = Math.max(0, 1 - (bw.radius - bw.startRadius) / span);
        if (bw.life <= 0) {
          this.beatWaves.splice(i, 1);
        }
      }
    } else if (this.beatWaves.length > 0) {
      this.beatWaves = [];
    }

    // Compute curl flow field in reactive music mode and all non-grid modes
    if (reactiveMusic || mode !== 'grid') {
      this.computeFlowField();
    }
    this.buildSpatialHash();

    const count = this.count;
    const px = this.px;
    const py = this.py;
    const vx = this.vx;
    const vy = this.vy;
    const speedMult = this.speedMult;
    const phase = this.phase;
    const gridX = this.gridX;
    const gridY = this.gridY;
    const bandRole = this.bandRole;

    const spatialCols = this.spatialCols;
    const spatialRows = this.spatialRows;
    const cellHead = this.cellHead;
    const particleNext = this.particleNext;
    const invSpatialCell = 1 / SPATIAL_CELL_SIZE;

    const ptrActive = this.pointer.active;
    const ptrX = this.pointer.x;
    const ptrY = this.pointer.y;
    const ptrSign = this.pointer.repelling ? -1 : 1;
    const ptrStrength = (this.pointer.repelling ? POINTER_REPEL : POINTER_PULL) * dtScale;

    const shockwaves = this.shockwaves;
    const shockwaveCount = shockwaves.length;
    const wells = this.wells;
    const wellCount = wells.length;
    const beatWaves = this.beatWaves;
    const beatWaveCount = beatWaves.length;

    const damping = Math.pow(
      reactiveMusic
        ? 0.962
        : mode === 'grid'
          ? 0.91
          : mode === 'boids'
            ? 0.985
            : 0.965,
      dtScale
    );
    const maxBaseSpeed = reactiveMusic
      ? 3.4 + bass * 3.4 + mids * 1.8 + beat * 2.2
      : (mode === 'vortex' ? 4.4 : mode === 'boids' ? 3.8 : mode === 'wells' ? 4.6 : 3.2) *
          (0.75 + turb * 0.25);
    const flowScale = (FLOW_STRENGTH * turb + bass * 0.055 + mids * 0.045) * dtScale;
    const flutterScale = 0.025 * turb * dtScale;
    const sepScale = SEPARATION_STRENGTH * dtScale;
    const flutterTime = this.t * 15;

    let peakSpeedSq = 0;
    let peakX = 0;
    let peakY = 0;

    for (let i = 0; i < count; i++) {
      const x = px[i];
      const y = py[i];
      let nvx = vx[i];
      let nvy = vy[i];
      const sm = speedMult[i];

      // ---------- Core Physics: Dedicated Music Choreography vs 5 Normal Modes ----------
      if (reactiveMusic) {
        const role = bandRole[i];
        const dxC = x - centerX;
        const dyC = y - centerY;
        const distC = Math.hypot(dxC, dyC) || 1;
        const rx = dxC / distC;
        const ry = dyC / distC;
        const ph = phase[i];
        const normPh = ph / TWO_PI;

        if (role === 0) {
          // Bass particles: orbit near outer visualizer boundary & surge outward on beats
          const targetR =
            keepOutRadius + 20 + normPh * Math.min(78, minDim * 0.14) + beat * 42;
          const radialErr = (targetR - distC) / Math.max(90, minDim * 0.24);
          const orbitSwirl = (0.13 + bass * 0.22 + beat * 0.16) * dtScale * sm;
          const radialForce = (radialErr * 0.14 + beat * 0.34) * dtScale;

          nvx += -ry * orbitSwirl + rx * radialForce;
          nvy += rx * orbitSwirl + ry * radialForce;
        } else if (role === 1) {
          // Mid particles: wider harmonic ribbons steered by curl flow + mids swirl
          const targetR = keepOutRadius + minDim * 0.14 + normPh * minDim * 0.24;
          const radialErr = (targetR - distC) / Math.max(140, minDim * 0.38);
          const midSwirl = (0.07 + mids * 0.22) * dtScale * sm;
          const [cfx, cfy] = this.sampleFlowField(x, y);

          nvx +=
            -ry * midSwirl +
            rx * radialErr * (0.055 + mids * 0.05) * dtScale +
            cfx * flowScale * (0.65 + mids * 0.7) * sm;
          nvy +=
            rx * midSwirl +
            ry * radialErr * (0.055 + mids * 0.05) * dtScale +
            cfy * flowScale * (0.65 + mids * 0.7) * sm;
        } else {
          // High particles: outer field drift with delicate shimmer jitter on highs
          const minOuterR = keepOutRadius + minDim * 0.26;
          const [cfx, cfy] = this.sampleFlowField(x, y);
          const shimmer = (0.03 + highs * 0.26) * dtScale;
          const jitterAngle = flutterTime * 2.2 + ph;

          nvx +=
            cfx * flowScale * (0.55 + highs * 0.5) * sm +
            Math.cos(jitterAngle) * shimmer;
          nvy +=
            cfy * flowScale * (0.55 + highs * 0.5) * sm +
            Math.sin(jitterAngle) * shimmer;

          if (distC < minOuterR) {
            const pushOut = ((minOuterR - distC) / minOuterR) * 0.1 * dtScale;
            nvx += rx * pushOut - ry * 0.05 * dtScale;
            nvy += ry * pushOut + rx * 0.05 * dtScale;
          }
        }

        // Uniform 360-degree radial push band as each circular beat wave passes through
        for (let b = 0; b < beatWaveCount; b++) {
          const bw = beatWaves[b];
          const bandDelta = Math.abs(distC - bw.radius);
          if (bandDelta < 48) {
            const waveFalloff = Math.cos((bandDelta / 48) * (Math.PI * 0.5));
            const wavePush =
              waveFalloff * bw.life * (0.58 + bw.strength * 0.55) * dtScale;
            nvx += rx * wavePush;
            nvy += ry * wavePush;
          }
        }
      } else if (mode === 'murmuration') {
        const [cfx, cfy] = this.sampleFlowField(x, y);
        nvx += cfx * flowScale * sm;
        nvy += cfy * flowScale * sm;

        const ph = flutterTime + phase[i];
        nvx += Math.cos(ph) * flutterScale;
        nvy += Math.sin(ph) * flutterScale;
      } else if (mode === 'vortex') {
        // Strong orbital swirl around canvas center + secondary swirl around active pointer
        const targetBand = Math.max(keepOutRadius + 48, minDim * 0.27);
        const dxC = x - centerX;
        const dyC = y - centerY;
        const distC = Math.hypot(dxC, dyC) || 1;
        const rx = dxC / distC;
        const ry = dyC / distC;

        // Counter-clockwise tangential acceleration + gentle centripetal pull toward orbital band
        const swirl = (0.14 * (0.7 + turb * 0.35) + bass * 0.12) * dtScale * sm;
        const radialError = (targetBand - distC) / Math.max(120, minDim * 0.45);
        const pull = radialError * 0.085 * dtScale;
        nvx += -ry * swirl + rx * pull;
        nvy += rx * swirl + ry * pull;

        // Subtle curl-noise modulation so the vortex breathes organically
        const [cfx, cfy] = this.sampleFlowField(x, y);
        nvx += cfx * flowScale * 0.35 * sm;
        nvy += cfy * flowScale * 0.35 * sm;

        if (ptrActive) {
          const pdx = x - ptrX;
          const pdy = y - ptrY;
          const pdist2 = pdx * pdx + pdy * pdy;
          if (pdist2 < POINTER_RADIUS_SQ && pdist2 > 4) {
            const pd = Math.sqrt(pdist2);
            const pfall = (POINTER_RADIUS - pd) / POINTER_RADIUS;
            const prx = pdx / pd;
            const pry = pdy / pd;
            const pSwirl = 0.22 * pfall * dtScale * (this.pointer.repelling ? -1 : 1);
            nvx += -pry * pSwirl;
            nvy += prx * pSwirl;
          }
        }
      } else if (mode === 'boids') {
        // Spatial-hash flocking: alignment + cohesion + separation
        let cx = (x * invSpatialCell) | 0;
        let cy = (y * invSpatialCell) | 0;
        if (cx < 0) cx = 0;
        else if (cx >= spatialCols) cx = spatialCols - 1;
        if (cy < 0) cy = 0;
        else if (cy >= spatialRows) cy = spatialRows - 1;

        const minNx = cx > 0 ? cx - 1 : 0;
        const maxNx = cx < spatialCols - 1 ? cx + 1 : spatialCols - 1;
        const minNy = cy > 0 ? cy - 1 : 0;
        const maxNy = cy < spatialRows - 1 ? cy + 1 : spatialRows - 1;

        let alignX = 0;
        let alignY = 0;
        let cohX = 0;
        let cohY = 0;
        let sepX = 0;
        let sepY = 0;
        let neighbors = 0;

        for (let ny = minNy; ny <= maxNy && neighbors < MAX_BOID_NEIGHBORS; ny++) {
          const rowOff = ny * spatialCols;
          for (let nx = minNx; nx <= maxNx && neighbors < MAX_BOID_NEIGHBORS; nx++) {
            let j = cellHead[rowOff + nx];
            while (j !== -1 && neighbors < MAX_BOID_NEIGHBORS) {
              if (j !== i) {
                const dx = px[j] - x;
                const dy = py[j] - y;
                const d2 = dx * dx + dy * dy;
                if (d2 > 0.01 && d2 < BOID_PERCEPTION_SQ) {
                  alignX += vx[j];
                  alignY += vy[j];
                  cohX += px[j];
                  cohY += py[j];
                  neighbors++;
                  if (d2 < BOID_SEPARATION_SQ) {
                    const invD = 1 / Math.sqrt(d2);
                    sepX -= dx * invD;
                    sepY -= dy * invD;
                  }
                }
              }
              j = particleNext[j];
            }
          }
        }

        if (neighbors > 0) {
          const invN = 1 / neighbors;
          nvx += (alignX * invN - nvx) * 0.055 * dtScale;
          nvy += (alignY * invN - nvy) * 0.055 * dtScale;
          nvx += (cohX * invN - x) * 0.0022 * dtScale;
          nvy += (cohY * invN - y) * 0.0022 * dtScale;
          nvx += sepX * 0.085 * dtScale;
          nvy += sepY * 0.085 * dtScale;
        }

        // Light curl breeze so flocks keep curving gracefully
        const [cfx, cfy] = this.sampleFlowField(x, y);
        nvx += cfx * flowScale * 0.28 * sm;
        nvy += cfy * flowScale * 0.28 * sm;

        // Maintain minimum cruise speed for lively flocking
        const curSpd2 = nvx * nvx + nvy * nvy;
        const minCruise = 1.35 * sm;
        if (curSpd2 < minCruise * minCruise && curSpd2 > 0.0001) {
          const boost = minCruise / Math.sqrt(curSpd2);
          nvx *= boost;
          nvy *= boost;
        }
      } else if (mode === 'grid') {
        // Elastic spring lattice anchored to evenly spaced grid positions
        const ax = gridX[i];
        const ay = gridY[i];
        const wave = Math.sin(this.t * 4 + ax * 0.012 + ay * 0.012) * (2.5 * turb + bass * 8);
        const targetX = ax + Math.cos(phase[i] + this.t * 3) * wave;
        const targetY = ay + Math.sin(phase[i] + this.t * 3) * wave;

        const springK = 0.048 * dtScale;
        nvx += (targetX - x) * springK;
        nvy += (targetY - y) * springK;
      } else if (mode === 'wells') {
        // Gentle ambient curl drift + strong orbital slingshot around active gravity wells
        const [cfx, cfy] = this.sampleFlowField(x, y);
        nvx += cfx * flowScale * 0.48 * sm;
        nvy += cfy * flowScale * 0.48 * sm;

        for (let w = 0; w < wellCount; w++) {
          const well = wells[w];
          const wdx = well.x - x;
          const wdy = well.y - y;
          const wd2 = wdx * wdx + wdy * wdy;
          if (wd2 < WELL_RADIUS_SQ && wd2 > 4) {
            const wd = Math.sqrt(wd2);
            const falloff = (WELL_RADIUS - wd) / WELL_RADIUS;
            const rx = wdx / wd;
            const ry = wdy / wd;
            const gravity = (0.32 * well.life * falloff * dtScale) / (0.35 + wd / 110);
            const sling = 0.24 * well.life * falloff * dtScale * well.spin;
            // Pull inward + tangential orbital slingshot
            nvx += rx * gravity - ry * sling;
            nvy += ry * gravity + rx * sling;
          }
        }
      }

      // Soft separation for reactive music, murmuration, vortex, and wells
      if (reactiveMusic || mode === 'murmuration' || mode === 'vortex' || mode === 'wells') {
        let cx = (x * invSpatialCell) | 0;
        let cy = (y * invSpatialCell) | 0;
        if (cx < 0) cx = 0;
        else if (cx >= spatialCols) cx = spatialCols - 1;
        if (cy < 0) cy = 0;
        else if (cy >= spatialRows) cy = spatialRows - 1;

        const minNx = cx > 0 ? cx - 1 : 0;
        const maxNx = cx < spatialCols - 1 ? cx + 1 : spatialCols - 1;
        const minNy = cy > 0 ? cy - 1 : 0;
        const maxNy = cy < spatialRows - 1 ? cy + 1 : spatialRows - 1;

        let checks = 0;
        for (let ny = minNy; ny <= maxNy && checks < MAX_SEPARATION_CHECKS; ny++) {
          const rowOff = ny * spatialCols;
          for (let nx = minNx; nx <= maxNx && checks < MAX_SEPARATION_CHECKS; nx++) {
            let j = cellHead[rowOff + nx];
            while (j !== -1 && checks < MAX_SEPARATION_CHECKS) {
              if (j !== i) {
                const sdx = x - px[j];
                const sdy = y - py[j];
                const sdist2 = sdx * sdx + sdy * sdy;
                if (sdist2 > 0.01 && sdist2 < SEPARATION_RADIUS_SQ) {
                  const sdist = Math.sqrt(sdist2);
                  const push = ((SEPARATION_RADIUS - sdist) / SEPARATION_RADIUS) * sepScale;
                  nvx += (sdx / sdist) * push;
                  nvy += (sdy / sdist) * push;
                  checks++;
                }
              }
              j = particleNext[j];
            }
          }
        }
      }

      // Unified pointer interaction (grid ripples outward on move; other modes attract/repel)
      if (ptrActive) {
        const dx = ptrX - x;
        const dy = ptrY - y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < POINTER_RADIUS_SQ) {
          const d = Math.sqrt(dist2) || 1;
          const falloff = (POINTER_RADIUS - d) / POINTER_RADIUS;
          if (!reactiveMusic && mode === 'grid') {
            const rippleSign = this.pointer.repelling ? -1.8 : -0.75;
            nvx += (dx / d) * falloff * rippleSign * POINTER_REPEL * dtScale;
            nvy += (dy / d) * falloff * rippleSign * POINTER_REPEL * dtScale;
          } else {
            nvx += (dx / d) * falloff * ptrSign * ptrStrength;
            nvy += (dy / d) * falloff * ptrSign * ptrStrength;
          }
        }
      }

      // Smooth anticipation steering just outside the visualizer exclusion zone
      if (reactiveMusic) {
        const cdx = x - centerX;
        const cdy = y - centerY;
        const cdist2 = cdx * cdx + cdy * cdy;
        if (cdist2 < steerRadiusSq) {
          const cd = Math.sqrt(cdist2) || 1;
          const falloff = (steerRadius - cd) / steerRadius;
          const rx = cdx / cd;
          const ry = cdy / cd;
          nvx += (rx * 0.28 - ry * 0.16) * falloff * dtScale;
          nvy += (ry * 0.28 + rx * 0.16) * falloff * dtScale;
        }
      }

      // Radial shockwaves
      for (let s = 0; s < shockwaveCount; s++) {
        const sw = shockwaves[s];
        const sdx = x - sw.x;
        const sdy = y - sw.y;
        const sdist2 = sdx * sdx + sdy * sdy;
        if (sdist2 < SHOCKWAVE_MAX_RADIUS * SHOCKWAVE_MAX_RADIUS) {
          const sd = Math.sqrt(sdist2) || 1;
          const falloff = (SHOCKWAVE_MAX_RADIUS - sd) / SHOCKWAVE_MAX_RADIUS;
          const impulse = falloff * SHOCKWAVE_POWER * sw.life * dtScale;
          nvx += (sdx / sd) * impulse;
          nvy += (sdy / sd) * impulse;
        }
      }

      // Time-normalized damping & speed clamp
      nvx *= damping;
      nvy *= damping;

      const maxSpd = maxBaseSpeed * sm;
      const spd2 = nvx * nvx + nvy * nvy;
      if (spd2 > maxSpd * maxSpd) {
        const invSpd = maxSpd / Math.sqrt(spd2);
        nvx *= invSpd;
        nvy *= invSpd;
      }

      if (spd2 > peakSpeedSq) {
        peakSpeedSq = spd2;
        peakX = x;
        peakY = y;
      }

      let nx = x + nvx * dtScale;
      let ny = y + nvy * dtScale;

      if (!reactiveMusic && mode === 'grid') {
        if (nx < 0) { nx = 0; nvx *= -0.4; }
        else if (nx >= W) { nx = W - 0.01; nvx *= -0.4; }
        if (ny < 0) { ny = 0; nvy *= -0.4; }
        else if (ny >= H) { ny = H - 0.01; nvy *= -0.4; }
      } else {
        if (nx < 0) nx += W;
        else if (nx >= W) nx -= W;
        if (ny < 0) ny += H;
        else if (ny >= H) ny -= H;
      }

      // Hard radial exclusion zone (System / Mic / File): clamp to boundary & redirect tangentially
      if (reactiveMusic) {
        const hdx = nx - centerX;
        const hdy = ny - centerY;
        const hd2 = hdx * hdx + hdy * hdy;
        if (hd2 < keepOutRadiusSq) {
          const hd = Math.sqrt(hd2);
          let rx: number;
          let ry: number;
          if (hd > 0.001) {
            rx = hdx / hd;
            ry = hdy / hd;
          } else {
            rx = Math.cos(phase[i]);
            ry = Math.sin(phase[i]);
          }
          nx = centerX + rx * keepOutRadius;
          ny = centerY + ry * keepOutRadius;

          // Strip inward radial velocity and redirect into smooth tangential orbital glide
          const vDotR = nvx * rx + nvy * ry;
          if (vDotR < 0) {
            nvx -= vDotR * rx;
            nvy -= vDotR * ry;
          }
          const speed = Math.hypot(nvx, nvy);
          const glideSpd = Math.max(speed, 1.4);
          const tx = -ry;
          const ty = rx;
          const vDotT = nvx * tx + nvy * ty;
          const dir = vDotT < 0 ? -1 : 1;
          nvx = tx * dir * glideSpd;
          nvy = ty * dir * glideSpd;
        }
      }

      px[i] = nx;
      py[i] = ny;
      vx[i] = nvx;
      vy[i] = nvy;
    }

    // Rate-limited generative ambient cluster note in Synth mode
    if (
      this.config.audioMode === 'synth' &&
      now - this.lastClusterCheckTime > 480 &&
      peakSpeedSq > 6.5
    ) {
      this.lastClusterCheckTime = now;
      const energy = Math.min(1, (Math.sqrt(peakSpeedSq) - 2.5) / 2.5);
      this.callbacks.onClusterEnergy?.(peakX / W, peakY / H, energy);
    }
  }

  private render(dtScale: number): void {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const bass = this.audioSnapshot.bass;
    const mids = this.audioSnapshot.mids;
    const highs = this.audioSnapshot.highs;
    const beat = this.audioSnapshot.beat;
    const mode = this.config.mode;
    const reactiveMusic = this.isReactiveMusicMode();
    const keepOutRadius = reactiveMusic ? this.getVisualizerKeepOutRadius(bass) : 0;

    // 1. Frame-rate-normalized motion trail fade mapped from trailLength (0.1..0.95)
    const baseFade = 0.05 + (1 - this.config.trailLength) * 0.48;
    const fadeAlpha = 1 - Math.pow(1 - baseFade, dtScale);
    ctx.fillStyle = `rgba(10, 10, 18, ${fadeAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);

    // 2. Collect & batch constellation links using spatial hash (scaled by mids + highs in music mode)
    const showLinks = reactiveMusic || mode !== 'boids';
    if (showLinks) {
      this.linkBucketSizes.fill(0);
      this.linkCounts.fill(0, 0, this.count);

      const dynamicLinkDist = reactiveMusic
        ? LINK_DISTANCE + Math.min(20, (mids + highs) * 18)
        : LINK_DISTANCE;

      const cols = this.spatialCols;
      const rows = this.spatialRows;
      const cellHead = this.cellHead;
      const particleNext = this.particleNext;
      const px = this.px;
      const py = this.py;
      const linkCounts = this.linkCounts;

      for (let cy = 0; cy < rows; cy++) {
        const rowOff = cy * cols;
        for (let cx = 0; cx < cols; cx++) {
          let i = cellHead[rowOff + cx];
          while (i !== -1) {
            if (linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
              const ax = px[i];
              const ay = py[i];

              this.collectLinksFromList(
                i,
                ax,
                ay,
                particleNext[i],
                reactiveMusic,
                keepOutRadius,
                dynamicLinkDist
              );

              if (cx + 1 < cols && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                this.collectLinksFromList(
                  i,
                  ax,
                  ay,
                  cellHead[rowOff + cx + 1],
                  reactiveMusic,
                  keepOutRadius,
                  dynamicLinkDist
                );
              }
              if (cy + 1 < rows) {
                const nextRow = (cy + 1) * cols;
                if (cx > 0 && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                  this.collectLinksFromList(
                    i,
                    ax,
                    ay,
                    cellHead[nextRow + cx - 1],
                    reactiveMusic,
                    keepOutRadius,
                    dynamicLinkDist
                  );
                }
                if (linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                  this.collectLinksFromList(
                    i,
                    ax,
                    ay,
                    cellHead[nextRow + cx],
                    reactiveMusic,
                    keepOutRadius,
                    dynamicLinkDist
                  );
                }
                if (cx + 1 < cols && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                  this.collectLinksFromList(
                    i,
                    ax,
                    ay,
                    cellHead[nextRow + cx + 1],
                    reactiveMusic,
                    keepOutRadius,
                    dynamicLinkDist
                  );
                }
              }
            }
            i = particleNext[i];
          }
        }
      }

      const reactiveBrightness = reactiveMusic ? 1 + (mids + highs) * 0.85 : 1;
      ctx.lineWidth = 0.65 + bass * 0.8 + (mids + highs) * 0.45;
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = Math.min(1, 0.72 * reactiveBrightness);
      for (let b = 0; b < LINK_BUCKETS; b++) {
        const len = this.linkBucketSizes[b];
        if (len === 0) continue;
        const buf = this.linkBuckets[b];
        ctx.strokeStyle = this.linkStyles[b];
        ctx.beginPath();
        for (let k = 0; k < len; k += 4) {
          ctx.moveTo(buf[k], buf[k + 1]);
          ctx.lineTo(buf[k + 2], buf[k + 3]);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = prevAlpha;
    }

    // 3. Bucket particles by hue and batch draw (at most 32 fill calls total)
    this.hueBucketSizes.fill(0);
    const timeHueOffset = this.t * 40 + highs * 95 + mids * 35;
    const hueScale = HUE_BUCKETS / 360;
    const px = this.px;
    const py = this.py;
    const vx = this.vx;
    const vy = this.vy;
    const bandRole = this.bandRole;

    for (let i = 0; i < this.count; i++) {
      const roleHueShift = reactiveMusic ? bandRole[i] * 36 : 0;
      const hue = (px[i] * 0.12 + py[i] * 0.12 + timeHueOffset + roleHueShift) % 360;
      const bucket = ((hue < 0 ? hue + 360 : hue) * hueScale) | 0;
      const safeBucket = bucket >= HUE_BUCKETS ? HUE_BUCKETS - 1 : bucket;
      const idx = this.hueBucketSizes[safeBucket]++;
      this.hueBuckets[safeBucket][idx] = i;
    }

    const radius = this.radius;

    if (!reactiveMusic && mode === 'boids') {
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.5 + bass * 1.1;
      for (let b = 0; b < HUE_BUCKETS; b++) {
        const size = this.hueBucketSizes[b];
        if (size === 0) continue;
        const indices = this.hueBuckets[b];
        ctx.strokeStyle = this.hueStyles[b];
        ctx.beginPath();
        for (let k = 0; k < size; k++) {
          const idx = indices[k];
          const x = px[idx];
          const y = py[idx];
          ctx.moveTo(x, y);
          ctx.lineTo(x - vx[idx] * 3.4, y - vy[idx] * 3.4);
        }
        ctx.stroke();
      }
    }

    for (let b = 0; b < HUE_BUCKETS; b++) {
      const size = this.hueBucketSizes[b];
      if (size === 0) continue;
      const indices = this.hueBuckets[b];
      ctx.fillStyle = this.hueStyles[b];
      ctx.beginPath();
      for (let k = 0; k < size; k++) {
        const idx = indices[k];
        const x = px[idx];
        const y = py[idx];
        let boost = bass * 1.6;
        if (reactiveMusic) {
          const role = bandRole[idx];
          if (role === 0) boost = bass * 2.2 + beat * 1.8;
          else if (role === 1) boost = mids * 1.9;
          else boost = highs * 2.1;
        }
        const r = radius[idx] + boost;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TWO_PI);
      }
      ctx.fill();
    }

    // 4. Consistent circular beat-drop waves radiating from outerSpectrumRadius
    if (this.beatWaves.length > 0) {
      const [sr, sg, sb] = this.shockwaveRgb;
      const cx = W * 0.5;
      const cy = H * 0.5;
      for (let b = 0; b < this.beatWaves.length; b++) {
        const bw = this.beatWaves[b];
        const fade = Math.pow(bw.life, 0.85);

        // Soft outer glow band (scales modestly with beat strength)
        ctx.beginPath();
        ctx.arc(cx, cy, bw.radius, 0, TWO_PI);
        ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(fade * (0.09 + bw.strength * 0.08)).toFixed(3)})`;
        ctx.lineWidth = 4.5 + bw.strength * 3.5;
        ctx.stroke();

        // Crisp readable core ring
        ctx.beginPath();
        ctx.arc(cx, cy, bw.radius, 0, TWO_PI);
        ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(fade * (0.3 + bw.strength * 0.26)).toFixed(3)})`;
        ctx.lineWidth = 1.4 + bw.strength * 1.3;
        ctx.stroke();
      }
    }

    // 4. Glowing gravity wells (Wells mode)
    if (this.wells.length > 0) {
      const [sr, sg, sb] = this.shockwaveRgb;
      for (let w = 0; w < this.wells.length; w++) {
        const well = this.wells[w];
        const glowRadius = 38 + (1 - well.life) * 14;
        const grad = ctx.createRadialGradient(
          well.x,
          well.y,
          0,
          well.x,
          well.y,
          glowRadius
        );
        grad.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, ${(well.life * 0.75).toFixed(3)})`);
        grad.addColorStop(0.4, `rgba(${sr}, ${sg}, ${sb}, ${(well.life * 0.22).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, 0)`);

        ctx.beginPath();
        ctx.arc(well.x, well.y, glowRadius, 0, TWO_PI);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(well.x, well.y, 16 + Math.sin(this.t * 14 + w) * 3, 0, TWO_PI);
        ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(well.life * 0.55).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }

    // 5. Center radial spectrum ring rendered ON TOP of links & particles (Mic / File only)
    if (this.audioSnapshot.active) {
      this.renderRadialSpectrum(ctx, W * 0.5, H * 0.5, bass, highs, this.audioSnapshot.bins);
    }

    // 6. Subtle visual halo when actively holding to repel
    if (this.pointer.active && this.pointer.repelling) {
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 26, 0, TWO_PI);
      ctx.strokeStyle = 'rgba(255, 160, 140, 0.35)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    // 7. Decaying radial shockwaves
    const [sr, sg, sb] = this.shockwaveRgb;
    for (let s = 0; s < this.shockwaves.length; s++) {
      const sw = this.shockwaves[s];
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, TWO_PI);
      ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(sw.life * 0.65).toFixed(3)})`;
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }

  private renderRadialSpectrum(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    bass: number,
    highs: number,
    bins: Uint8Array
  ): void {
    const baseRadius = this.getVisualizerBaseRadius(bass);
    const maxBarLen = this.getVisualizerMaxBarLen();
    const keepOutRadius = this.getVisualizerKeepOutRadius(bass);
    const [lr, lg, lb] = PALETTE_SPECS[this.config.palette].linkRgb;

    // Solid #0a0a12 filled interior inside the inner ring, fading cleanly to transparent past the bars
    const innerSolidStop = Math.min(0.7, Math.max(0.2, (baseRadius - 2) / keepOutRadius));
    const halo = ctx.createRadialGradient(
      centerX,
      centerY,
      0,
      centerX,
      centerY,
      keepOutRadius
    );
    halo.addColorStop(0, BG_COLOR);
    halo.addColorStop(innerSolidStop, BG_COLOR);
    halo.addColorStop(0.84, 'rgba(10, 10, 18, 0.55)');
    halo.addColorStop(1, 'rgba(10, 10, 18, 0)');
    ctx.beginPath();
    ctx.arc(centerX, centerY, keepOutRadius, 0, TWO_PI);
    ctx.fillStyle = halo;
    ctx.fill();

    // Soft inner breathing ring
    ctx.beginPath();
    ctx.arc(centerX, centerY, baseRadius - 6, 0, TWO_PI);
    ctx.strokeStyle = `rgba(${lr}, ${lg}, ${lb}, ${(0.14 + bass * 0.28).toFixed(3)})`;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Symmetrically mirrored radial spectrum bars (left + right halves, zero seam at 12 o'clock)
    const halfBars = 48;
    const maxBin = Math.min(bins.length - 1, Math.floor(bins.length * 0.32));
    ctx.beginPath();
    for (let i = 0; i < halfBars; i++) {
      const frac = (i + 0.5) / halfBars;
      const binIdx = Math.min(maxBin, Math.floor(frac * maxBin));
      const val = bins[binIdx] / 255;
      const barH = 3 + val * maxBarLen;

      // Right half: 12 o'clock clockwise to 6 o'clock
      const angleRight = -Math.PI * 0.5 + frac * Math.PI;
      const cosR = Math.cos(angleRight);
      const sinR = Math.sin(angleRight);
      ctx.moveTo(centerX + cosR * baseRadius, centerY + sinR * baseRadius);
      ctx.lineTo(centerX + cosR * (baseRadius + barH), centerY + sinR * (baseRadius + barH));

      // Left half: 12 o'clock counter-clockwise to 6 o'clock (exact mirror)
      const angleLeft = -Math.PI * 0.5 - frac * Math.PI;
      const cosL = Math.cos(angleLeft);
      const sinL = Math.sin(angleLeft);
      ctx.moveTo(centerX + cosL * baseRadius, centerY + sinL * baseRadius);
      ctx.lineTo(centerX + cosL * (baseRadius + barH), centerY + sinL * (baseRadius + barH));
    }
    ctx.strokeStyle = `rgba(${lr}, ${lg}, ${lb}, ${(0.42 + highs * 0.38).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private collectLinksFromList(
    i: number,
    ax: number,
    ay: number,
    startNode: number,
    reactiveCenter: boolean,
    keepOutRadius: number,
    linkDist: number
  ): void {
    const px = this.px;
    const py = this.py;
    const particleNext = this.particleNext;
    const linkCounts = this.linkCounts;
    const centerX = this.width * 0.5;
    const centerY = this.height * 0.5;
    const linkDistSq = linkDist * linkDist;
    const keepOutCheckSq = reactiveCenter
      ? (keepOutRadius - 4) * (keepOutRadius - 4)
      : 0;

    let j = startNode;
    while (j !== -1 && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
      if (linkCounts[j] < MAX_LINKS_PER_PARTICLE) {
        const bx = px[j];
        const by = py[j];
        const dx = ax - bx;
        const dy = ay - by;
        const distSq = dx * dx + dy * dy;
        if (distSq < linkDistSq && distSq > 1) {
          if (reactiveCenter) {
            const mx = (ax + bx) * 0.5 - centerX;
            const my = (ay + by) * 0.5 - centerY;
            if (mx * mx + my * my < keepOutCheckSq) {
              j = particleNext[j];
              continue;
            }
          }
          const t = 1 - Math.sqrt(distSq) / linkDist;
          const bucket = Math.min(LINK_BUCKETS - 1, (t * LINK_BUCKETS) | 0);
          const pos = this.linkBucketSizes[bucket];
          if (pos + 4 <= MAX_LINKS_PER_BUCKET * 4) {
            const buf = this.linkBuckets[bucket];
            buf[pos] = ax;
            buf[pos + 1] = ay;
            buf[pos + 2] = bx;
            buf[pos + 3] = by;
            this.linkBucketSizes[bucket] = pos + 4;
            linkCounts[i]++;
            linkCounts[j]++;
          }
        }
      }
      j = particleNext[j];
    }
  }

  private loop = (now: number): void => {
    // Re-sync HiDPI backing store immediately if browser zoom changes devicePixelRatio
    const curDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (curDpr !== this.lastDpr) {
      this.handleResize();
    }

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    if (!this.paused) {
      if (rawDt > 0.001 && rawDt < 1) {
        const instFps = 1 / rawDt;
        this.smoothedFps += (instFps - this.smoothedFps) * 0.12;
      }
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      if (this.callbacks.sampleAudio) {
        this.audioSnapshot = this.callbacks.sampleAudio();
      }
      this.updatePhysics(dt, now);
      this.render(dt * 60);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
