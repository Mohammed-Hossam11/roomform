/**
 * Ceiling fixtures (fans, lights), wall art and modular cabinet parts.
 * No imports on purpose: model.ts and geometry.ts both depend on this file.
 */
export const FAN_KINDS = ['fan-classic', 'fan-minimal', 'fan-five', 'fan-lowprofile', 'fan-led'] as const
export const LIGHT_KINDS = ['light-downlight', 'light-surface', 'light-spot', 'light-track', 'light-strip', 'light-pendant'] as const
export const ART_KINDS = ['art-pitch', 'art-jersey', 'art-dartboard', 'art-frame', 'art-canvas', 'art-clock', 'art-panel', 'art-sconce', 'art-shelf', 'art-tv', 'art-curtain', 'art-blind'] as const
export type FanKind = typeof FAN_KINDS[number]
export type LightKind = typeof LIGHT_KINDS[number]
export type ArtKind = typeof ART_KINDS[number]
export const CEILING_KINDS: readonly string[] = [...FAN_KINDS, ...LIGHT_KINDS]
/** Hangs from the ceiling: never an obstacle on the floor. */
export const isCeilingKind = (k: string) => CEILING_KINDS.includes(k)
export const isFanKind = (k: string): k is FanKind => (FAN_KINDS as readonly string[]).includes(k)
export const isLightKind = (k: string): k is LightKind => (LIGHT_KINDS as readonly string[]).includes(k)
export const isArtKind = (k: string): k is ArtKind => (ART_KINDS as readonly string[]).includes(k)
/** Anything flat on a wall (mirrors are handled separately). */
export const isFlatWallKind = isArtKind

/** One piece of a modular unit (wardrobe, shelving, desk system). */
export type PartRole = 'carcass' | 'door' | 'shelf' | 'rod' | 'clothes' | 'panel' | 'drawer' | 'trim' | 'clutter' | 'steamer' | 'glass-top'
export type PartInfo = {
  role: PartRole
  /** Hierarchy label shown in the parts panel, e.g. "Left Cabinet". */
  section?: string
  /** Door handle: arc (silver curved), none. */
  handle?: 'arc' | 'none'
  /** Which side of a door the handle sits on. */
  side?: 'l' | 'r'
  /** Colour of the wooden frame around a door. */
  frame?: string
  clutter?: 'books' | 'bottles' | 'boxes' | 'papers' | 'shoes'
}
export const PART_ORDER: Record<PartRole, number> = { carcass: 0, panel: 1, shelf: 2, rod: 3, clothes: 4, drawer: 5, clutter: 6, 'glass-top': 7, door: 8, trim: 9, steamer: 10 }

/** Settings of a fan or light. Every field is optional with a default. */
export type FixtureInfo = {
  on?: boolean            // light on/off
  temp?: number           // colour temperature, kelvin 2700–6500
  intensity?: number      // 0–100
  beam?: number           // beam angle, degrees
  tilt?: number           // spotlight aim, degrees from straight down
  pan?: number            // spotlight aim around the vertical axis
  finish?: string         // fixture / housing colour
  spin?: boolean          // fan turning
  speed?: number          // fan speed 1–100
  blades?: number
  bladeColor?: string
  bladeMaterial?: 'wood' | 'metal' | 'plastic'
  heads?: number          // track light heads
  lights?: boolean        // fan light kit on/off
}
export const fixtureDefaults = (kind: string): FixtureInfo => {
  const common: FixtureInfo = { on: true, temp: 3000, intensity: 70, finish: '#d8d4cc' }
  switch (kind) {
    case 'fan-classic': return { ...common, spin: false, speed: 40, blades: 4, bladeColor: '#2f2420', bladeMaterial: 'wood', finish: '#b08d3f', lights: true, intensity: 60 }
    case 'fan-minimal': return { ...common, spin: false, speed: 40, blades: 3, bladeColor: '#f2efe8', bladeMaterial: 'plastic', finish: '#f2efe8', lights: false }
    case 'fan-five': return { ...common, spin: false, speed: 40, blades: 5, bladeColor: '#8a6a48', bladeMaterial: 'wood', finish: '#2b2d31', lights: true }
    case 'fan-lowprofile': return { ...common, spin: false, speed: 40, blades: 4, bladeColor: '#2b2d31', bladeMaterial: 'metal', finish: '#2b2d31', lights: true }
    case 'fan-led': return { ...common, spin: false, speed: 40, blades: 4, bladeColor: '#d9d3c7', bladeMaterial: 'wood', finish: '#c9c5bc', lights: true, temp: 4000 }
    case 'light-downlight': return { ...common, beam: 70, finish: '#f2efe8' }
    case 'light-surface': return { ...common, beam: 55, tilt: 0, finish: '#f2efe8' }
    case 'light-spot': return { ...common, beam: 35, tilt: 25, pan: 0, finish: '#2b2d31' }
    case 'light-track': return { ...common, beam: 40, tilt: 30, pan: 0, heads: 3, finish: '#2b2d31' }
    case 'light-strip': return { ...common, intensity: 55, temp: 2700, finish: '#f2efe8' }
    case 'light-pendant': return { ...common, beam: 120, finish: '#b08d3f' }
    default: return common
  }
}
/** Kelvin (2700–6500) to an approximate sRGB hex. */
export function kelvinToHex(k: number): string {
  const t = Math.max(1000, Math.min(40000, k)) / 100
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592)
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492)
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

export type WallFinishKind = 'paint' | 'stripes' | 'wallpaper' | 'wood' | 'panels'
/** Optional per-wall surface on top of the plain wall colour. */
export type WallFinish = { kind: WallFinishKind; color2?: string; stripe?: number; sheen?: 'matt' | 'satin' | 'gloss' }
export type CeilingMaterial = 'matt' | 'satin' | 'textured' | 'wood' | 'panels'
export type CeilingSpec = { color: string; material: CeilingMaterial; crown: boolean; crownColor: string; crownSize: number }
export const defaultCeiling = (): CeilingSpec => ({ color: '#f5f3ef', material: 'matt', crown: false, crownColor: '#faf9f6', crownSize: 8 })
