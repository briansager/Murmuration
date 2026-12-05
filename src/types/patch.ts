export type BehaviorMode = 'murmuration' | 'vortex' | 'boids' | 'grid' | 'wells';
export type ScaleName = 'Pentatonic' | 'Lydian' | 'Minor' | 'Hirajoshi';
export type TimbreName = 'Glass' | 'Warm' | 'Ethereal';
export type PaletteName = 'Nebula' | 'Bioluminescent' | 'Solar' | 'Monochrome';
export type AudioSourceMode = 'muted' | 'synth' | 'system' | 'mic' | 'file';

export interface PatchState {
  mode: BehaviorMode;
  scale: ScaleName;
  timbre: TimbreName;
  palette: PaletteName;
  turbulence: number;  // 0.2 .. 2.0
  trailLength: number; // 0.1 .. 0.95 (higher = longer trails)
}

export const BEHAVIOR_MODES: readonly BehaviorMode[] = [
  'murmuration',
  'vortex',
  'boids',
  'grid',
  'wells',
] as const;

export const BEHAVIOR_MODE_LABELS: Record<BehaviorMode, string> = {
  murmuration: 'Murmuration',
  vortex: 'Vortex',
  boids: 'Boids',
  grid: 'Grid',
  wells: 'Wells',
};

export const SCALES: readonly ScaleName[] = [
  'Pentatonic',
  'Lydian',
  'Minor',
  'Hirajoshi',
] as const;

export const TIMBRES: readonly TimbreName[] = [
  'Glass',
  'Warm',
  'Ethereal',
] as const;

export const PALETTES: readonly PaletteName[] = [
  'Nebula',
  'Bioluminescent',
  'Solar',
  'Monochrome',
] as const;

export interface PaletteSpec {
  name: PaletteName;
  swatch: string;
  linkRgb: [number, number, number];
  shockwaveRgb: [number, number, number];
  hueStart: number;
  hueSpan: number;
  saturation: number;
  lightness: number;
}

export const PALETTE_SPECS: Record<PaletteName, PaletteSpec> = {
  Nebula: {
    name: 'Nebula',
    swatch: 'linear-gradient(135deg, #6366f1 0%, #38bdf8 50%, #e879f9 100%)',
    linkRgb: [150, 205, 255],
    shockwaveRgb: [195, 225, 255],
    hueStart: 195,
    hueSpan: 155,
    saturation: 86,
    lightness: 65,
  },
  Bioluminescent: {
    name: 'Bioluminescent',
    swatch: 'linear-gradient(135deg, #06b6d4 0%, #2dd4bf 55%, #a3e635 100%)',
    linkRgb: [80, 235, 210],
    shockwaveRgb: [140, 255, 230],
    hueStart: 150,
    hueSpan: 70,
    saturation: 90,
    lightness: 62,
  },
  Solar: {
    name: 'Solar',
    swatch: 'linear-gradient(135deg, #f97316 0%, #facc15 55%, #fb7185 100%)',
    linkRgb: [255, 190, 125],
    shockwaveRgb: [255, 225, 175],
    hueStart: 350,
    hueSpan: 75,
    saturation: 92,
    lightness: 64,
  },
  Monochrome: {
    name: 'Monochrome',
    swatch: 'linear-gradient(135deg, #64748b 0%, #cbd5e1 55%, #f8fafc 100%)',
    linkRgb: [200, 215, 235],
    shockwaveRgb: [235, 242, 255],
    hueStart: 215,
    hueSpan: 20,
    saturation: 14,
    lightness: 76,
  },
};

export const DEFAULT_PATCH: PatchState = {
  mode: 'murmuration',
  scale: 'Pentatonic',
  timbre: 'Glass',
  palette: 'Nebula',
  turbulence: 1.0,
  trailLength: 0.65,
};

export interface CuratedPreset {
  id: string;
  name: string;
  patch: PatchState;
}

export const CURATED_PRESETS: readonly CuratedPreset[] = [
  {
    id: 'deep-space',
    name: 'Deep Space',
    patch: {
      mode: 'murmuration',
      scale: 'Pentatonic',
      timbre: 'Ethereal',
      palette: 'Nebula',
      turbulence: 0.55,
      trailLength: 0.85,
    },
  },
  {
    id: 'bioluminescent-swarm',
    name: 'Bioluminescent Swarm',
    patch: {
      mode: 'boids',
      scale: 'Lydian',
      timbre: 'Glass',
      palette: 'Bioluminescent',
      turbulence: 1.0,
      trailLength: 0.58,
    },
  },
  {
    id: 'gravity-harp',
    name: 'Gravity Harp',
    patch: {
      mode: 'wells',
      scale: 'Hirajoshi',
      timbre: 'Glass',
      palette: 'Nebula',
      turbulence: 0.5,
      trailLength: 0.82,
    },
  },
  {
    id: 'solar-vortex',
    name: 'Solar Vortex',
    patch: {
      mode: 'vortex',
      scale: 'Minor',
      timbre: 'Warm',
      palette: 'Solar',
      turbulence: 1.65,
      trailLength: 0.28,
    },
  },
  {
    id: 'cyber-grid',
    name: 'Cyber Grid',
    patch: {
      mode: 'grid',
      scale: 'Pentatonic',
      timbre: 'Warm',
      palette: 'Monochrome',
      turbulence: 1.05,
      trailLength: 0.25,
    },
  },
] as const;

export function matchesPatch(a: PatchState, b: PatchState): boolean {
  return (
    a.mode === b.mode &&
    a.scale === b.scale &&
    a.timbre === b.timbre &&
    a.palette === b.palette &&
    Math.abs(a.turbulence - b.turbulence) < 0.01 &&
    Math.abs(a.trailLength - b.trailLength) < 0.01
  );
}
