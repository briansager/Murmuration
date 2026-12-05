import {
  BEHAVIOR_MODES,
  DEFAULT_PATCH,
  PALETTES,
  SCALES,
  TIMBRES,
  type BehaviorMode,
  type PaletteName,
  type PatchState,
  type ScaleName,
  type TimbreName,
} from '../types/patch';

const HASH_PREFIX = '#patch=';

interface CompactPatch {
  m?: BehaviorMode;
  s: ScaleName;
  t: TimbreName;
  p: PaletteName;
  tb: number;
  tr: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function toUrlSafeBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromUrlSafeBase64(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodePatchToHash(patch: PatchState): string {
  const compact: CompactPatch = {
    m: patch.mode,
    s: patch.scale,
    t: patch.timbre,
    p: patch.palette,
    tb: Math.round(clamp(patch.turbulence, 0.2, 2.0) * 100) / 100,
    tr: Math.round(clamp(patch.trailLength, 0.1, 0.95) * 100) / 100,
  };
  return HASH_PREFIX + toUrlSafeBase64(JSON.stringify(compact));
}

export function decodePatchFromHash(hash: string): PatchState {
  if (!hash || !hash.startsWith(HASH_PREFIX)) {
    return { ...DEFAULT_PATCH };
  }

  try {
    const payload = hash.slice(HASH_PREFIX.length).trim();
    if (!payload || payload.length > 512) {
      return { ...DEFAULT_PATCH };
    }
    const raw = JSON.parse(fromUrlSafeBase64(payload)) as Partial<CompactPatch>;

    const mode =
      typeof raw.m === 'string' && (BEHAVIOR_MODES as readonly string[]).includes(raw.m)
        ? (raw.m as BehaviorMode)
        : DEFAULT_PATCH.mode;

    const scale =
      typeof raw.s === 'string' && (SCALES as readonly string[]).includes(raw.s)
        ? (raw.s as ScaleName)
        : DEFAULT_PATCH.scale;

    const timbre =
      typeof raw.t === 'string' && (TIMBRES as readonly string[]).includes(raw.t)
        ? (raw.t as TimbreName)
        : DEFAULT_PATCH.timbre;

    const palette =
      typeof raw.p === 'string' && (PALETTES as readonly string[]).includes(raw.p)
        ? (raw.p as PaletteName)
        : DEFAULT_PATCH.palette;

    const turbulence =
      typeof raw.tb === 'number' && Number.isFinite(raw.tb)
        ? clamp(raw.tb, 0.2, 2.0)
        : DEFAULT_PATCH.turbulence;

    const trailLength =
      typeof raw.tr === 'number' && Number.isFinite(raw.tr)
        ? clamp(raw.tr, 0.1, 0.95)
        : DEFAULT_PATCH.trailLength;

    return { mode, scale, timbre, palette, turbulence, trailLength };
  } catch {
    return { ...DEFAULT_PATCH };
  }
}

export function buildShareUrl(patch: PatchState): string {
  const hash = encodePatchToHash(patch);
  const url = new URL(window.location.href);
  url.hash = hash;
  return url.toString();
}
