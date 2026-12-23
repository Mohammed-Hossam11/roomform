import { catalog, newDoor, newFurniture, newWindow, ROOM_LIMITS, type Door, type Furniture, type FurnitureKind, type WindowSpec } from '../model'
import { collides, fitOpenings, inside } from '../geometry'
import { boundaryIssue, boundaryStats, readBoundary, type Boundary } from '../roomBoundary'
import { areaOf, bboxOf, corners, outlineOf, tidyPt, type Doc, type Entity, type Opening, type Point, type Poly, type Rect, type Text, type Wardrobe } from './model'

export type Mapping = FurnitureKind | 'column' | 'countertop' | 'wall' | 'opening' | 'ignore'
export type ConversionOptions = {
  ceiling?: number; thickness?: number; furniture?: boolean; doors?: boolean; windows?: boolean
  columns?: boolean; other?: boolean; mapping?: Record<string, Mapping>; heights?: Record<string, number>
}
export type RoomPlan = {
  room: Rect | Poly; boundary: Boundary; name: string; width: number; depth: number; ceiling: number
  area: number; perimeter: number; doors: Door[]; windows: WindowSpec[]; furniture: Furniture[]; annotations: Text[]
  skipped: string[]; warnings: string[]; confirmed: number; estimated: number
}
type Closure = { dx: number; dy: number; conflicts: number[]; proposal?: { edges: { index: number; cm: number }[]; doc: Doc } }
export type Convertible = { ok: true; plan: RoomPlan } | { ok: false; reason: string; closure?: Closure }

const RECT_EDGES = { top: 0, right: 1, bottom: 2, left: 3 }
const lengthTolerance = .101
const isOpening = (e: Entity): e is Opening => e.kind === 'door' || e.kind === 'window'
export function roomCandidates(doc:Doc) {
  const marked=doc.entities.filter((e):e is Rect|Poly=>e.role==='room'&&(e.kind==='rect'||e.kind==='poly'))
  return marked.length?marked:doc.entities.filter((e):e is Rect|Poly=>e.role==='custom'&&(e.kind==='rect'||e.kind==='poly'&&e.closed))
}
export const furnitureCandidates = (doc: Doc) => doc.entities.filter(e => (e.role === 'furniture' || e.role === 'custom' || e.role === 'wall') && !e.parent && !isOpening(e) && e.kind !== 'text')
export function mappingFor(e: Entity): Mapping {
  const n = e.name.toLowerCase().replace(/\s+\d+$/, '').trim()
  if (e.kind === 'wardrobe' || /wardrobe|closet/.test(n)) return 'wardrobe'
  if (/column|pillar/.test(n)) return 'column'
  if (/countertop|worktop/.test(n)) return 'countertop'
  if (/side table|nightstand|bedside/.test(n)) return 'bedside'
  if (/desk/.test(n)) return 'desk'
  if (/bed/.test(n)) return 'bed'
  if (/chair/.test(n)) return 'chair'
  if (/sofa|couch/.test(n)) return 'sofa'
  if (/table/.test(n)) return 'rattan-table'
  const preset = catalog.find(c => c.name.toLowerCase() === n)
  return preset?.kind ?? 'custom'
}
export function defaultHeight(e: Entity, mapping: Mapping, ceiling: number) {
  if (mapping === 'column' || mapping === 'wall') return ceiling
  return 'h' in e && e.h ? e.h : mapping === 'countertop' ? 90 : catalog.find(c => c.kind === mapping)?.height ?? 80
}
/** Compare the measured vectors against the drawn headings, with 1 mm tolerance.
 * Try one estimated edge per axis without rewriting the recorded readings. */
export function checkClosure(doc: Doc, room: Poly): Closure {
  const vectors = room.pts.map((p, i) => {
    const q = room.pts[(i + 1) % room.pts.length], x = q.x - p.x, y = q.y - p.y, len = Math.hypot(x, y)
    return { x: x / len, y: y / len, len, cm: (room.pendingReadings?.[i]?.mm ?? room.me[i]?.mm ?? len * 10) / 10 }
  })
  const dx = vectors.reduce((s, v) => s + v.x * v.cm, 0), dy = vectors.reduce((s, v) => s + v.y * v.cm, 0)
  const conflicts = vectors.flatMap((v, i) => Math.abs(v.cm - v.len) > lengthTolerance ? [i] : [])
  const result: Closure = { dx, dy, conflicts }
  if (!conflicts.length || room.locked || vectors.some((v,i) => room.me[i] && Math.abs(v.cm - room.me[i]!.mm/10) > lengthTolerance) || vectors.some(v => Math.min(Math.abs(v.x), Math.abs(v.y)) > 1e-6)) return result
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
  const closure = target.kind === 'poly' ? checkClosure(doc, target) : undefined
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
    if (!inside(f, { room })) { skipped.push(`${e.name} (footprint outside the usable floor)`); continue }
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
