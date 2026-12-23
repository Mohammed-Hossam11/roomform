import { catalog, newDoor, newFurniture, newWindow, ROOM_LIMITS, type Door, type Furniture, type FurnitureKind, type WindowSpec } from '../model'
import { detectRooms, mappingFor, overlapIssues, type DetectedRoom, type RoomIssue } from '../apartment/detect'
import { anchorOf, containsShape, DEFAULT_TOLERANCE, DEFAULT_WALL, MAX_GAP, planWalls, readingsWithin } from '../apartment/walls'
import type { Space, SpaceType } from '../apartment/types'
import { openingGeometry } from './ops'
import { pointInPolygon, closestOnSegment } from './geom'
import { collides, fitOpenings, inside } from '../geometry'
import { boundaryIssue, boundaryStats, readBoundary, type Boundary } from '../roomBoundary'
import { areaOf, bboxOf, corners, outlineOf, tidyPt, type Doc, type Entity, type Opening, type Point, type Poly, type Rect, type Text, type Wardrobe } from './model'

export type Mapping = FurnitureKind | 'column' | 'countertop' | 'wall' | 'opening' | 'ignore'
export type ConversionOptions = {
  ceiling?: number; thickness?: number; furniture?: boolean; doors?: boolean; windows?: boolean
  columns?: boolean; other?: boolean; mapping?: Record<string, Mapping>; heights?: Record<string, number>
  /** How far a confirmed wall reading may differ from the drawn wall, in cm (default 0.5). */
  tolerance?: number
}
export type RoomPlan = {
  room: Rect | Poly; boundary: Boundary; name: string; width: number; depth: number; ceiling: number
  area: number; perimeter: number; doors: Door[]; windows: WindowSpec[]; furniture: Furniture[]; annotations: Text[]
  skipped: string[]; warnings: string[]; confirmed: number; estimated: number
}
type Closure = { dx: number; dy: number; conflicts: number[]; proposal?: { edges: { index: number; cm: number }[]; doc: Doc } }
export type Convertible = { ok: true; plan: RoomPlan } | { ok: false; reason: string; closure?: Closure }

const RECT_EDGES = { top: 0, right: 1, bottom: 2, left: 3 }
const isOpening = (e: Entity): e is Opening => e.kind === 'door' || e.kind === 'window'
export function roomCandidates(doc:Doc) {
  const marked=doc.entities.filter((e):e is Rect|Poly=>e.role==='room'&&(e.kind==='rect'||e.kind==='poly'))
  return marked.length?marked:doc.entities.filter((e):e is Rect|Poly=>e.role==='custom'&&(e.kind==='rect'||e.kind==='poly'&&e.closed))
}
export const furnitureCandidates = (doc: Doc) => doc.entities.filter(e => (e.role === 'furniture' || e.role === 'custom' || e.role === 'wall') && !e.parent && !isOpening(e) && e.kind !== 'text')
export { mappingFor }
export function defaultHeight(e: Entity, mapping: Mapping, ceiling: number) {
  if (mapping === 'column' || mapping === 'wall') return ceiling
  return 'h' in e && e.h ? e.h : mapping === 'countertop' ? 90 : catalog.find(c => c.kind === mapping)?.height ?? 80
}
/** Compare the measured vectors against the drawn headings, within `tolerance` cm.
 * Try one estimated edge per axis without rewriting the recorded readings. */
