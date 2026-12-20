import { shoelace } from './model'
/**
 * Pure document operations: every measurement entry, move and delete goes through here, so the UI never edits
 * geometry directly and every rule (what moves, what is fixed, what conflicts) is unit-testable.
 */
import { resize, conflicts as polyConflicts, outline, type Edge } from '../draftGeometry'
import {
  areaOf, byId, corners, cmToMm, meas, mmToCm, outlineOf, perimeterOf, tidy, tidyPt, uid,
  type Anchor, type Dim, type Doc, type Entity, type Meas, type Opening, type Point, type Poly, type Rect, type Wardrobe, type WallSide,
} from './model'

const rad = (d: number) => d * Math.PI / 180
const unit = (rot: number): [Point, Point] => [{ x: Math.cos(rad(rot)), y: Math.sin(rad(rot)) }, { x: -Math.sin(rad(rot)), y: Math.cos(rad(rot)) }]
export type Result = { ok: true; doc: Doc; note?: string } | { ok: false; message: string; ids: string[]; unlock?: { entity: string; edges?: number[] } }
const fail = (message: string, ids: string[] = [], unlock?: { entity: string; edges?: number[] }): Result => ({ ok: false, message, ids, unlock })
const ok = (doc: Doc, note?: string): Result => ({ ok: true, doc: { ...doc, updated: Date.now() }, note })
const replace = (doc: Doc, e: Entity): Doc => ({ ...doc, entities: doc.entities.map(x => x.id === e.id ? e : x) })
const mm1 = (cm: number) => Math.round(cm * 10)

/* ---------- walls and openings ---------- */
export type Wall = { a: Point; b: Point; length: number; normal: Point }
/** The wall a door/window sits in. Offsets run from the wall start: left for top/bottom walls, top for left/right walls. */
export function wallOf(doc: Doc, op: Opening): Wall | null {
  const host = byId(doc, op.host)
  if (!host) return null
  if ((host.kind === 'rect' || host.kind === 'wardrobe') && typeof op.side === 'string') {
    const [c0, c1, c2, c3] = corners(host), [ux, uy] = unit(host.rot)
    const w = ({ top: [c0, c1, host.w, uy], bottom: [c3, c2, host.w, { x: -uy.x, y: -uy.y }], left: [c0, c3, host.d, ux], right: [c1, c2, host.d, { x: -ux.x, y: -ux.y }] } as Record<WallSide, [Point, Point, number, Point]>)[op.side]
    return { a: w[0], b: w[1], length: w[2], normal: w[3] }
  }
  if (host.kind === 'poly' && typeof op.side === 'number') {
    const n = host.pts.length, a = host.pts[op.side], b = host.pts[(op.side + 1) % n]
    if (!a || !b) return null
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const sign = host.closed ? Math.sign(shoelace(host.pts)) || 1 : 1
    return { a, b, length: len, normal: { x: -sign * (b.y - a.y) / len, y: sign * (b.x - a.x) / len } }
  }
  return null
}
export const openingRemain = (doc: Doc, op: Opening) => { const w = wallOf(doc, op); return w ? tidy(w.length - op.offset - op.width) : 0 }
export function openingGeometry(doc: Doc, op: Opening) {
  const w = wallOf(doc, op); if (!w) return null
  const d = { x: (w.b.x - w.a.x) / w.length, y: (w.b.y - w.a.y) / w.length }
  return { a: tidyPt({ x: w.a.x + d.x * op.offset, y: w.a.y + d.y * op.offset }), b: tidyPt({ x: w.a.x + d.x * (op.offset + op.width), y: w.a.y + d.y * (op.offset + op.width) }), normal: w.normal, dir: d }
}
export function validateOpening(doc: Doc, op: Opening): string | null {
  const w = wallOf(doc, op)
  if (!w) return 'The door or window has no wall to sit in.'
  if (op.width < 10) return 'The opening is too narrow (minimum 10 cm).'
  if (op.offset < -1e-6 || op.offset + op.width > w.length + 1e-6) return `It does not fit: the wall is ${tidy(w.length)} cm long and the opening needs ${tidy(op.offset + op.width)} cm.`
  const host = byId(doc, op.host)
  if (host && 'h' in host && host.h && op.sill + op.height > host.h + 1e-6) return `It is taller than the room (${host.h} cm).`
  for (const o of doc.entities) {
    if ((o.kind === 'door' || o.kind === 'window') && o.id !== op.id && o.host === op.host && o.side === op.side && op.offset < o.offset + o.width - 1e-6 && o.offset < op.offset + op.width - 1e-6)
      return `It overlaps ${o.name}.`
  }
  return null
}
export function addOpening(doc: Doc, op: Opening): Result {
  const bad = validateOpening(doc, op)
  return bad ? fail(bad, [op.id]) : ok({ ...doc, entities: [...doc.entities, op] })
}

