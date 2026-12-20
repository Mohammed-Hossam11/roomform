/** Geometry-editing commands on a document (split, offset, fillet, chamfer, join, convert, cutouts, grouping). Pure. */
import { byId, corners, meas, newCircle, newPoly, newRect, tidyPt, uid, type Doc, type Entity, type Point, type Poly, type Rect, type Unit } from './model'
import { chamferCorner, filletCorner, joinPolylines, offsetLine, offsetPolygon, splitSegment, isSimplePolygon } from './geom'
import type { Result } from './ops'

const ok = (doc: Doc, note?: string): Result => ({ ok: true, doc: { ...doc, updated: Date.now() }, note })
const fail = (message: string, ids: string[] = []): Result => ({ ok: false, message, ids })
const put = (doc: Doc, e: Entity): Doc => ({ ...doc, entities: doc.entities.map(x => x.id === e.id ? e : x) })

export function toPoly(e: Entity): Poly | null {
  if (e.kind === 'poly') return e
  if (e.kind !== 'rect') return null
  return { kind: 'poly', id: e.id, name: e.name, role: e.role, parent: e.parent, group: e.group, locked: e.locked, notes: e.notes, pts: corners(e), closed: true, me: [e.mw ?? null, e.md ?? null, e.mw ?? null, e.md ?? null], h: e.h }
}
/** Deliberate "Edit outline": a rectangle becomes a polyline with the same corners and the same confirmed lengths. */
export function convertToPoly(doc: Doc, id: string): Result {
  const e = byId(doc, id), p = e && toPoly(e)
  if (!e || !p) return fail('Only rectangles can be converted to an outline.', [id])
  if (e.kind === 'poly') return ok(doc)
  if (doc.entities.some(x => x.kind === 'door' || x.kind === 'window' ? x.host === id && typeof x.side === 'string' : false))
    p.name = e.name
  const entities = doc.entities.map(x => x.id === id ? p : (x.kind === 'door' || x.kind === 'window') && x.host === id && typeof x.side === 'string' ? (()=>{const reverse=x.side==='bottom'||x.side==='left', length=Math.hypot(p.pts[x.side==='bottom'?2:3].x-p.pts[x.side==='bottom'?3:0].x,p.pts[x.side==='bottom'?2:3].y-p.pts[x.side==='bottom'?3:0].y);return {...x,side:['top','right','bottom','left'].indexOf(x.side),offset:reverse?length-x.offset-x.width:x.offset,mo:reverse?undefined:x.mo,hinge:reverse?(x.hinge==='start'?'end' as const:'start' as const):x.hinge}})() : x)
  return ok({ ...doc, entities }, `${e.name} is now an editable outline.`)
}
const hasOpenings = (doc: Doc, id: string) => doc.entities.some(x => (x.kind === 'door' || x.kind === 'window') && x.host === id)
const OPEN_MSG = 'This room has doors or windows on its walls. Editing its edges would shift them, so delete or re-place them first.'
export function splitEdge(doc: Doc, id: string, edge: number, distCm: number): Result {
  const e = byId(doc, id), p = e && toPoly(e)
  if (!e || !p) return fail('Tap a line or an outline edge.', [id])
  if (hasOpenings(doc, id)) return fail(OPEN_MSG, [id])
  const pts = splitSegment(p.pts, edge, distCm, p.closed)
  if (!pts) return fail('The split point must be inside the edge, not at its ends.', [id])
  const at = edge + 1
  const me = [...p.me]; me.splice(edge, 1, null, null)
  const base = convertToPoly(doc, id); const d = base.ok ? base.doc : doc
  return ok(put(d, { ...p, pts: pts.map(tidyPt), me: me.slice(0, p.closed ? pts.length : pts.length - 1), ...(at ? {} : {}) }), 'Split. Both new edges are estimated until you measure them.')
}
export function offsetEntity(doc: Doc, id: string, distCm: number, side: 1 | -1 = 1): Result {
  const e = byId(doc, id), p = e && toPoly(e)
  if (!e || !p) return fail('Offset works on lines and outlines.', [id])
  if (!(Math.abs(distCm) > 0)) return fail('Enter a distance greater than zero.')
  if (p.closed) {
    const pts = offsetPolygon(p.pts, distCm)
    if (!pts) return fail('That offset would collapse or cross the shape.', [id])
    return ok({ ...doc, entities: [...doc.entities, { ...newPoly(pts, true, 'reference', `${e.name} offset`) }] }, `Offset copy added (${distCm > 0 ? 'outside' : 'inside'}).`)
  }
  if (p.pts.length !== 2) return fail('Offset of a multi-segment open line is not supported. Offset one segment, or close the shape.', [id])
  const l = offsetLine(p.pts[0], p.pts[1], Math.abs(distCm), distCm >= 0 ? side : (-side as 1 | -1))
  if (!l) return fail('That offset is not possible.', [id])
  return ok({ ...doc, entities: [...doc.entities, newPoly([l.a, l.b], false, 'reference', `${e.name} offset`)] }, 'Offset copy added.')
}
export function roundCorner(doc: Doc, id: string, vertex: number, size: number, mode: 'fillet' | 'chamfer'): Result {
  const e = byId(doc, id), p = e && toPoly(e)
  if (!e || !p) return fail('Tap a corner of a shape.', [id])
  if (hasOpenings(doc, id)) return fail(OPEN_MSG, [id])
  const n = p.pts.length
  if (!p.closed && (vertex <= 0 || vertex >= n - 1)) return fail('Tap a corner between two edges.', [id])
  if(p.me[(vertex-1+n)%n]||p.me[vertex])return fail('Clear the confirmed corner measurements before editing the corner.',[id])
  const prev = p.pts[(vertex - 1 + n) % n], c = p.pts[vertex], next = p.pts[(vertex + 1) % n]
  let ins: Point[], center: Point | undefined
  if (mode === 'fillet') {
    const f = filletCorner(prev, c, next, size)
    if (!f) return fail('That radius does not fit this corner. Try a smaller radius.', [id])
    center=f.center
    const steps = Math.max(4, Math.ceil(Math.abs(f.sweep) / 6)), a0 = Math.atan2(f.t0.y - f.center.y, f.t0.x - f.center.x), r = Math.hypot(f.t0.x - f.center.x, f.t0.y - f.center.y)
    ins = Array.from({ length: steps + 1 }, (_, i) => { const a = a0 + (f.sweep * Math.PI / 180) * i / steps; return i === 0 ? f.t0 : i === steps ? f.t1 : { x: f.center.x + r * Math.cos(a), y: f.center.y + r * Math.sin(a) } })
  } else {
    const ch = chamferCorner(prev, c, next, size, size)
    if (!ch) return fail('That cut does not fit this corner. Try a smaller distance.', [id])
    ins = [ch.p0, ch.p1]
  }
  const pts = [...p.pts.slice(0, vertex), ...ins.map(tidyPt), ...p.pts.slice(vertex + 1)]
  if (p.closed && !isSimplePolygon(pts)) return fail('That would make the outline cross itself.', [id])
  const me = [...p.me]; me.splice(Math.max(0, vertex - 1), 2, ...Array(ins.length + 1).fill(null))
  const d = convertToPoly(doc, id); const base = d.ok ? d.doc : doc
  const meFixed = pts.map((_, i) => me[i] ?? null).slice(0, p.closed ? pts.length : pts.length - 1)
  const fillets=p.fillets?.filter(f=>!f.segments.includes(vertex)&&!f.segments.includes((vertex-1+n)%n)).map(f=>({...f,segments:f.segments.map(i=>i>=vertex?i+ins.length-1:i)}))??[]
  if(center)fillets.push({center,radius:size,segments:Array.from({length:ins.length-1},(_,i)=>vertex+i)})
  return ok(put(base, { ...p, pts, me: meFixed, fillets }), mode === 'fillet' ? 'Corner rounded.' : 'Corner cut.')
}
export function joinLines(doc: Doc, aId: string, bId: string, tol = 3): Result {
  const a = byId(doc, aId), b = byId(doc, bId)
  if (!a || !b || a.kind !== 'poly' || b.kind !== 'poly' || a.closed || b.closed) return fail('Join needs two open lines.', [aId, bId])
  if (aId === bId) return fail('Pick a second line.', [aId])
  const pts = joinPolylines(a.pts, b.pts, tol)
  if (!pts) return fail(`The lines do not touch. Their ends must be within ${tol} cm.`, [aId, bId])
  const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6
  const final = closed ? pts.slice(0, -1) : pts
  const joined: Poly = { ...a, pts: final.map(tidyPt), closed, me: final.map(() => null) }
  return ok({ ...doc, entities: doc.entities.filter(x => x.id !== bId).map(x => x.id === aId ? joined : x) }, closed ? 'Joined into a closed shape.' : 'Joined.')
}
/** A rectangular or circular cutout inside a countertop (parent rectangle). Sizes are typical estimates until measured. */
export function addCutout(doc: Doc, hostId: string, shape: 'rect' | 'circle'): Result {
  const h = byId(doc, hostId)
  if (!h || h.kind !== 'rect') return fail('Select a countertop (rectangle) first.')
  if (h.rot !== 0) return fail('Straighten the countertop (rotation 0°) before adding cutouts.', [hostId])
  const n = doc.entities.filter(e => e.parent === hostId && e.role === 'cutout').length + 1
  let c: Entity
  if (shape === 'rect') {
    const w = Math.min(80, h.w / 2), d = Math.min(45, h.d - 20)
    if (d < 5) return fail('The countertop is too shallow for a cutout.', [hostId])
    c = newRect(h.x + Math.max(10, h.w / 4), h.y + (h.d - d) / 2, w, d, 'cutout', n === 1 ? 'Sink' : `Cutout ${n}`)
  } else {
    const r = Math.min(25, (h.d - 10) / 2)
    if (r < 3) return fail('The countertop is too shallow for a cutout.', [hostId])
    c = newCircle({ x: h.x + h.w * .75, y: h.y + h.d / 2 }, r, 'cutout', `Hob ${n}`)
  }
  c.parent = hostId
  return ok({ ...doc, entities: [...doc.entities, c] }, `${c.name} added. Tap its edge labels to set the offsets from each side.`)
}
export function groupEntities(doc: Doc, ids: string[], group: boolean): Doc {
  const g = group ? uid() : undefined
  return { ...doc, updated: Date.now(), entities: doc.entities.map(e => ids.includes(e.id) ? { ...e, group: g } : e) }
}
export function setLocked(doc: Doc, ids: string[], locked: boolean): Doc {
  return { ...doc, updated: Date.now(), entities: doc.entities.map(e => ids.includes(e.id) ? { ...e, locked: locked || undefined } : e) }
}
export function renameEntity(doc: Doc, id: string, name: string): Doc { return { ...doc, entities: doc.entities.map(e => e.id === id ? { ...e, name } : e) } }
export function addWardrobeAt(doc: Doc, x: number, y: number, name = 'Wardrobe'): Doc {
  const w = { kind: 'wardrobe' as const, id: uid(), name, role: 'furniture' as const, x, y, rot: 0, w: 240, d: 60, h: 280, upperH: 70, upperDoors: 4, lowerDoors: 4, panel: 2, shelves: 0, drawers: 0 }
  return { ...doc, updated: Date.now(), entities: [...doc.entities, w] }
}
/** Starting points for each project type: only estimated values, nothing is marked as measured. */
export function presetFor(type: Doc['type'], doc: Doc): Doc {
  if (type === 'wardrobe') return addWardrobeAt({ ...doc, type }, 0, 0)
  if (type === 'countertop' || type === 'kitchen') {
    const top = newRect(0, 0, 300, 65, 'furniture', 'Countertop'), sink = newRect(60, 10, 80, 45, 'cutout', 'Sink'); sink.parent = top.id
    return { ...doc, type, entities: [top, sink] }
  }
  return { ...doc, type }
}
export const measAt = (mm: number, unit: Unit) => meas(mm, unit)
export type { Rect }
