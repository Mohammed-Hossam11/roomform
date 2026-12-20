import type { Project } from './model'
import { frames, outerBoundary, shellOutline } from './roomBoundary'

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