export function checkClosure(doc: Doc, room: Poly, tolerance = DEFAULT_TOLERANCE): Closure {
  const vectors = room.pts.map((p, i) => {
    const q = room.pts[(i + 1) % room.pts.length], x = q.x - p.x, y = q.y - p.y, len = Math.hypot(x, y)
    return { x: x / len, y: y / len, len, cm: (room.pendingReadings?.[i]?.mm ?? room.me[i]?.mm ?? len * 10) / 10 }
  })
  const dx = vectors.reduce((s, v) => s + v.x * v.cm, 0), dy = vectors.reduce((s, v) => s + v.y * v.cm, 0)
  const conflicts = vectors.flatMap((v, i) => readingsWithin([room.pts[i], room.pts[(i + 1) % room.pts.length]], [v.cm], tolerance) ? [] : [i])
  const result: Closure = { dx, dy, conflicts }
  if (!conflicts.length || room.locked || vectors.some((v,i) => room.me[i] && Math.abs(v.cm - room.me[i]!.mm/10) > tolerance) || vectors.some(v => Math.min(Math.abs(v.x), Math.abs(v.y)) > 1e-6)) return result
  const lengths = vectors.map(v => v.cm), edges: { index: number; cm: number }[] = []
  for (const axis of ['x', 'y'] as const) {
    const delta = axis === 'x' ? dx : dy
    if (Math.abs(delta) < .0001) continue
    const i = vectors.findIndex((v, j) => !room.me[j] && Math.abs(v[axis]) > .99 && lengths[j] - delta / v[axis] > 1)
    if (i < 0) return result
    lengths[i] -= delta / vectors[i][axis]
    edges.push({ index: i, cm: lengths[i] })
  }
  let p = room.pts[0]
  const pts = vectors.map((v, i) => {
    const a = p
    p = tidyPt({ x: p.x + v.x * lengths[i], y: p.y + v.y * lengths[i] })
    return a
  })
  if (edges.length && !boundaryIssue(pts)) result.proposal = { edges, doc: { ...doc, entities: doc.entities.map(e => e.id === room.id ? { ...room, pts, pendingReadings: undefined } : e) } }
  return result
}

