import type { AudioAnalysisSnapshot } from '../audio/AudioEngine';
import {
  DEFAULT_PATCH,
  PALETTE_SPECS,
  type AudioSourceMode,
  type PaletteName,
} from '../types/patch';

export interface SimulationConfig {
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
const LINK_DISTANCE_SQ = LINK_DISTANCE * LINK_DISTANCE;
const MAX_LINKS_PER_PARTICLE = 4;
const SEPARATION_RADIUS = 16;
const SEPARATION_RADIUS_SQ = SEPARATION_RADIUS * SEPARATION_RADIUS;
const SEPARATION_STRENGTH = 0.045;
const MAX_SEPARATION_CHECKS = 8;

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

  // Live config (updated without resetting particles)
  private config: SimulationConfig = {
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
    highs: 0,
    bins: new Uint8Array(128),
  };

  private shockwaves: Shockwave[] = [];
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
    this.clearCanvasSolid();
    this.bindEvents();
  }

  public updateConfig(partial: Partial<SimulationConfig>): void {
    const paletteChanged = partial.palette !== undefined && partial.palette !== this.config.palette;
    this.config = { ...this.config, ...partial };
    if (paletteChanged) {
      this.rebuildPaletteStyles(this.config.palette);
    }
  }

  private rebuildPaletteStyles(paletteName: PaletteName): void {
    const spec = PALETTE_SPECS[paletteName];
    this.hueStyles = [];
    for (let b = 0; b < HUE_BUCKETS; b++) {
      const frac = b / (HUE_BUCKETS - 1);
      // Mirror gradient smoothly across the bucket range so wrapping has no hard seam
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
      if (Math.random() < 0.45) {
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
  }

  private clearCanvasSolid(): void {
    this.ctx.fillStyle = BG_COLOR;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private handleResize = (): void => {
    const newWidth = Math.max(1, window.innerWidth);
    const newHeight = Math.max(1, window.innerHeight);
    const newDpr = Math.min(window.devicePixelRatio || 1, 2);

    const prevWidth = this.width || newWidth;
    const prevHeight = this.height || newHeight;

    this.width = newWidth;
    this.height = newHeight;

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

    if (this.count > 0) {
      const sx = newWidth / prevWidth;
      const sy = newHeight / prevHeight;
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
      this.shockwaves.push({
        x: e.clientX,
        y: e.clientY,
        life: 1,
        radius: 0,
      });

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
    window.addEventListener('keydown', this.handleKeyDown);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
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

  private updatePhysics(dt: number, now: number): void {
    const dtScale = dt * 60;
    const bass = this.audioSnapshot.bass;
    const turb = this.config.turbulence;

    this.t += (FLOW_TIME_SPEED * (0.65 + turb * 0.35) + bass * 0.011) * dtScale;

    // Transition pointer hold (> 200ms) into continuous repel field
    if (this.pointer.down && !this.pointer.repelling) {
      if (now - this.pointer.downTime >= HOLD_REPEL_MS) {
        this.pointer.repelling = true;
      }
    }

    // Periodic gentle synth trigger while holding repel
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

    this.computeFlowField();
    this.buildSpatialHash();

    const count = this.count;
    const px = this.px;
    const py = this.py;
    const vx = this.vx;
    const vy = this.vy;
    const speedMult = this.speedMult;
    const phase = this.phase;

    const flowCols = this.flowCols;
    const flowX = this.flowX;
    const flowY = this.flowY;
    const invFlowCell = 1 / FLOW_CELL_SIZE;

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

    const damping = Math.pow(0.965, dtScale);
    const maxBaseSpeed = 3.2 * (0.75 + turb * 0.25) + bass * 3.8;
    const flowScale = (FLOW_STRENGTH * turb + bass * 0.065) * dtScale;
    const flutterScale = 0.025 * turb * dtScale;
    const sepScale = SEPARATION_STRENGTH * dtScale;
    const flutterTime = this.t * 15;
    const W = this.width;
    const H = this.height;

    const reactiveCenter =
      this.config.audioMode === 'mic' || this.config.audioMode === 'file';
    const centerX = W * 0.5;
    const centerY = H * 0.5;
    const orbitRadius = reactiveCenter ? this.getVisualizerBaseRadius(bass) * 1.15 : 0;
    const orbitRadiusSq = orbitRadius * orbitRadius;
    const orbitPushStrength = 0.24 * dtScale;
    const orbitSwirlStrength = 0.13 * dtScale;

    let peakSpeedSq = 0;
    let peakX = 0;
    let peakY = 0;

    for (let i = 0; i < count; i++) {
      const x = px[i];
      const y = py[i];
      let nvx = vx[i];
      let nvy = vy[i];
      const sm = speedMult[i];

      // 1. Bilinear sample from coarse 2D curl flow field
      const gxF = x * invFlowCell + 1;
      const gyF = y * invFlowCell + 1;
      const gx0 = gxF | 0;
      const gy0 = gyF | 0;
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

      const cfx =
        flowX[idx00] * w00 +
        flowX[idx10] * w10 +
        flowX[idx01] * w01 +
        flowX[idx11] * w11;
      const cfy =
        flowY[idx00] * w00 +
        flowY[idx10] * w10 +
        flowY[idx01] * w01 +
        flowY[idx11] * w11;

      nvx += cfx * flowScale * sm;
      nvy += cfy * flowScale * sm;

      // 2. Organic flutter
      const ph = flutterTime + phase[i];
      nvx += Math.cos(ph) * flutterScale;
      nvy += Math.sin(ph) * flutterScale;

      // 3. Spatial-hash separation against genuinely nearby particles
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

      // 4. Unified pointer attraction / hold-to-repel field
      if (ptrActive) {
        const dx = ptrX - x;
        const dy = ptrY - y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < POINTER_RADIUS_SQ) {
          const d = Math.sqrt(dist2) || 1;
          const falloff = (POINTER_RADIUS - d) / POINTER_RADIUS;
          nvx += (dx / d) * falloff * ptrSign * ptrStrength;
          nvy += (dy / d) * falloff * ptrSign * ptrStrength;
        }
      }

      // 5. Gentle orbital repulsion around center visualizer (Mic / File modes only)
      if (reactiveCenter) {
        const cdx = x - centerX;
        const cdy = y - centerY;
        const cdist2 = cdx * cdx + cdy * cdy;
        if (cdist2 < orbitRadiusSq) {
          const cd = Math.sqrt(cdist2) || 1;
          const falloff = (orbitRadius - cd) / orbitRadius;
          const rx = cdx / cd;
          const ry = cdy / cd;
          // Radial push outward + gentle counter-clockwise tangential swirl
          const radialPush = (0.35 + falloff * 0.65) * falloff * orbitPushStrength;
          const swirlPush = falloff * orbitSwirlStrength;
          nvx += rx * radialPush - ry * swirlPush;
          nvy += ry * radialPush + rx * swirlPush;
        }
      }

      // 6. Radial shockwaves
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

      // 6. Time-normalized damping & speed clamp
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

      if (nx < 0) nx += W;
      else if (nx >= W) nx -= W;
      if (ny < 0) ny += H;
      else if (ny >= H) ny -= H;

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
    const highs = this.audioSnapshot.highs;

    // 1. Frame-rate-normalized motion trail fade mapped from trailLength (0.1..0.95)
    const baseFade = 0.05 + (1 - this.config.trailLength) * 0.48;
    const fadeAlpha = 1 - Math.pow(1 - baseFade, dtScale);
    ctx.fillStyle = `rgba(10, 10, 18, ${fadeAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);

    // 2. Collect & batch constellation links using spatial hash (forward neighbors only)
    this.linkBucketSizes.fill(0);
    this.linkCounts.fill(0, 0, this.count);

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

            this.collectLinksFromList(i, ax, ay, particleNext[i]);

            if (cx + 1 < cols && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
              this.collectLinksFromList(i, ax, ay, cellHead[rowOff + cx + 1]);
            }
            if (cy + 1 < rows) {
              const nextRow = (cy + 1) * cols;
              if (cx > 0 && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                this.collectLinksFromList(i, ax, ay, cellHead[nextRow + cx - 1]);
              }
              if (linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                this.collectLinksFromList(i, ax, ay, cellHead[nextRow + cx]);
              }
              if (cx + 1 < cols && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
                this.collectLinksFromList(i, ax, ay, cellHead[nextRow + cx + 1]);
              }
            }
          }
          i = particleNext[i];
        }
      }
    }

    ctx.lineWidth = 0.65 + bass * 0.9;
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

    // 4. Bucket particles by hue and batch draw (at most 32 fill calls total)
    this.hueBucketSizes.fill(0);
    const timeHueOffset = this.t * 40 + highs * 95;
    const hueScale = HUE_BUCKETS / 360;

    for (let i = 0; i < this.count; i++) {
      const hue = (px[i] * 0.12 + py[i] * 0.12 + timeHueOffset) % 360;
      const bucket = ((hue < 0 ? hue + 360 : hue) * hueScale) | 0;
      const safeBucket = bucket >= HUE_BUCKETS ? HUE_BUCKETS - 1 : bucket;
      const idx = this.hueBucketSizes[safeBucket]++;
      this.hueBuckets[safeBucket][idx] = i;
    }

    const radius = this.radius;
    const audioSizeBoost = bass * 2.1;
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
        const r = radius[idx] + audioSizeBoost;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TWO_PI);
      }
      ctx.fill();
    }

    // 5. Center radial spectrum ring rendered ON TOP of links and particles (Mic / File only)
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

    // 6. Decaying radial shockwaves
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

  private getVisualizerBaseRadius(bass: number): number {
    const minDim = Math.min(this.width, this.height);
    return Math.max(54, Math.min(115, minDim * 0.14)) + bass * 26;
  }

  private renderRadialSpectrum(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    bass: number,
    highs: number,
    bins: Uint8Array
  ): void {
    const minDim = Math.min(this.width, this.height);
    const baseRadius = this.getVisualizerBaseRadius(bass);
    const maxBarLen = Math.max(48, Math.min(125, minDim * 0.16));
    const numBars = Math.min(bins.length, 96);
    const [lr, lg, lb] = PALETTE_SPECS[this.config.palette].linkRgb;

    // Soft dark radial halo behind the ring so spectrum bars stay crisp over trails
    const haloRadius = baseRadius + maxBarLen * 0.55;
    const halo = ctx.createRadialGradient(
      centerX,
      centerY,
      0,
      centerX,
      centerY,
      haloRadius
    );
    halo.addColorStop(0, 'rgba(10, 10, 18, 0.72)');
    halo.addColorStop(0.62, 'rgba(10, 10, 18, 0.42)');
    halo.addColorStop(1, 'rgba(10, 10, 18, 0)');
    ctx.beginPath();
    ctx.arc(centerX, centerY, haloRadius, 0, TWO_PI);
    ctx.fillStyle = halo;
    ctx.fill();

    // Soft inner breathing ring
    ctx.beginPath();
    ctx.arc(centerX, centerY, baseRadius - 8, 0, TWO_PI);
    ctx.strokeStyle = `rgba(${lr}, ${lg}, ${lb}, ${(0.12 + bass * 0.25).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Batched radial spectrum bars
    ctx.beginPath();
    for (let i = 0; i < numBars; i++) {
      const angle = (i / numBars) * TWO_PI - Math.PI * 0.5;
      const val = bins[i] / 255;
      const barH = 3 + val * maxBarLen;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      ctx.moveTo(centerX + cosA * baseRadius, centerY + sinA * baseRadius);
      ctx.lineTo(centerX + cosA * (baseRadius + barH), centerY + sinA * (baseRadius + barH));
    }
    ctx.strokeStyle = `rgba(${lr}, ${lg}, ${lb}, ${(0.38 + highs * 0.38).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private collectLinksFromList(i: number, ax: number, ay: number, startNode: number): void {
    const px = this.px;
    const py = this.py;
    const particleNext = this.particleNext;
    const linkCounts = this.linkCounts;

    let j = startNode;
    while (j !== -1 && linkCounts[i] < MAX_LINKS_PER_PARTICLE) {
      if (linkCounts[j] < MAX_LINKS_PER_PARTICLE) {
        const dx = ax - px[j];
        const dy = ay - py[j];
        const distSq = dx * dx + dy * dy;
        if (distSq < LINK_DISTANCE_SQ && distSq > 1) {
          const t = 1 - Math.sqrt(distSq) / LINK_DISTANCE;
          const bucket = Math.min(LINK_BUCKETS - 1, (t * LINK_BUCKETS) | 0);
          const pos = this.linkBucketSizes[bucket];
          if (pos + 4 <= MAX_LINKS_PER_BUCKET * 4) {
            const buf = this.linkBuckets[bucket];
            buf[pos] = ax;
            buf[pos + 1] = ay;
            buf[pos + 2] = px[j];
            buf[pos + 3] = py[j];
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