/* ---------- measurable values ---------- */
export type Target =
  | { kind: 'rectW' | 'rectD' | 'wardW' | 'wardD' | 'wardH' | 'wardUpper' | 'circR' | 'circD'; id: string }
  | { kind: 'polyEdge'; id: string; index: number }
  | { kind: 'opOffset' | 'opWidth' | 'opRemain' | 'opHeight' | 'opSill'; id: string }
  | { kind: 'dim'; id: string }
  | { kind: 'cutout'; id: string; side: 'left' | 'right' | 'front' | 'rear' }
export type Status = 'confirmed' | 'estimated' | 'derived' | 'conflict'
export type Measurable = { key: string; target: Target; entity: string; label: string; cm: number; status: Status; mm: number | null }
const cm1 = (v: number) => tidy(v)
export function measurables(doc: Doc): Measurable[] {
  const out: Measurable[] = []
  const push = (target: Target, entity: Entity, label: string, cm: number, m: Meas | null | undefined) => out.push({ key: JSON.stringify(target), target, entity: entity.id, label: `${entity.name} â€” ${label}`, cm: cm1(cm), status: m ? 'confirmed' : 'estimated', mm: m ? m.mm : null })
  for (const e of doc.entities) {
    if (e.kind === 'rect') { push({ kind: 'rectW', id: e.id }, e, 'width', e.w, e.mw); push({ kind: 'rectD', id: e.id }, e, 'depth', e.d, e.md) }
    else if (e.kind === 'wardrobe') { push({ kind: 'wardW', id: e.id }, e, 'width', e.w, e.mw); push({ kind: 'wardD', id: e.id }, e, 'depth', e.d, e.md); push({ kind: 'wardH', id: e.id }, e, 'height', e.h, e.mh); push({ kind: 'wardUpper', id: e.id }, e, 'upper storage height', e.upperH, e.mu) }
    else if (e.kind === 'circle' || e.kind==='arc') { push({ kind: 'circR', id: e.id }, e, 'radius', e.r, e.mr);push({kind:'circD',id:e.id},e,'diameter',e.r*2,e.mr?{...e.mr,mm:e.mr.mm*2}:null) }
    else if (e.kind === 'poly') e.pts.forEach((p, i) => { if (!e.closed && i === e.pts.length - 1) return; const q = e.pts[(i + 1) % e.pts.length]; push({ kind: 'polyEdge', id: e.id, index: i }, e, `edge ${i + 1}`, Math.hypot(q.x - p.x, q.y - p.y), e.me[i]) })
    else if (e.kind === 'door' || e.kind === 'window') { push({ kind: 'opOffset', id: e.id }, e, 'distance from corner', e.offset, e.mo); push({ kind: 'opWidth', id: e.id }, e, 'width', e.width, e.mwid);push({kind:'opHeight',id:e.id},e,'height',e.height,null);push({kind:'opRemain',id:e.id},e,'remaining wall',openingRemain(doc,e),null);if(e.kind==='window')push({kind:'opSill',id:e.id},e,'sill height',e.sill,null) }
  }
  for (const e of doc.entities) {
    const off = e.role === 'cutout' && e.parent ? cutoutOffsets(doc, e) : null
    if (off) for (const side of ['left', 'right', 'rear', 'front'] as const) { const m = e.co?.[side]; out.push({ key: JSON.stringify({ kind: 'cutout', id: e.id, side }), target: { kind: 'cutout', id: e.id, side }, entity: e.id, label: `${e.name} â€” ${side} offset`, cm: cm1(off[side]), status: cutoutStatus(e, side), mm: m ? m.mm : null }) }
  }
  for (const d of doc.dims) { const v = evalDim(doc, d); if (v) out.push({ key: JSON.stringify({ kind: 'dim', id: d.id }), target: { kind: 'dim', id: d.id }, entity: d.a.id, label: d.label ?? 'Distance', cm: cm1(v.value), status: dimStatus(d, v.value), mm: d.meas ? d.meas.mm : null }) }
  return out
}
const OPPOSITE = { left: 'right', right: 'left', front: 'rear', rear: 'front' } as const
export const cutoutStatus = (e: Entity, side: keyof typeof OPPOSITE): Status => e.co?.[side] ? 'confirmed' : e.co?.[OPPOSITE[side]] ? 'derived' : 'estimated'
export const dimStatus = (d: Dim, valueCm: number): Status => !d.meas ? 'estimated' : Math.abs(mm1(valueCm) - d.meas.mm) <= 1 ? 'confirmed' : 'conflict'