export function planRoom(doc: Doc, roomId?: string, o: ConversionOptions = {}): Convertible {
  const candidates = roomCandidates(doc)
  const target = roomId ? candidates.find(e => e.id === roomId) : [...candidates].sort((a, b) => (areaOf(b) ?? 0) - (areaOf(a) ?? 0))[0]
  if (!target) return { ok: false, reason: 'Mark a closed rectangle or polyline as a Room boundary.' }
  const pts = outlineOf(target)
  if (!pts) return { ok: false, reason: 'The room boundary is open. Join the endpoints or choose Close shape.' }
  const bad = boundaryIssue(pts)
  if (bad) return { ok: false, reason: bad }
  const closure = target.kind === 'poly' ? checkClosure(doc, target, o.tolerance) : undefined
  if (closure?.conflicts.length) return {
    ok: false, closure,
    reason: `Wall readings disagree with the outline. Horizontal closure discrepancy ${Math.abs(closure.dx).toFixed(1)} cm, vertical ${Math.abs(closure.dy).toFixed(1)} cm. Recheck walls ${closure.conflicts.map(i => i + 1).join(', ')} and their headings.`,
  }
  const { x, y, w: width, d: depth } = bboxOf(pts)
  if (width > ROOM_LIMITS.max || depth > ROOM_LIMITS.max) return { ok: false, reason: 'The outline must fit within 30 × 30 m.' }
  const origin = (p: Point) => tidyPt({ x: p.x - x, y: p.y - y })
  const ceiling = o.ceiling ?? target.h ?? 280
  if (!Number.isFinite(ceiling) || ceiling < ROOM_LIMITS.ceilingMin || ceiling > ROOM_LIMITS.ceilingMax) return { ok: false, reason: 'Enter a ceiling height from 200 to 800 cm.' }
  const roomCutouts = doc.entities.filter(e => e.role === 'cutout' && e.parent === target.id)
  const boundary: Boundary = {
    vertices: pts.map((p, i) => ({ ...origin(p), id: `${target.id}:v${i}` })),
    wallIds: pts.map((_, i) => `${target.id}:w${i}`),
    thickness: o.thickness ?? (target.kind === 'poly' ? target.thickness : undefined) ?? 9,
    holes: o.other === false ? [] : roomCutouts.flatMap(e => { const outline = outlineOf(e); return outline ? [outline.map(origin)] : [] }),
  }
  try { readBoundary(boundary) } catch (err) { return { ok: false, reason: err instanceof Error ? err.message : 'Invalid boundary.' } }
  const doors: Door[] = [], windows: WindowSpec[] = [], furniture: Furniture[] = [], skipped: string[] = [], warnings: string[] = []
  const includedOpenings = doc.entities.filter(isOpening).filter(e => e.host === target.id && (e.kind === 'door' ? o.doors !== false : o.windows !== false))
  for (const e of includedOpenings) {
    const i = typeof e.side === 'number' ? e.side : RECT_EDGES[e.side]
    const reverse = target.kind === 'rect' && (e.side === 'left' || e.side === 'bottom')
    const length = pts[i] && pts[(i + 1) % pts.length] ? Math.hypot(pts[(i + 1) % pts.length].x - pts[i].x, pts[(i + 1) % pts.length].y - pts[i].y) : 0
    const shared = { id: e.id, name: e.name, edge: boundary.wallIds[i], start: reverse ? length - e.offset - e.width : e.offset, width: e.width, height: e.height }
    if (e.kind === 'door') doors.push(newDoor({ ...shared, hinge: reverse ? e.hinge === 'start' ? 'end' : 'start' : e.hinge, swing: e.swing, kind: e.sliding ? 'sliding' : 'hinged' }))
    else windows.push(newWindow({ ...shared, sill: e.sill }))
  }
  const room = { width, depth, ceiling, boundary }
  const err = fitOpenings({ room, doors, windows, ac: null } as Parameters<typeof fitOpenings>[0])
  if (err) return { ok: false, reason: err }
  for (const e of furnitureCandidates(doc)) {
    if(e.id===target.id)continue
    const mapping = o.mapping?.[e.id] ?? mappingFor(e)
    if (mapping === 'ignore' || mapping === 'opening') {
      skipped.push(mapping === 'opening' ? `${e.name} (place a Door or Window on a boundary wall in Draft)` : e.name)
      continue
    }
    if (mapping === 'column' ? o.columns === false : mapping === 'wall' ? o.other === false : o.furniture === false) continue
    const outline = outlineOf(e), line = e.kind === 'poly' && e.pts.length === 2 && mapping === 'wall'
    if (!outline && !line) { skipped.push(`${e.name} (needs a closed outline)`); continue }
    const box = bboxOf(outline ?? (e as Poly).pts)
    const pos = origin({ x: box.x + box.w / 2, y: box.y + box.d / 2 })
    const rect = e.kind === 'rect' || e.kind === 'wardrobe'
    const wallVector = line ? { x: e.pts[1].x-e.pts[0].x, y: e.pts[1].y-e.pts[0].y } : null
    const f = newFurniture(mapping === 'column' || mapping === 'countertop' || mapping === 'wall' ? 'custom' : mapping, pos.x, pos.y)
    const height = o.heights?.[e.id] ?? defaultHeight(e, mapping, ceiling)
    if (!Number.isFinite(height) || height <= 0 || height > ceiling) { warnings.push(`${e.name} needs a height from 1 to ${ceiling} cm.`); skipped.push(e.name); continue }
    Object.assign(f, {
      name: e.name, width: rect ? e.w : wallVector ? Math.hypot(wallVector.x, wallVector.y) : box.w,
      depth: rect ? e.d : wallVector ? boundary.thickness : box.d, height,
      rotation: rect ? e.rot : wallVector ? Math.atan2(wallVector.y, wallVector.x) * 180 / Math.PI : 0,
    })
    if (mapping === 'column' || mapping === 'wall') f.structural = mapping
    if (mapping === 'column' && e.kind === 'circle') f.model = 'draft-round-column'
    if (mapping === 'countertop' && e.kind === 'rect') {
      f.model = 'draft-countertop'
      const a = -e.rot * Math.PI / 180
      f.draftCutouts = doc.entities.filter(c => c.role === 'cutout' && c.parent === e.id).flatMap(c => {
        const outline = outlineOf(c)
        return outline ? [outline.map(p => {
          const dx = p.x - (pos.x + x), dy = p.y - (pos.y + y)
          return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }
        })] : []
      })
      try {
        readBoundary({ vertices: corners({ x: -e.w/2, y: -e.d/2, w: e.w, d: e.d, rot: 0 }).map((p, i) => ({ ...p, id: String(i) })), wallIds: ['0','1','2','3'], thickness: 2, holes: f.draftCutouts })
      } catch { warnings.push(`${e.name} has overlapping or out-of-bounds cutouts.`); skipped.push(e.name); continue }
    }
    if (e.kind === 'wardrobe' && mapping === 'wardrobe') {
      const { upperH, upperDoors, lowerDoors, panel, shelves, drawers, compartments } = e as Wardrobe
      f.draftWardrobe = { upperH: Math.min(upperH, height), upperDoors, lowerDoors, panel, shelves, drawers, compartments }
    }
    // An irregular column or wall keeps its drawn footprint, relative to its centre, not just the bounding box.
    if (f.structural && e.kind === 'poly' && outline) f.outline = outline.map(p => { const q = origin(p); return { x: q.x - pos.x, y: q.y - pos.y } })
    if (f.outline ? !containsShape(pts, outline!) : !inside(f, { room })) { skipped.push(`${e.name} (footprint outside the usable floor)`); continue }
    if (collides(f, furniture)) warnings.push(`${e.name} overlaps another object.`)
    furniture.push(f)
  }
  const annotations = doc.entities.filter((e): e is Text => e.kind === 'text').map(t => ({ ...t, at: origin(t.at) }))
  const flags = target.kind === 'rect' ? [target.mw, target.md] : pts.map((_, i) => target.me[i])
  flags.push(...includedOpenings.flatMap(e => [e.mo, e.mwid]))
  const confirmed = flags.filter(Boolean).length
  return { ok: true, plan: { room: target, boundary, name: target.name === 'Room' || !target.name ? doc.name : target.name,
    width, depth, ceiling, ...boundaryStats(boundary), doors, windows, furniture, annotations, skipped, warnings, confirmed, estimated: flags.length - confirmed } }
}

