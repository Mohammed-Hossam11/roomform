/** Finds every room of a Draft document, including ones saved before rooms could share walls. Pure. */
import { catalog } from '../model'
import { boundaryIssue } from '../roomBoundary'
import { areaOf, bboxOf, outlineOf, type Doc, type Entity, type Meas, type Point, type Poly } from '../draft/model'
import { pointInPolygon } from '../draft/geom'
import { unionArea } from '../draft/ops'
import { containsShape, edgesOf, interiorOverlap, planarFaces, snapToOutlines, type Segment } from './walls'
import type { Mapping } from '../draft/convert'

export type DetectedRoom = { entity: string; name: string; pts: Point[]; me: (Meas | null)[]; ceiling?: number; thickness?: number; derived: boolean; /** wall lines the room was built from */ lines?: string[] }
/** `overlaps` names the other room of an overlap, so excluding either one clears it. */
export type RoomIssue = { id?: string; name: string; reason: string; blocking: boolean; overlaps?: string }
/** `consumed` lists the open wall lines that became (part of) a room. */
export type Detection = { rooms: DetectedRoom[]; issues: RoomIssue[]; consumed: string[] }

export function mappingFor(e: Entity): Mapping {
  const n = e.name.toLowerCase().replace(/\s+\d+$/, '').trim()
  if (e.kind === 'wardrobe' || /wardrobe|closet/.test(n)) return 'wardrobe'
  if (/column|pillar/.test(n)) return 'column'
  if (/countertop|worktop/.test(n)) return 'countertop'
  if (/side table|nightstand|bedside/.test(n)) return 'bedside'
  if (/desk/.test(n)) return 'desk'
  if (/bed(?!room)/.test(n)) return 'bed'
  if (/chair/.test(n)) return 'chair'
  if (/sofa|couch/.test(n)) return 'sofa'
  if (/table/.test(n)) return 'rattan-table'
  const preset = catalog.find(c => c.name.toLowerCase() === n)
  return preset?.kind ?? 'custom'
}

/** Smaller shapes are objects, not rooms. */
const roomSized = (pts: Point[], area: number) => { const b = bboxOf(pts); return area >= 15000 && Math.min(b.w, b.d) >= 80 }
const AUTO_NAME = /^(object|outline|wall line|sketch|shape|rectangle|polyline)?\s*\d*$/i

/** Overlapping rooms block generation; the later room of a pair carries the issue. */
export function overlapIssues(rooms: DetectedRoom[]): RoomIssue[] {
  return rooms.flatMap((b, j) => rooms.slice(0, j).filter(a => interiorOverlap(a.pts, b.pts))
    .map(a => ({ id: b.entity, name: b.name, overlaps: a.entity, blocking: true, reason: `${b.name} overlaps ${a.name}. Move or redraw one so they only share walls.` })))
}

