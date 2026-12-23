/** CONTRACT STUB (implemented by the geometry agent). Pure functions; no DOM, no THREE.
 *  2D plan, 3D, collision and export all derive walls from here so they can never disagree. */
import type { Project } from '../model'
import type { Point } from '../draft/model'
import type { PlanWall, Space, WallHole } from './types'

export const DEFAULT_WALL = 9
/** True when the project holds more than one room in `room.spaces`. */
export const isApartment = (project: Pick<Project, 'room'>): boolean => (project.room.spaces?.length ?? 0) > 1
/** Every room of any project: apartment spaces, or one space for a single boundary / rectangular room. */
export function spacesOf(_project: Project): Space[] { throw new Error('not implemented') }
export function planWalls(_spaces: Space[], _thickness: number): PlanWall[] { throw new Error('not implemented') }
/** Openings that cut this wall, deduplicated, whichever of its spaces hosts them. */
export function holesOn(_wall: PlanWall, _project: Pick<Project, 'doors' | 'windows'>): WallHole[] { throw new Error('not implemented') }
/** Solid footprint of the stretch from..to (cm from `a`), corner joins included when from<=0 or to>=length. */
export function wallOutline(_wall: PlanWall, _all: PlanWall[], _from: number, _to: number): Point[] { throw new Error('not implemented') }
/** The space whose interior contains the point, if any. */
export function spaceAt(_spaces: Space[], _point: Point): Space | null { throw new Error('not implemented') }
