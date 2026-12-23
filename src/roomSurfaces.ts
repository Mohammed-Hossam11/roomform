import type { Project, WallName } from './model'
import { frames, outerBoundary, shellOutline } from './roomBoundary'
import type { Point } from './draft/model'
import { openingThickness } from './geometry'
import { holesOn, isApartment, wallOutline } from './apartment/walls'
import { slabAt, wallsOf } from './apartment/rooms'
import type { PlanWall, WallHole } from './apartment/types'

export type Hole = { start: number; width: number; bottom: number; top: number }
/** Partition the wall along both opening jambs and opening height intervals. */
export function wallPieces(length: number, height: number, holes: Hole[]) {
  const cuts = [...new Set([0, length, ...holes.flatMap(h => [h.start, h.start+h.width])])].sort((a,b) => a-b)
  return cuts.slice(1).flatMap((end, i) => {
    const start = cuts[i], mid = (start+end)/2
    const vertical = holes.filter(h => h.start < mid && h.start+h.width > mid).sort((a,b) => a.bottom-b.bottom)
    const spans = []
    let bottom = 0
    for (const h of vertical) {
      if (h.bottom > bottom) spans.push({ bottom, top:h.bottom })
      bottom = Math.max(bottom,h.top)
    }
    if (bottom < height) spans.push({ bottom, top:height })
    return spans.map(v => ({ start, end, ...v }))
  })
}
export function polygonWalls(project: Project, openings = true) {
  const b = project.room.boundary
  if (!b) return []
  const fs = frames(b), outer = outerBoundary(b,fs)
  return fs.map((f, i) => {
    const id = b.wallIds[i]
    const holes = openings ? [
      ...project.doors.filter(d => d.edge === id).map(d => ({ start:d.start, width:d.width, bottom:0, top:d.height })),
      ...project.windows.filter(w => w.edge === id).map(w => ({ start:w.start, width:w.width, bottom:w.sill, top:w.sill+w.height })),
    ] : []
    return { id, f, index:i, parts:wallPieces(f.length,project.room.ceiling,holes).map(p => ({
      ...p, outline:shellOutline(b,i,p.start,p.end,fs,outer),
    })) }
  })
}

/* ================================ apartments ================================ */
/** One piece of a shared wall graph with its solid parts (cm). `thresholds` fill the floor under doorways. */
export type ApartmentWall = { wall: PlanWall; holes: WallHole[]; parts: { outline: Point[]; bottom: number; top: number }[]; thresholds: Point[][] }
/** Every wall of an apartment exactly once, with its openings cut once and its corners joined. */
export function apartmentWalls(project: Project): ApartmentWall[] {
  const all = wallsOf(project)
  return all.map(wall => {
    const holes = holesOn(wall, project)
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)
    return {
      wall, holes,
      parts: wallPieces(length, wall.height, holes).map(p => ({ outline: wallOutline(wall, all, p.start, p.end), bottom: p.bottom, top: p.top })),
      thresholds: holes.filter(h => h.bottom <= 0).map(h => wallOutline(wall, all, h.start, h.start + h.width)),
    }
  })
}
/** The room whose finish a wall face shows: (nx, ny) is the face's outward plan normal. Ends, jambs and tops
 *  belong to the host room, and so does the outside face of an external wall. */
export function faceSpace(wall: PlanWall, nx: number, ny: number): string {
  const facing = nx * wall.n.x + ny * wall.n.y
  return facing > .7 && wall.refs[1] ? wall.refs[1].space : wall.refs[0].space
}
/** Cutaway: walls between two rooms are always lowered; outside walls only when they stand between
 *  the camera (plan direction `toward`) and the rooms. */
export function isCutWall(wall: PlanWall, toward: { x: number; y: number }, threshold = .12): boolean {
  return wall.spaces.length > 1 || wall.n.x * toward.x + wall.n.y * toward.y > threshold
}
/** Depth of the wall around an opening: thickness `T` and the offset `mid` of its centre from the drawn
 *  line, positive into the host room. Single rooms keep the offset they always had (`offset` = half a wall out). */
export function openingSlab(project: Project, opening: { wall: WallName; edge?: string; start: number; width: number }, offset: boolean): { T: number; mid: number } {
  if (isApartment(project) && opening.edge) {
    const slab = slabAt(project, opening.edge, opening.start, opening.start + opening.width)
    if (slab) return { T: slab.hi - slab.lo, mid: (slab.lo + slab.hi) / 2 }
  }
  const T = openingThickness(project, opening)
  return { T, mid: offset ? -T / 2 : 0 }
}