/* ---------- dimensions between anchors ---------- */
export function anchorPoint(doc: Doc, a: Anchor): Point | null {
  const e = byId(doc, a.id); if (!e) return null
  if (typeof a.at === 'object' && 'point' in a.at) return a.at.point
  const pts = e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' ? e.pts : e.kind === 'circle' || e.kind === 'arc' ? null : null
  if (e.kind === 'circle' || e.kind === 'arc') return e.c
  if (!pts) return null
  if (a.at === 'center') return tidyPt({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length })
  if (typeof a.at === 'string') return pts[Number(a.at[1])] ?? null
  if ('vertex' in a.at) return pts[a.at.vertex] ?? null
  const p = pts[a.at.edge], q = pts[(a.at.edge + 1) % pts.length]
  return p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null
}
function edgeNormal(doc: Doc, a: Anchor): Point | null {
  const e = byId(doc, a.id); if (!e || typeof a.at !== 'object' || !('edge' in a.at)) return null
  const pts = e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' ? e.pts : null
  if (!pts) return null
  const p = pts[a.at.edge], q = pts[(a.at.edge + 1) % pts.length], l = Math.hypot(q.x - p.x, q.y - p.y) || 1
  return { x: -(q.y - p.y) / l, y: (q.x - p.x) / l }
}
export function evalDim(doc: Doc, d: Dim) {
  const pa = anchorPoint(doc, d.a), pb = anchorPoint(doc, d.b)
  if (!pa || !pb) return null
  const dx = pb.x - pa.x, dy = pb.y - pa.y
  let value = Math.hypot(dx, dy), axis: Point = value ? { x: dx / value, y: dy / value } : { x: 1, y: 0 }
  if (d.mode === 'h') { value = Math.abs(dx); axis = { x: Math.sign(dx) || 1, y: 0 } }
  else if (d.mode === 'v') { value = Math.abs(dy); axis = { x: 0, y: Math.sign(dy) || 1 } }
  else if (d.mode === 'perp') { const n = edgeNormal(doc, d.b) ?? edgeNormal(doc, d.a); if (n) { const s = dx * n.x + dy * n.y; value = Math.abs(s); axis = { x: n.x * (Math.sign(s) || 1), y: n.y * (Math.sign(s) || 1) } } }
  const projected = d.mode === 'dist' ? pb : { x: pa.x + axis.x * value, y: pa.y + axis.y * value }
  return { pa, pb, projected, value: tidy(value), axis }
}
/** Distance for two rectangle-like entities facing each other along a wall normal: the clear gap, ready to be pinned as a Dim. */
export function gapDim(_doc: Doc, aId: string, aEdge: number, bId: string, bEdge: number, moves: 'a' | 'b' = 'a'): Dim {
  return { id: uid(), a: { id: aId, at: { edge: aEdge } }, b: { id: bId, at: { edge: bEdge } }, mode: 'perp', moves, label: 'Gap' }
}
export function translate(e: Entity, dx: number, dy: number): Entity {
  const mv = (p: Point) => tidyPt({ x: p.x + dx, y: p.y + dy })
  switch (e.kind) {
    case 'rect': case 'wardrobe': return { ...e, x: tidy(e.x + dx), y: tidy(e.y + dy) }
    case 'poly': return { ...e, pts: e.pts.map(mv), fillets:e.fillets?.map(f=>({...f,center:mv(f.center)})) }
    case 'free': return { ...e, pts: e.pts.map(mv) }
    case 'circle': case 'arc': return { ...e, c: mv(e.c) }
    case 'text': return { ...e, at: mv(e.at) }
    default: return e
  }
}
/** Entities that travel with `id` when it moves: cutouts hosted on it. (Doors and windows ride their wall by reference.) */
export const family = (doc: Doc, id: string): Entity[] => doc.entities.filter(e => e.id === id || e.parent === id || e.group && e.group === byId(doc, id)?.group)
export function moveEntities(doc: Doc, ids: string[], dx: number, dy: number): Doc {
  const all = new Set(ids.flatMap(i => family(doc, i).map(e => e.id)))
  return { ...doc, updated: Date.now(), entities: doc.entities.map(e => all.has(e.id) && !e.locked ? (e.co && !all.has(e.parent ?? '') ? { ...translate(e, dx, dy), co: undefined } as Entity : translate(e, dx, dy)) : e) }
}
/** Edit a pinned distance: only `dim.moves` travels (with its cutouts); the other entity and every size stay put. */
export function setDim(doc: Doc, dimId: string, mm: number): Result {
  const d = doc.dims.find(x => x.id === dimId); if (!d) return fail('That distance no longer exists.')
  const v = evalDim(doc, d); if (!v) return fail('One of the measured objects was deleted.', [d.a.id, d.b.id])
  if (d.a.id===d.b.id) return fail('Change the source geometry to update this dimension.',[d.a.id])
  const mover = byId(doc, d.moves === 'a' ? d.a.id : d.b.id)!, fixed = byId(doc, d.moves === 'a' ? d.b.id : d.a.id)!
  if (mover.locked) return fail(`${mover.name} is locked. Unlock it to move it, or pin the other object instead.`, [mover.id])
  const delta = mmToCm(mm) - v.value, s = d.moves === 'a' ? -1 : 1   // moving `a` away from `b` is the reverse of axis
  const doc2 = moveEntities(doc, [mover.id], v.axis.x * delta * s, v.axis.y * delta * s)
  const d2 = { ...d, meas: meas(mm, 'cm') }
  const after = evalDim(doc2, d2)
  if (!after || Math.abs(after.value - mmToCm(mm)) > 0.05) return fail('That distance cannot be reached along this direction.', [d.a.id, d.b.id])
  const bad = doc2.entities.find(e => (e.kind === 'door' || e.kind === 'window') && validateOpening(doc2, e))
  if (bad) return fail(`Moving ${mover.name} would break ${bad.name}.`, [bad.id])
  void fixed
  return ok({ ...doc2, dims: doc2.dims.map(x => x.id === d.id ? d2 : x) }, `${mover.name} moved. ${fixed.name} and all sizes are unchanged.`)
}
/** Which dims no longer match the value that was confirmed for them (e.g. a neighbour moved). */
export const conflictingDims = (doc: Doc) => doc.dims.filter(d => { const v = evalDim(doc, d); return v && dimStatus(d, v.value) === 'conflict' })