export function detectRooms(doc: Doc): Detection {
  const rooms: DetectedRoom[] = [], issues: RoomIssue[] = [], consumed: string[] = []
  const names = new Set(doc.entities.filter(e => e.role === 'room').map(e => e.name))
  const nextName = () => {
    let n = 1, name = 'Room'
    while (names.has(name)) name = `Room ${++n}`
    names.add(name)
    return name
  }
  const issue = (e: Entity, reason: string, blocking: boolean, overlaps?: string) => issues.push({ id: e.id, name: e.name, reason: `${e.name} ${reason}`, blocking, overlaps })
  const add = (e: Entity, pts: Point[], derived: boolean) => {
    const bad = boundaryIssue(pts)
    if (bad) { issue(e, `cannot be used as a room. ${bad}`, true); return }
    const me = e.kind === 'rect' ? [e.mw ?? null, e.md ?? null, e.mw ?? null, e.md ?? null] : e.kind === 'poly' ? pts.map((_, i) => e.me[i] ?? null) : pts.map(() => null)
    const name = derived && AUTO_NAME.test(e.name) ? nextName() : e.name
    rooms.push({ entity: e.id, name, pts, me, ceiling: 'h' in e ? e.h : undefined, thickness: e.kind === 'poly' ? e.thickness : undefined, derived })
  }
  const closed = (e: Entity) => e.kind === 'rect' || e.kind === 'poly' && e.closed
  for (const e of doc.entities) if (e.role === 'room' && closed(e)) add(e, outlineOf(e)!, false)
  const marked = rooms.slice()

  // Closed shapes left as "custom" or "furniture" outside every room are rooms too.
  const loose = doc.entities.filter(e => (e.role === 'custom' || e.role === 'furniture' && marked.length) && !e.parent && closed(e) && mappingFor(e) === 'custom')
    .sort((a, b) => (areaOf(b) ?? 0) - (areaOf(a) ?? 0))
  for (const e of loose) {
    const pts = outlineOf(e)!, area = areaOf(e) ?? 0
    if (rooms.some(r => containsShape(r.pts, pts, 5))) continue
    const over = rooms.find(r => interiorOverlap(r.pts, pts))
    if (boundaryIssue(pts)) { if (roomSized(pts, area) || bboxOf(pts).w * bboxOf(pts).d >= 15000) issue(e, `cannot be used as a room. ${boundaryIssue(pts)}`, e.role === 'custom'); continue }
    // A room drawn slightly over its neighbour is still a room (overlapIssues blocks it); it must not just vanish.
    const mostlyOutside = () => unionArea([...rooms.map(r => r.pts), pts]) - unionArea(rooms.map(r => r.pts)) > area / 2
    if (over && !(roomSized(pts, area) && mostlyOutside())) { if (roomSized(pts, area)) issue(e, `overlaps ${over.name}, so it is not a room. Move or redraw it so they only share walls.`, e.role === 'custom', over.entity); continue }
    if (roomSized(pts, area)) add(e, pts, true)
    else if (area >= 5000) issue(e, 'is outside every room and too small to be a room.', false)
  }

  // Open wall lines that close against each other or against existing rooms.
  const lines = doc.entities.filter((e): e is Poly => e.kind === 'poly' && !e.closed && !e.parent && e.pts.length > 1 && (e.role === 'room' || e.role === 'custom' || e.role === 'wall'))
  // Older drawings could not snap to the middle of a wall, so loose ends stop a little short of it.
  // Snapped copies only: the saved lines and their readings are never changed.
  const walls = rooms.map(r => r.pts)
  const ends = lines.map(l => {
    const others = lines.filter(o => o !== l).flatMap(o => [o.pts[0], o.pts[o.pts.length - 1]])
    return l.pts.map((p, i) => {
      if (i && i < l.pts.length - 1) return p
      const onWall = snapToOutlines(p, walls, 35, l.pts[i ? i - 1 : 1])
      if (onWall !== p) return onWall
      return others.find(q => Math.hypot(p.x - q.x, p.y - q.y) <= 35) ?? p
    })
  })
  const snapped = lines.map((l, i) => ({ ...l, pts: ends[i] }))
  if (lines.length) {
    const segments: Segment[] = [
      ...rooms.flatMap(r => edgesOf(r.pts).map(s => ({ a: s.a, b: s.b, src: '' }))),
      ...snapped.flatMap(l => l.pts.slice(1).map((b, i) => ({ a: l.pts[i], b, src: `${l.id} ${i}` }))),
    ]
    const faces = planarFaces(segments).filter(f => f.srcs.some(s => s.some(Boolean)))
    for (const face of faces) {
      // Drop the split points where other walls merely pass through.
      const pts = face.pts.filter((p, i) => {
        const a = face.pts[(i + face.pts.length - 1) % face.pts.length], c = face.pts[(i + 1) % face.pts.length]
        return Math.abs((p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x)) > 1e-3 * Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(c.x - p.x, c.y - p.y)
      })
      if (boundaryIssue(pts) || !roomSized(pts, Math.abs(edgesOf(pts).reduce((s, e) => s + e.a.x * e.b.y - e.b.x * e.a.y, 0)) / 2)) continue
      if (rooms.some(r => interiorOverlap(r.pts, pts))) continue
      const used = [...new Set(face.srcs.flat().filter(Boolean).map(s => s.split(' ')[0]))]
      const line = lines.find(l => l.id === used[0])!
      const me = pts.map((a, i) => {
        const b = pts[(i + 1) % pts.length], same = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) <= 1
        for (const l of snapped) for (let k = 0; k + 1 < l.pts.length; k++) if (same(l.pts[k], a) && same(l.pts[k + 1], b) || same(l.pts[k], b) && same(l.pts[k + 1], a)) return l.me[k] ?? null
        return null
      })
      const count = rooms.filter(r => r.entity === line.id || r.entity.startsWith(line.id + '#')).length
      rooms.push({ entity: count ? `${line.id}#${count + 1}` : line.id, name: line.role === 'room' && !count ? line.name : nextName(), pts, me, ceiling: line.h, thickness: line.thickness, derived: true, lines: used })
      consumed.push(...used.filter(id => !consumed.includes(id)))
    }
  }
  const loose2 = lines.filter(l => !consumed.includes(l.id))
  for (const l of loose2) if (l.role === 'room') issue(l, 'is an open outline. Close it, or join its ends to another room.', true)
  // Connected stray walls outside every room, taken together, look like an unfinished one.
  const stray = loose2.filter(l => l.role !== 'room' && !rooms.some(r => l.pts.every(p => pointInPolygon(p, r.pts))))
  const touching = (a: Poly, b: Poly) => [a.pts[0], a.pts[a.pts.length - 1]].some(p => [b.pts[0], b.pts[b.pts.length - 1]].some(q => Math.hypot(p.x - q.x, p.y - q.y) <= 5))
  while (stray.length) {
    const group = [stray.shift()!]
    for (let i = 0; i < stray.length; i++) if (group.some(g => touching(g, stray[i]))) { group.push(...stray.splice(i, 1)); i = -1 }
    if (group.reduce((s, l) => s + l.pts.length - 1, 0) > 1) issue(group[0], 'does not close into a room.', false)
  }
  // A large unrecognised sketch outside every room was probably meant to be one.
  for (const e of doc.entities) {
    if (e.kind !== 'free' || e.pts.length < 3) continue
    const b = bboxOf(e.pts)
    if (b.w >= 150 && b.d >= 150 && !rooms.some(r => pointInPolygon({ x: b.x + b.w / 2, y: b.y + b.d / 2 }, r.pts))) issue(e, 'is a freehand sketch, not a room. Redraw it if it should be one.', false)
  }
  issues.push(...overlapIssues(rooms))
  return { rooms, issues, consumed }
}
