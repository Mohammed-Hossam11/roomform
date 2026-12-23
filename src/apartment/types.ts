/** Shared contract for multi-room apartments. All lengths are centimetres in ONE apartment coordinate
 *  system (origin = top-left of the bounding box of all interior outlines), y grows downwards. */
import type { Point } from '../draft/model'

export type SpaceType = 'bedroom' | 'living' | 'kitchen' | 'bathroom' | 'corridor' | 'balcony' | 'office' | 'storage' | 'other'
export const SPACE_TYPES: Record<SpaceType, string> = { bedroom: 'Bedroom', living: 'Living room', kitchen: 'Kitchen', bathroom: 'Bathroom', corridor: 'Corridor', balcony: 'Balcony', office: 'Office', storage: 'Storage', other: 'Room' }

/** One room of an apartment. `pts` is the drawn outline; edge i runs pts[i] -> pts[i+1] and has id wallIds[i].
 *  Doors and windows host on a space edge: `edge` = wallIds[i], `start` = cm from pts[i]. */
export type Space = { id: string; name: string; type: SpaceType; pts: Point[]; wallIds: string[]; ceiling: number; holes?: Point[][] }

/** A physical wall piece, derived from the spaces and never persisted. A shared stretch appears ONCE.
 *  The solid slab is a + n*s for s in [lo, hi], where n is the unit normal.
 *  External wall: n points out of the room, lo = 0, hi = thickness (interior face = drawn line).
 *  Shared wall on coincident outlines: centred on the line, lo = -t/2, hi = t/2.
 *  Two parallel outlines a plausible wall apart: that gap is the wall, lo = 0, hi = gap. */
export type PlanWall = {
  id: string; a: Point; b: Point; n: Point; lo: number; hi: number; height: number
  /** Ids of the spaces touching this piece: 1 = external wall, 2 = internal wall. */
  spaces: string[]
  /** Where this piece lies on each host edge: t0..t1 are distances from a to b measured along that edge from pts[i].
   *  t0 is at `a`, t1 at `b`; t1 < t0 when the edge runs the other way. */
  refs: { space: string; wallId: string; t0: number; t1: number }[]
}
/** An opening cut into one PlanWall: `start` is measured from the wall's `a` towards `b`. */
export type WallHole = { id: string; kind: 'door' | 'window'; start: number; width: number; bottom: number; top: number }