/* ---------- applying a typed measurement ---------- */
const edgesOf = (p: Poly, skip = -1): Edge[] => p.pts.map((a, i) => ({ a, b: p.pts[(i + 1) % p.pts.length], locked: i !== skip && !!p.me[i] })).slice(0, p.closed ? p.pts.length : p.pts.length - 1)
function rebuildPoly(p: Poly, edges: Edge[]): Poly {
  const pts = p.pts.map((_, i) => i < edges.length ? edges[i].a : edges[edges.length - 1].b)
  return { ...p, pts: pts.map(tidyPt) }
}

/* ---------- rectilinear outlines: slide the side that moves, never skew the shape ---------- */
const axisAligned = (p: Point, q: Point) => Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6
export const isRectilinear = (p: Poly) => p.closed && p.pts.length >= 4 && p.pts.every((a, i) => axisAligned(a, p.pts[(i + 1) % p.pts.length]))
/**
 * Change edge `index` of a closed rectilinear outline to `cm`. A run of consecutive vertices slides along the edge's direction until it
 * reaches an edge parallel to it; that edge absorbs the change. Either end of the edge can be the one that moves; the choice that leaves
 * confirmed edges alone wins. Returns the new points, or the confirmed edges that stand in the way.
 */
export function slideEdge(p: Poly, index: number, cm: number, unlock = false): { pts: Point[]; changed: number[] } | { blocked: number[] } | null {
  const n = p.pts.length, a = p.pts[index], b = p.pts[(index + 1) % n]
  const len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 1e-9) return null
  const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, delta = cm - len
  if (Math.abs(delta) < 1e-6) return { pts: p.pts, changed: [] }
  const parallel = (i: number) => Math.abs((p.pts[(i + 1) % n].x - p.pts[i].x) * d.y - (p.pts[(i + 1) % n].y - p.pts[i].y) * d.x) < 1e-6
  const attempts: { set: number[]; boundary: number; sign: number }[] = []
  { // forward: b, b+1, ... until the edge leaving the run is parallel
    const set = [(index + 1) % n]
    for (let k = 1; k < n - 1; k++) { const last = set[set.length - 1]; if (parallel(last)) { attempts.push({ set: [...set], boundary: last, sign: 1 }); break } set.push((last + 1) % n) }
  }
  { // backward: a, a-1, ... until the edge entering the run is parallel
    const set = [index]
    for (let k = 1; k < n - 1; k++) { const first = set[set.length - 1], before = (first - 1 + n) % n; if (parallel(before)) { attempts.push({ set: [...set], boundary: before, sign: -1 }); break } set.push(before) }
  }
  const blocked: number[] = []
  for (const at of attempts) {
    if (p.me[at.boundary] && !unlock) { blocked.push(at.boundary); continue }
    const pts = p.pts.map((q, i) => at.set.includes(i) ? { x: q.x + d.x * delta * at.sign, y: q.y + d.y * delta * at.sign } : q).map(tidyPt)
    const q0 = p.pts[at.boundary], q1 = p.pts[(at.boundary + 1) % n], r0 = pts[at.boundary], r1 = pts[(at.boundary + 1) % n]
    const keeps = (r1.x - r0.x) * (q1.x - q0.x) + (r1.y - r0.y) * (q1.y - q0.y) > 1e-9 && Math.hypot(r1.x - r0.x, r1.y - r0.y) >= 1
    if (!keeps || !isSimplePolygonLocal(pts)) continue
    return { pts, changed: [at.boundary] }
  }
  return blocked.length ? { blocked } : null
}
const isSimplePolygonLocal = (pts: Point[]) => {
  const n = pts.length
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue
    const a = pts[i], b = pts[(i + 1) % n], c = pts[j], d = pts[(j + 1) % n]
    const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b)
    if (o1 * o2 < 0 && o3 * o4 < 0) return false
    const on = (p: Point, q: Point, r: Point) => Math.abs(o(p, q, r)) < 1e-9 && Math.min(p.x, q.x) - 1e-9 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-9 && Math.min(p.y, q.y) - 1e-9 <= r.y && r.y <= Math.max(p.y, q.y) + 1e-9
    if (on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return false
  }
  return true
}
export function setMeasurement(doc: Doc, t: Target, mm: number, o: { unlock?: boolean; unit?: Meas['unit'] } = {}): Result {
  const cm = mmToCm(mm), m = meas(mm, o.unit ?? 'cm')
  if (!(mm >= (['opOffset','opRemain','opSill','cutout','dim'].includes(t.kind) ? 0 : 1)) || mm > 1_000_000) return fail('Enter a length from 1 mm to 1 km.')
  if (t.kind === 'dim') return setDim(doc, t.id, mm)
  const e = byId(doc, t.id); if (!e) return fail('That object no longer exists.')
  if (e.locked) return fail(`${e.name} is locked. Unlock it to change its size.`, [e.id])
  const hostedFail = (next: Doc) => {
    const bad = next.entities.find(x => (x.kind === 'door' || x.kind === 'window') && x.host === e.id && validateOpening(next, x))
    return bad ? fail(`${bad.name} would no longer fit in the wall. Move or narrow it first.`, [bad.id]) : null
  }
  switch (t.kind) {
    case 'rectW': case 'rectD': {
      if (e.kind !== 'rect') return fail('Not a rectangle.')
      const next = replace(doc, t.kind === 'rectW' ? { ...e, w: cm, mw: m } : { ...e, d: cm, md: m })
      return hostedFail(next) ?? ok(next)
    }
    case 'wardW': case 'wardD': case 'wardH': case 'wardUpper': {
      if (e.kind !== 'wardrobe') return fail('Not a wardrobe.')
      if (t.kind === 'wardUpper' && cm >= e.h - 10) return fail('The upper storage must be lower than the wardrobe.', [e.id])
      if (t.kind === 'wardH' && cm <= e.upperH + 10) return fail('The wardrobe must be taller than its upper storage.', [e.id])
      const w: Wardrobe = t.kind === 'wardW' ? { ...e, w: cm, mw: m } : t.kind === 'wardD' ? { ...e, d: cm, md: m } : t.kind === 'wardH' ? { ...e, h: cm, mh: m } : { ...e, upperH: cm, mu: m }
      return ok(replace(doc, w))
    }
    case 'circR': case 'circD': {
      if (e.kind !== 'circle' && e.kind!=='arc') return fail('Select a circle or arc.')
      const r = t.kind === 'circD' ? cm / 2 : cm
      return ok(replace(doc, { ...e, r, mr: t.kind === 'circD' ? meas(Math.round(mm / 2), m.unit) : m }))
    }
    case 'polyEdge': {
      if (e.kind !== 'poly') return fail('Not an outline.')
      if (isRectilinear(e)) {
        const sl = slideEdge(e, t.index, tidy(cm), o.unlock)
        if (!sl) return fail('That length would collapse or cross the shape.', [e.id])
        if ('blocked' in sl) {
          const lens = sl.blocked.map(i => { const q = e.pts[i], r = e.pts[(i + 1) % e.pts.length]; return `${tidy(Math.hypot(r.x - q.x, r.y - q.y))} cm` })
          return fail(`Changing this wall would also change the confirmed ${lens.join(' and ')} wall of ${e.name}. Unlock it to continue.`, [e.id], { entity: e.id, edges: sl.blocked })
        }
        const p3: Poly = { ...e, pts: sl.pts, me: e.me.map((x, i) => i === t.index ? m : sl.changed.includes(i) ? null : x) }
        const reads={...e.pendingReadings};delete reads[t.index]
        const next = replace(doc, {...p3,pendingReadings:reads,fillets:undefined})
        return hostedFail(next) ?? ok(next)
      }
      const edges = edgesOf(e, t.index)
      const free = o.unlock ? edges.map((x, i) => i === t.index ? x : { ...x, locked: false }) : edges
      const list = resize(free, t.index, tidy(cm))
      if (!list) {
        const blocking = polyConflicts(edges, t.index, tidy(cm))
        const lens = blocking.map(i => `${tidy(Math.hypot(edges[i].b.x - edges[i].a.x, edges[i].b.y - edges[i].a.y))} cm`)
        return fail(blocking.length ? `Conflicts with the confirmed ${lens.join(' and ')} edge${blocking.length > 1 ? 's' : ''} of ${e.name}. Opposite walls of a rectangle stay equal.` : 'That length would collapse the shape.', [e.id], blocking.length ? { entity: e.id, edges: blocking } : undefined)
      }
      if (e.closed && outline(list) === null) return fail('That length would make the outline cross itself.', [e.id])
      const p2 = rebuildPoly(e, list)
      p2.me = e.me.map((x, i) => i === t.index ? m : o.unlock && x && Math.abs(Math.hypot(list[i].b.x - list[i].a.x, list[i].b.y - list[i].a.y) - Math.hypot(edges[i].b.x - edges[i].a.x, edges[i].b.y - edges[i].a.y)) > 1e-6 ? null : x)
      const reads={...e.pendingReadings};delete reads[t.index]
      const next = replace(doc, {...p2,pendingReadings:reads,fillets:undefined})
      return hostedFail(next) ?? ok(next)
    }
    case 'opOffset': case 'opWidth': case 'opRemain': case 'opHeight': case 'opSill': {
      if (e.kind !== 'door' && e.kind !== 'window') return fail('Not a door or window.')
      const wall = wallOf(doc, e); if (!wall) return fail('No wall.')
      const next: Opening = t.kind === 'opOffset' ? { ...e, offset: cm, mo: m } : t.kind === 'opWidth' ? { ...e, width: cm, mwid: m }
        : t.kind === 'opRemain' ? { ...e, offset: tidy(wall.length - e.width - cm), mo: meas(cmToMm(wall.length - e.width - cm), m.unit) }
          : t.kind === 'opHeight' ? { ...e, height: cm } : { ...e, sill: cm }
      const bad = validateOpening(doc, next)
      return bad ? fail(bad, [e.id]) : ok(replace(doc, next))
    }
    case 'cutout': return setCutoutOffset(doc, t.id, t.side, cm, m)
  }
}

