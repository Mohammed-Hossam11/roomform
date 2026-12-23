/** Validation of saved apartment data. Kept free of imports from model.ts so it can be used by it. */
import type { Appearance } from '../model'
import type { Point } from '../draft/model'
import { boundaryIssue } from '../roomBoundary.ts'
import { SPACE_TYPES, type Space, type SpaceType } from './types.ts'

const isPoint = (p: unknown): p is Point => !!p && Number.isFinite((p as Point).x) && Number.isFinite((p as Point).y)
const isPolygon = (v: unknown): v is Point[] => Array.isArray(v) && v.every(isPoint) && !boundaryIssue(v)
const isId = (v: unknown): v is string => typeof v === 'string' && !!v

/** All rooms or nothing: null when any of them is unreadable, so none is ever silently dropped. */
export function readSpaces(raw: unknown, limits: { max: number; ceilingMin: number; ceilingMax: number }): Space[] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null
  const ids = new Set<string>(), walls = new Set<string>(), out: Space[] = []
  for (const s of raw) {
    if (!s || !isId(s.id) || ids.has(s.id) || !isPolygon(s.pts) || !Array.isArray(s.wallIds) || s.wallIds.length !== s.pts.length) return null
    if (!s.wallIds.every((w: unknown) => isId(w) && !walls.has(w) && !!walls.add(w))) return null
    if (s.pts.some((p: Point) => Math.abs(p.x) > limits.max || Math.abs(p.y) > limits.max)) return null
    if (s.holes !== undefined && (!Array.isArray(s.holes) || !s.holes.every(isPolygon))) return null
    if (!Number.isFinite(s.ceiling) || s.ceiling < limits.ceilingMin || s.ceiling > limits.ceilingMax) return null
    ids.add(s.id)
    const type: SpaceType = Object.hasOwn(SPACE_TYPES, s.type) ? s.type : 'other'
    out.push({ id: s.id, name: typeof s.name === 'string' && s.name.trim() ? s.name : SPACE_TYPES[type], type, pts: s.pts, wallIds: s.wallIds, ceiling: s.ceiling, ...(s.holes?.length ? { holes: s.holes } : {}) })
  }
  return out
}

/** Per-room finishes. Entries are kept by id even when the rooms themselves could not be read. */
export function readAppearanceSpaces(raw: unknown, color: (v: unknown, fallback: undefined) => string | undefined, isFloor: (material: unknown) => boolean): Appearance['spaces'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: NonNullable<Appearance['spaces']> = {}
  for (const [id, v] of Object.entries(raw)) {
    const entry: NonNullable<Appearance['spaces']>[string] = {}
    const walls = color(v?.walls, undefined), floor = v?.floor
    if (walls) entry.walls = walls
    if (floor && isFloor(floor.material)) entry.floor = { material: floor.material, baseColor: color(floor.baseColor, undefined) ?? '#e4dfd6', direction: floor.direction === 'vertical' ? 'vertical' : 'horizontal' }
    // 'finished' is meaningful here: it overrides an apartment-wide construction surface.
    if (['brick', 'block', 'cement', 'paint', 'finished'].includes(v?.surface)) entry.surface = v.surface
    if (Object.keys(entry).length) out[id] = entry
  }
  return Object.keys(out).length ? out : undefined
}

/** An irregular footprint (relative to the item centre); anything malformed falls back to the plain rectangle. */
export const readOutline = (raw: unknown): Point[] | undefined => Array.isArray(raw) && raw.length >= 3 && raw.every(isPoint) ? raw : undefined