/* ================================ whole apartment ================================ */
export type ApartmentOptions = ConversionOptions & { exclude?: string[]; types?: Record<string, SpaceType>; names?: Record<string, string> }
export type ApartmentPlan = {
  name: string; width: number; depth: number; ceiling: number; thickness: number; spaces: Space[]
  doors: Door[]; windows: WindowSpec[]; furniture: Furniture[]; annotations: Text[]
  skipped: string[]; warnings: string[]; area: number; walls: number; internalWalls: number; confirmed: number; estimated: number
}
/** `single` is planRoom's ordinary result, present when only one room is generated. */
export type ApartmentResult = { ok: true; plan: ApartmentPlan; issues: RoomIssue[]; single?: RoomPlan } | { ok: false; reason: string; issues: RoomIssue[] }

const guessType = (name: string): SpaceType => {
  const n = name.toLowerCase()
  const found: [RegExp, SpaceType][] = [[/bed/, 'bedroom'], [/living|lounge/, 'living'], [/kitchen/, 'kitchen'], [/bath|toilet|wc|shower/, 'bathroom'], [/corridor|hall|entry/, 'corridor'], [/balcony|terrace/, 'balcony'], [/office|study/, 'office'], [/storage|store|closet|pantry/, 'storage']]
  return found.find(([r]) => r.test(n))?.[1] ?? 'other'
}
/** The wall of `room` that physically carries a door or window drawn on any outline. */
function onRoom(doc: Doc, room: DetectedRoom, op: Opening) {
  const g = openingGeometry(doc, op)
  if (!g) return null
  for (let i = 0; i < room.pts.length; i++) {
    const a = room.pts[i], b = room.pts[(i + 1) % room.pts.length]
    if (closestOnSegment(g.a, a, b).d > 1 || closestOnSegment(g.b, a, b).d > 1) continue
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const s = closestOnSegment(g.a, a, b).t * length, t = closestOnSegment(g.b, a, b).t * length
    return { side: i, offset: Math.min(s, t), reversed: s > t }
  }
  return null
}