/* ---------- countertops: cutouts positioned by offsets from the four edges ---------- */
export type Offsets = { left: number; right: number; front: number; rear: number }
/** Offsets of a cutout from the sides of its parent rectangle, in the parent's own frame (front = the +depth side). */
export function cutoutOffsets(doc: Doc, cutout: Entity): Offsets | null {
  const host = cutout.parent ? byId(doc, cutout.parent) : null
  if (!host || (host.kind !== 'rect' && host.kind !== 'wardrobe')) return null
  const [ux, uy] = unit(host.rot)
  const local = (p: Point) => ({ u: (p.x - host.x) * ux.x + (p.y - host.y) * ux.y, v: (p.x - host.x) * uy.x + (p.y - host.y) * uy.y })
  let box: { u0: number; u1: number; v0: number; v1: number }
  if (cutout.kind === 'circle') { const c = local(cutout.c); box = { u0: c.u - cutout.r, u1: c.u + cutout.r, v0: c.v - cutout.r, v1: c.v + cutout.r } }
  else if (cutout.kind === 'rect') { const ps = corners(cutout).map(local); box = { u0: Math.min(...ps.map(p => p.u)), u1: Math.max(...ps.map(p => p.u)), v0: Math.min(...ps.map(p => p.v)), v1: Math.max(...ps.map(p => p.v)) } }
  else return null
  return { left: tidy(box.u0), right: tidy(host.w - box.u1), rear: tidy(box.v0), front: tidy(host.d - box.v1) }
}
export function setCutoutOffset(doc: Doc, id: string, side: keyof Offsets, cm: number, m?: Meas): Result {
  const c = byId(doc, id), cur = c && cutoutOffsets(doc, c)
  if (!c || !cur) return fail('That opening is not placed on a countertop.')
  const host = byId(doc, c.parent!) as Rect | Wardrobe
  const horizontal = side === 'left' || side === 'right'
  const delta = side === 'left' || side === 'rear' ? cm - cur[side] : cur[side] - cm
  const [ux, uy] = unit(host.rot), ax = horizontal ? ux : uy
  const moved = translate(c, ax.x * delta, ax.y * delta)
  const keepAxis = (k: keyof Offsets) => (k === 'left' || k === 'right') !== horizontal
  const co = m ? { ...Object.fromEntries(Object.entries(c.co ?? {}).filter(([k]) => keepAxis(k as keyof Offsets))), [side]: m } : c.co
  const next = replace(doc, { ...moved, co } as Entity)
  const bad = cutoutIssues(next).find(i => i.ids.includes(id))
  return bad ? fail(bad.message, bad.ids) : ok(next)
}
export type Issue = { message: string; ids: string[] }
/** Cutouts outside their countertop, or overlapping each other. */
export function cutoutIssues(doc: Doc): Issue[] {
  const out: Issue[] = [], cuts = doc.entities.filter(e => e.role === 'cutout')
  const box = (e: Entity) => { const o = e.kind === 'circle' ? [{ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r }] : outlineOf(e); return o ? { x0: Math.min(...o.map(p => p.x)), x1: Math.max(...o.map(p => p.x)), y0: Math.min(...o.map(p => p.y)), y1: Math.max(...o.map(p => p.y)) } : null }
  for (const c of cuts) {
    const off = cutoutOffsets(doc, c)
    if (off && Math.min(off.left, off.right, off.front, off.rear) < -1e-6) out.push({ message: `${c.name} sticks out of the countertop.`, ids: [c.id] })
  }
  for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) {
    const a = box(cuts[i]), b = box(cuts[j])
    if (a && b && cuts[i].parent === cuts[j].parent && a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6) out.push({ message: `${cuts[i].name} and ${cuts[j].name} overlap.`, ids: [cuts[i].id, cuts[j].id] })
  }
  return out
}
/** Gross area, cutouts and net area of one countertop (cmÂ²). */
export function netArea(doc: Doc, hostId: string) {
  const host = byId(doc, hostId), gross = host ? areaOf(host) ?? 0 : 0
  const cut = doc.entities.filter(e => e.parent === hostId && e.role === 'cutout').reduce((s, e) => s + (areaOf(e) ?? 0), 0)
  return { gross, cut, net: gross - cut }
}

/* ---------- selection operations ---------- */
export function deleteEntities(doc: Doc, ids: string[]): Doc {
  const gone = new Set(ids)
  for (let grew = true; grew;) { grew = false; for (const e of doc.entities) if (!gone.has(e.id) && ((e.parent && gone.has(e.parent)) || ((e.kind === 'door' || e.kind === 'window') && gone.has(e.host)))) { gone.add(e.id); grew = true } }
  return { ...doc, updated: Date.now(), entities: doc.entities.filter(e => !gone.has(e.id)), dims: doc.dims.filter(d => !gone.has(d.a.id) && !gone.has(d.b.id)), angles:doc.angles?.filter(d=>!gone.has(d.a.id)&&!gone.has(d.b.id)),constraints:doc.constraints?.filter(d=>!gone.has(d.a.id)&&(!d.b||!gone.has(d.b.id))) }
}
export function duplicateEntities(doc: Doc, ids: string[], dx = 20, dy = 20): { doc: Doc; ids: string[] } {
  const src = doc.entities.filter(e => ids.includes(e.id) || (e.parent && ids.includes(e.parent)))
  const map = new Map(src.map(e => [e.id, uid()]))
  const copies = src.map(e => ({ ...translate(e, dx, dy), id: map.get(e.id)!, parent: e.parent ? map.get(e.parent) ?? e.parent : undefined, name: ids.includes(e.id) ? e.name + ' copy' : e.name }) as Entity)
  return { doc: { ...doc, updated: Date.now(), entities: [...doc.entities, ...copies] }, ids: copies.filter(c => ids.some(i => map.get(i) === c.id)).map(c => c.id) }
}
const centerOf = (e: Entity): Point => { const o = outlineOf(e) ?? (e.kind === 'free' ? e.pts : [{ x: 0, y: 0 }]); return { x: o.reduce((s, p) => s + p.x, 0) / o.length, y: o.reduce((s, p) => s + p.y, 0) / o.length } }
export function rotateEntity(doc: Doc, id: string, deg: number, pivot?: Point): Result {
  const e = byId(doc, id); if (!e) return fail('Nothing selected.')
  if (e.locked) return fail(`${e.name} is locked.`, [id])
  const c = pivot ?? centerOf(e), rot = (p: Point) => tidyPt({ x: c.x + (p.x - c.x) * Math.cos(rad(deg)) - (p.y - c.y) * Math.sin(rad(deg)), y: c.y + (p.x - c.x) * Math.sin(rad(deg)) + (p.y - c.y) * Math.cos(rad(deg)) })
  let n: Entity = e
  if (e.kind === 'rect' || e.kind === 'wardrobe') { const o = rot({ x: e.x, y: e.y }); n = { ...e, x: o.x, y: o.y, rot: tidy(((e.rot + deg) % 360 + 360) % 360) } }
  else if (e.kind === 'poly') n = {...e,pts:e.pts.map(rot),fillets:e.fillets?.map(f=>({...f,center:rot(f.center)}))}
  else if (e.kind === 'free') n = { ...e, pts: e.pts.map(rot) }
  else if (e.kind === 'circle') n = { ...e, c: rot(e.c) }
  else if(e.kind==='arc')n={...e,c:rot(e.c),a0:(e.a0+deg+360)%360,a1:(e.a1+deg+360)%360}
  else if (e.kind === 'text') n = { ...e, at: rot(e.at), rotation:(e.rotation??0)+deg }
  const doc2 = replace(doc, n)
  const turn = (k: Entity): Entity => k.kind === 'rect' ? { ...k, ...rot({ x: k.x, y: k.y }), rot: tidy(((k.rot + deg) % 360 + 360) % 360) } : k.kind === 'circle' ? { ...k, c: rot(k.c) } : k
  return ok({ ...doc2, entities: doc2.entities.map(k => k.parent === id ? turn(k) : k) })
}
export function mirrorEntity(doc: Doc, id: string, axis: 'h' | 'v'): Result {
  const e = byId(doc, id); if (!e) return fail('Nothing selected.')
  if(doc.entities.some(o=>(o.kind==='door'||o.kind==='window')&&o.host===id))return fail('Remove hosted openings before mirroring this outline.',[id])
  const c = centerOf(e), f = (p: Point) => tidyPt(axis === 'h' ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y })
  if (e.kind === 'poly') {
    const pts = e.pts.map(f).reverse(), me = [...e.me].reverse()
    return ok(replace(doc, { ...e, pts, me: e.closed ? [me[me.length - 1], ...me.slice(0, -1)] : me.slice(1).concat(null) }))
  }
  if (e.kind === 'free') return ok(replace(doc, { ...e, pts: e.pts.map(f) }))
  if (e.kind === 'circle') return ok(replace(doc, { ...e, c: f(e.c) }))
  if (e.kind === 'rect' || e.kind === 'wardrobe') {   // a rectangle is its own mirror image: reflect its position and orientation
    const cs = corners(e).map(f), o = cs[axis === 'h' ? 1 : 3]
    const rot = axis === 'h' ? (180 - e.rot + 360) % 360 : (360 - e.rot) % 360
    return ok(replace(doc, { ...e, x: o.x, y: o.y, rot: tidy(rot) }))
  }
  return ok(doc)
}
export function setRole(doc: Doc, id: string, role: Entity['role'], parent?: string): Doc {
  return { ...doc, updated: Date.now(), entities: doc.entities.map(e => e.id === id ? { ...e, role, parent } as Entity : e) }
}