export function planApartment(doc: Doc, options: ApartmentOptions = {}): ApartmentResult {
  const found = detectRooms(doc), excluded = new Set(options.exclude ?? [])
  const rooms = found.rooms.filter(r => !excluded.has(r.entity))
  const issues = [...found.issues.filter(i => !i.overlaps || !found.rooms.some(r => r.entity === i.id))
    .filter(i => !(i.id && excluded.has(i.id)))
    // Excluding the room it overlaps does not turn a stray outline into a room; keep saying it is left out.
    .map(i => i.overlaps && excluded.has(i.overlaps) ? { ...i, blocking: false } : i), ...overlapIssues(rooms)]
  const fail = (reason: string): ApartmentResult => ({ ok: false, reason, issues })
  const blocking = issues.filter(i => i.blocking)
  if (blocking.length) return fail(blocking.map(i => i.reason).join(' '))
  if (!rooms.length) return fail('Mark a closed rectangle or polyline as a Room boundary.')

  const all = rooms.flatMap(r => r.pts), origin = bboxOf(all)
  if (origin.w > ROOM_LIMITS.max || origin.d > ROOM_LIMITS.max) return fail('The apartment must fit within 30 × 30 m.')
  const thickness = options.thickness ?? rooms.find(r => r.thickness)?.thickness ?? DEFAULT_WALL

  // Every object belongs to the one room that contains it.
  const roomIds = new Set([...found.rooms.map(r => r.entity), ...found.consumed, ...found.issues.filter(i => i.overlaps).map(i => i.id!)])
  const home = new Map<string, string>(), skipped: string[] = [], warnings: string[] = []
  for (const e of furnitureCandidates(doc)) {
    if (roomIds.has(e.id)) continue
    const c = anchorOf(e), room = c && rooms.find(r => pointInPolygon(c, r.pts))
    if (room) home.set(e.id, room.entity)
    else skipped.push(`${e.name} (${c && found.rooms.some(r => pointInPolygon(c, r.pts)) ? 'its room is excluded' : 'outside every room'})`)
  }
  const openings = new Map<string, Opening[]>()
  for (const op of doc.entities.filter(isOpening)) {
    // The room it was drawn on first, otherwise any room sharing that stretch of wall.
    const order = [...rooms].sort((a, b) => Number(b.entity === op.host) - Number(a.entity === op.host))
    let placed = false
    for (const r of order) {
      const at = onRoom(doc, r, op)
      if (!at) continue
      openings.set(r.entity, [...(openings.get(r.entity) ?? []), { ...op, host: r.entity, side: at.side, offset: at.offset, hinge: at.reversed ? op.hinge === 'start' ? 'end' : 'start' : op.hinge }])
      placed = true
      break
    }
    if (!placed && !excluded.has(op.host)) skipped.push(`${op.name} (its wall is not part of a room)`)
  }

  const plan: ApartmentPlan = {
    name: doc.name, width: origin.w, depth: origin.d, ceiling: 0, thickness, spaces: [], doors: [], windows: [], furniture: [],
    annotations: doc.entities.filter((e): e is Text => e.kind === 'text').map(t => ({ ...t, at: tidyPt({ x: t.at.x - origin.x, y: t.at.y - origin.y }) })),
    skipped, warnings, area: 0, walls: 0, internalWalls: 0, confirmed: 0, estimated: 0,
  }
  let single: RoomPlan | undefined
  for (const r of rooms) {
    const name = options.names?.[r.entity] ?? r.name
    const source = doc.entities.find(e => e.id === r.entity)
    const outline: Poly = { kind: 'poly', id: r.entity, name, role: 'room', pts: r.pts, closed: true, me: r.me, h: r.ceiling, thickness: r.thickness, pendingReadings: source?.kind === 'poly' && !r.derived ? source.pendingReadings : undefined, locked: source?.locked }
    const mine = doc.entities.filter(e => home.get(e.id) === r.entity)
    const entities: Entity[] = [outline, ...(openings.get(r.entity) ?? []), ...mine, ...doc.entities.filter(e => e.role === 'cutout' && (e.parent === r.entity || mine.some(m => m.id === e.parent)))]
    const made = planRoom({ ...doc, entities }, r.entity, { ...options, thickness })
    if (!made.ok) {
      issues.push({ id: r.entity, name, reason: `${name}: ${made.reason}`, blocking: true })
      continue
    }
    const p = made.plan, box = bboxOf(r.pts), dx = box.x - origin.x, dy = box.y - origin.y
    const move = (q: Point) => tidyPt({ x: q.x + dx, y: q.y + dy })
    if (rooms.length === 1) {
      // A room that was marked as one converts exactly as before, from its own entity.
      const own = source?.role === 'room' && !r.derived ? planRoom(doc, r.entity, options) : null
      single = own?.ok ? own.plan : { ...p, annotations: doc.entities.filter((e): e is Text => e.kind === 'text').map(t => ({ ...t, at: tidyPt({ x: t.at.x - box.x, y: t.at.y - box.y }) })), skipped: [...skipped, ...p.skipped] }
    }
    const space: Space = { id: r.entity, name, type: options.types?.[r.entity] ?? guessType(name), pts: p.boundary.vertices.map(move), wallIds: p.boundary.wallIds, ceiling: p.ceiling, holes: p.boundary.holes?.length ? p.boundary.holes.map(h => h.map(move)) : undefined }
    plan.spaces.push(space)
    plan.ceiling = Math.max(plan.ceiling, p.ceiling)
    // A door or window drawn from both sides of a shared wall exists once.
    const ends = (o: { edge?: string; start: number; width: number }, s: Space) => {
      const i = s.wallIds.indexOf(o.edge!), a = s.pts[i], b = s.pts[(i + 1) % s.pts.length], l = Math.hypot(b.x - a.x, b.y - a.y)
      const point = (t: number) => ({ x: a.x + (b.x - a.x) * t / l, y: a.y + (b.y - a.y) * t / l })
      return [point(o.start), point(o.start + o.width)] as const
    }
    const twice = (o: Door | WindowSpec, list: (Door | WindowSpec)[]) => list.some(other => {
      const s = plan.spaces.find(x => x !== space && x.wallIds.includes(other.edge!))
      if (!s) return false
      const [a, b] = ends(o, space), [c, d] = ends(other, s)
      const length = Math.hypot(b.x - a.x, b.y - a.y), along = (q: Point) => ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / length
      const off = (q: Point) => Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) / length
      const shared = Math.min(length, Math.max(along(c), along(d))) - Math.max(0, Math.min(along(c), along(d)))
      return off(c) <= MAX_GAP && off(d) <= MAX_GAP && shared > Math.min(o.width, other.width) / 2
    })
    for (const d of p.doors) if (twice(d, plan.doors)) warnings.push(`${d.name ?? 'Door'} was drawn on both sides of a shared wall; one is kept.`); else plan.doors.push(d)
    for (const w of p.windows) if (twice(w, plan.windows)) warnings.push(`${w.name ?? 'Window'} was drawn on both sides of a shared wall; one is kept.`); else plan.windows.push(w)
    plan.furniture.push(...p.furniture.map(f => ({ ...f, ...move(f) })))
    skipped.push(...p.skipped)
    warnings.push(...p.warnings)
    plan.area += p.area; plan.confirmed += p.confirmed; plan.estimated += p.estimated
  }
  const unusable = issues.filter(i => i.blocking)
  if (unusable.length) return fail(unusable.map(i => i.reason).join(' '))
  const walls = planWalls(plan.spaces, thickness)
  plan.walls = walls.length
  plan.internalWalls = walls.filter(w => w.spaces.length > 1).length
  return { ok: true, plan, issues, single }
}