/* ---------- summaries ---------- */
export type RoomSummary = { id: string; name: string; area: number; perimeter: number; volume?: number }
export function roomSummaries(doc: Doc): { rooms: RoomSummary[]; combined: number; overlap: boolean } {
  const rooms = doc.entities.filter(e => e.role === 'room' && outlineOf(e))
  const sums = rooms.map(r => ({ id: r.id, name: r.name, area: areaOf(r) ?? 0, perimeter: perimeterOf(r) ?? 0, volume: 'h' in r && r.h ? (areaOf(r) ?? 0) * r.h : undefined }))
  const combined = unionArea(rooms.map(r => outlineOf(r)!))
  return { rooms: sums, combined, overlap: combined < sums.reduce((s, r) => s + r.area, 0) - 1e-6 }
}
/** Union area of simple polygons, exact for axis-aligned outlines (slab sweep); other outlines use a 1 cm raster. */
export function unionArea(polys: Point[][]): number {
  if (!polys.length) return 0
  const rectilinear = polys.every(p => p.every((a, i) => { const b = p[(i + 1) % p.length]; return Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6 }))
  if (rectilinear) {
    const xs = [...new Set(polys.flatMap(p => p.map(a => tidy(a.x))))].sort((a, b) => a - b)
    let area = 0
    for (let i = 0; i + 1 < xs.length; i++) {
      const mid = (xs[i] + xs[i + 1]) / 2, spans: [number, number][] = []
      for (const p of polys) {
        const ys: number[] = []
        p.forEach((a, k) => { const b = p[(k + 1) % p.length]; if (Math.abs(a.y - b.y) < 1e-6 && Math.min(a.x, b.x) < mid && Math.max(a.x, b.x) > mid) ys.push(a.y) })
        ys.sort((a, b) => a - b)
        for (let k = 0; k + 1 < ys.length; k += 2) spans.push([ys[k], ys[k + 1]])
      }
      spans.sort((a, b) => a[0] - b[0])
      let len = 0, end = -Infinity
      for (const [s, e] of spans) { const from = Math.max(s, end); if (e > from) len += e - from; end = Math.max(end, e) }
      area += len * (xs[i + 1] - xs[i])
    }
    return tidy(area)
  }
  const all = polys.flat(), x0 = Math.floor(Math.min(...all.map(p => p.x))), x1 = Math.ceil(Math.max(...all.map(p => p.x))), y0 = Math.floor(Math.min(...all.map(p => p.y))), y1 = Math.ceil(Math.max(...all.map(p => p.y)))
  const inside = (q: Point, p: Point[]) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > q.y) !== (p[j].y > q.y) && q.x < (p[j].x - p[i].x) * (q.y - p[i].y) / (p[j].y - p[i].y) + p[i].x) c = !c; return c }
  let n = 0
  for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) if (polys.some(p => inside({ x: x + .5, y: y + .5 }, p))) n++
  return n
}

/* ---------- placing doors and windows by tapping a wall ---------- */
const SIDES: WallSide[] = ['top', 'right', 'bottom', 'left']
/** Which wall of `host` a tap on edge `edgeIndex` is, and the distance from that wall's start (cm) to the tapped spot. */
export function wallHit(doc: Doc, hostId: string, edgeIndex: number, p: Point): { side: WallSide | number; offset: number; length: number } | null {
  const host = byId(doc, hostId); if (!host) return null
  const side: WallSide | number = host.kind === 'rect' || host.kind === 'wardrobe' ? SIDES[edgeIndex] : edgeIndex
  if (side === undefined) return null
  const probe = { kind: 'door', id: 'probe', name: '', role: 'opening', host: hostId, side, offset: 0, width: 0, height: 0, sill: 0, hinge: 'start', swing: 'in' } as Opening
  const w = wallOf(doc, probe); if (!w) return null
  const dx = (w.b.x - w.a.x) / w.length, dy = (w.b.y - w.a.y) / w.length
  return { side, offset: tidy(Math.max(0, Math.min(w.length, (p.x - w.a.x) * dx + (p.y - w.a.y) * dy))), length: w.length }
}
export function newOpening(kind: 'door' | 'window', hostId: string, side: WallSide | number, offset: number, wallLength: number, roomH = 280, existing = 0): Opening {
  const width = Math.min(kind === 'door' ? 90 : 120, Math.max(20, wallLength - 10))
  return { kind, id: uid(), name: `${kind === 'door' ? 'Door' : 'Window'} ${existing + 1}`, role: 'opening', host: hostId, side, offset: tidy(Math.max(0, Math.min(wallLength - width, offset - width / 2))), width, height: kind === 'door' ? Math.min(210, roomH - 10) : 125, sill: kind === 'door' ? 0 : 85, hinge: 'start', swing: 'in' }
}
