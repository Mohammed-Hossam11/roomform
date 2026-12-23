/**
 * RoomForm Draft v2 document model.
 *
 * Units: every coordinate and length in a document is in CENTIMETRES (1 unit = 1 cm, like the rest of RoomForm;
 * 3D uses m = cm / 100). A physically *confirmed* measurement is additionally stored as an integer number of
 * millimetres (`Meas`) together with the unit it was typed in, so that 3.240 m, 324 cm and 3240 mm are the same
 * value, bit for bit, and nothing ever depends on float multiplication.
 */
export type Point = { x: number; y: number }
export type Unit = 'mm' | 'cm' | 'm'
export type Meas = { mm: number; unit: Unit; at: number }              // confirmed by a physical measurement
export type Role = 'room' | 'wall' | 'furniture' | 'opening' | 'cutout' | 'reference' | 'annotation' | 'custom'
export type ProjectType = 'room' | 'house' | 'furniture' | 'wardrobe' | 'kitchen' | 'countertop' | 'free'
export type WallSide = 'top' | 'right' | 'bottom' | 'left'

type Base = { id: string; name: string; role: Role; locked?: boolean; group?: string; parent?: string; notes?: string; /** confirmed offsets of a cutout from its countertop's sides */ co?: Partial<Record<'left' | 'right' | 'front' | 'rear', Meas>> }
/** `x,y` is corner 0; the rectangle extends `w` along rotation `rot` (degrees, clockwise on screen) and `d` perpendicular. */
export type Rect = Base & { kind: 'rect'; x: number; y: number; w: number; d: number; rot: number; h?: number; mw?: Meas | null; md?: Meas | null }
/** Edge i runs pts[i] -> pts[(i+1) % n] when closed. `me[i]` is the confirmed length of edge i. */
export type Poly = Base & { kind: 'poly'; pts: Point[]; closed: boolean; me: (Meas | null)[]; h?: number; thickness?: number; pendingReadings?: Record<number, Meas>; /** entered wall headings in degrees, for slanted walls */ angles?: Record<number, number>; fillets?: { center: Point; radius: number; segments: number[] }[] }
export type Circle = Base & { kind: 'circle'; c: Point; r: number; mr?: Meas | null; h?: number }
export type Arc = Base & { kind: 'arc'; c: Point; r: number; a0: number; a1: number; mr?: Meas | null }   // degrees, a0 -> a1 clockwise
export type Text = Base & { kind: 'text'; at: Point; text: string; size: number; color?: string; bold?: boolean; align?: 'start' | 'middle' | 'end'; rotation?: number }
export type Freehand = Base & { kind: 'free'; pts: Point[]; width: number }
/** A door or window sitting in a wall of a room (Rect wall side, or Poly edge index). `offset` runs from the wall's start. */
export type Opening = Base & {
  kind: 'door' | 'window'; host: string; side: WallSide | number
  offset: number; width: number; height: number; sill: number
  hinge: 'start' | 'end'; swing: 'in' | 'out'; sliding?: boolean; mo?: Meas | null; mwid?: Meas | null
}
/** One parametric wardrobe: top, front and side views are all rendered from these numbers. */
export type Wardrobe = Base & {
  kind: 'wardrobe'; x: number; y: number; rot: number; w: number; d: number; h: number
  compartments?: { width: number; shelves: number; drawers: number; hanging: boolean }[]
  upperH: number; upperDoors: number; lowerDoors: number; panel: number; shelves: number; drawers: number
  mw?: Meas | null; md?: Meas | null; mh?: Meas | null; mu?: Meas | null
}
export type Entity = Rect | Poly | Circle | Arc | Text | Freehand | Opening | Wardrobe
export type Anchor = { id: string; at: 'v0' | 'v1' | 'v2' | 'v3' | 'center' | { edge: number } | { vertex: number } | { point: Point } }
/** Persistent distance between two anchors. `moves` is the entity that travels when the value is edited. */
export type Dim = { id: string; a: Anchor; b: Anchor; mode: 'dist' | 'h' | 'v' | 'perp'; moves: 'a' | 'b'; meas?: Meas | null; label?: string }
export type Doc = {
  v: 2; id: string; name: string; type: ProjectType; created: number; updated: number
  entities: Entity[]; dims: Dim[]; notes?: string
  /** Typed measurements, newest last (the history panel reuses them). */
  constraints?: import('./cad').Constraint[]
  angles?: { id: string; a: import('./cad').EdgeRef; b: import('./cad').EdgeRef }[]
  history?: { label: string; entity: string; mm: number; unit: Unit; at: number }[]
  /** Manual dimension-label distances (cm from the edge), keyed by dimension key. */
  labelOff?: Record<string, number>
}
export const PROJECT_TYPES: Record<ProjectType, { label: string; defaultRole: Role; tools: string[] }> = {
  room: { label: 'Room', defaultRole: 'room', tools: ['rect', 'poly', 'door', 'window'] },
  house: { label: 'House / apartment', defaultRole: 'room', tools: ['rect', 'poly', 'door', 'window'] },
  furniture: { label: 'Furniture', defaultRole: 'furniture', tools: ['rect', 'circle'] },
  wardrobe: { label: 'Wardrobe', defaultRole: 'furniture', tools: ['wardrobe', 'rect'] },
  kitchen: { label: 'Kitchen', defaultRole: 'furniture', tools: ['rect', 'poly', 'circle'] },
  countertop: { label: 'Countertop', defaultRole: 'furniture', tools: ['rect', 'poly', 'circle'] },
  free: { label: 'Free sketch', defaultRole: 'custom', tools: ['line', 'rect', 'poly', 'circle'] },
}

/* ---------- exact millimetre arithmetic ---------- */
const PER: Record<Unit, { mm: number; digits: number }> = { mm: { mm: 1, digits: 0 }, cm: { mm: 10, digits: 1 }, m: { mm: 1000, digits: 3 } }
/** "3,240" m / "324" cm / "3240" mm -> 3240. Integer arithmetic only. null when not a whole number of millimetres. */
export function parseMm(text: string, unit: Unit): number | null {
  const m = /^(\d*)(?:[.,](\d*))?$/.exec(text.trim())
  if (!m || (!m[1] && !m[2])) return null
  const { mm, digits } = PER[unit], frac = m[2] ?? ''
  if (frac.length > digits && /[1-9]/.test(frac.slice(digits))) return null
  const f = frac.slice(0, digits).padEnd(digits, '0')
  const out = Number(m[1] || '0') * mm + (digits ? Number(f) : 0)
  return Number.isSafeInteger(out) ? out : null
}
/** 3240 + 'm' -> "3.24"; 3245 + 'cm' -> "324.5"; no float multiplication. */
export function formatMm(mm: number, unit: Unit): string {
  const { mm: per, digits } = PER[unit], sign = mm < 0 ? '-' : '', a = Math.abs(Math.round(mm))
  if (!digits) return sign + a
  const whole = Math.floor(a / per), frac = String(a % per).padStart(digits, '0').replace(/0+$/, '')
  return sign + whole + (frac ? '.' + frac : '')
}
export const mmToCm = (mm: number) => mm / 10
export const cmToMm = (cm: number) => Math.round(cm * 10)
export const meas = (mm: number, unit: Unit): Meas => ({ mm, unit, at: Date.now() })
export const tidy = (v: number) => Math.round(v * 1e4) / 1e4
export const tidyPt = (p: Point): Point => ({ x: tidy(p.x), y: tidy(p.y) })

/* ---------- construction ---------- */
let counter = 0
export const uid = () => Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 6)
export const newDoc = (name: string, type: ProjectType = 'free'): Doc => ({ v: 2, id: uid(), name, type, created: Date.now(), updated: Date.now(), entities: [], dims: [] })
export const newRect = (x: number, y: number, w: number, d: number, role: Role = 'furniture', name = 'Object'): Rect =>
  ({ kind: 'rect', id: uid(), name, role, x: tidy(x), y: tidy(y), w: tidy(w), d: tidy(d), rot: 0 })
export const newPoly = (pts: Point[], closed: boolean, role: Role = 'furniture', name = 'Outline'): Poly =>
  ({ kind: 'poly', id: uid(), name, role, pts: pts.map(tidyPt), closed, me: pts.map(() => null) })
export const newCircle = (c: Point, r: number, role: Role = 'furniture', name = 'Circle'): Circle => ({ kind: 'circle', id: uid(), name, role, c: tidyPt(c), r: tidy(r) })
export function newWardrobe(x: number, y: number): Wardrobe {
  return { kind: 'wardrobe', id: uid(), name: 'Wardrobe', role: 'furniture', x, y, rot: 0, w: 240, d: 60, h: 280, upperH: 70, upperDoors: 4, lowerDoors: 4, panel: 2, shelves: 0, drawers: 0 }
}

/* ---------- geometry of entities ---------- */
const rad = (deg: number) => deg * Math.PI / 180
/** Corners 0..3 of a rotated rectangle-like entity (clockwise on screen when rot = 0). */
export function corners(e: { x: number; y: number; w: number; d: number; rot: number }): Point[] {
  const c = Math.cos(rad(e.rot)), s = Math.sin(rad(e.rot))
  const at = (u: number, v: number) => tidyPt({ x: e.x + u * c - v * s, y: e.y + u * s + v * c })
  return [at(0, 0), at(e.w, 0), at(e.w, e.d), at(0, e.d)]
}
/** The closed outline of any area entity; null for annotations and openings. */
export function outlineOf(e: Entity): Point[] | null {
  if (e.kind === 'rect' || e.kind === 'wardrobe') return corners(e)
  if (e.kind === 'poly') return e.closed ? e.pts : null
  if (e.kind === 'circle') return Array.from({ length: 48 }, (_, i) => ({ x: e.c.x + e.r * Math.cos(i / 24 * Math.PI), y: e.c.y + e.r * Math.sin(i / 24 * Math.PI) }))
  return null
}
export function areaOf(e: Entity): number | null {
  if (e.kind === 'circle') return Math.PI * e.r * e.r
  const o = e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' && e.closed ? e.pts : null
  return o ? Math.abs(shoelace(o)) / 2 : null
}
export const shoelace = (p: Point[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y }, 0)
export function perimeterOf(e: Entity): number | null {
  if (e.kind === 'circle') return 2 * Math.PI * e.r
  if (e.kind === 'rect' || e.kind === 'wardrobe') return 2 * (e.w + e.d)
  if (e.kind === 'poly') return e.pts.reduce((s, a, i) => i === e.pts.length - 1 && !e.closed ? s : s + Math.hypot(e.pts[(i + 1) % e.pts.length].x - a.x, e.pts[(i + 1) % e.pts.length].y - a.y), 0)
  return null
}
export const bboxOf = (pts: Point[]) => {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, d: Math.max(...ys) - y }
}
export const entityPoints = (e: Entity): Point[] =>
  e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' || e.kind === 'free' ? e.pts
    : e.kind === 'circle' || e.kind === 'arc' ? [{ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r }]
      : e.kind === 'text' ? [e.at] : []
export const byId = (doc: Doc, id: string) => doc.entities.find(e => e.id === id)

/* ---------- v1 -> v2 migration (roomform-drafts-v1 is never written) ---------- */
type V1Edge = { a: Point; b: Point; locked?: boolean; group?: number }
type V1Sheet = { name: string; edges: V1Edge[] }
const eq = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
export function migrateV1(sheets: V1Sheet[]): Doc[] {
  return sheets.map(s => {
    const doc = newDoc(s.name, 'free')
    const used = new Set<number>()
    const groups = new Map<number, number[]>()
    s.edges.forEach((e, i) => { if (e.group !== undefined) groups.set(e.group, [...(groups.get(e.group) ?? []), i]) })
    for (const idx of groups.values()) {
      const es = idx.map(i => s.edges[i])
      const axis = es.length === 4 && es.every(e => e.a.x === e.b.x || e.a.y === e.b.y)
      if (!axis) continue
      idx.forEach(i => used.add(i))
      const xs = es.flatMap(e => [e.a.x, e.b.x]), ys = es.flatMap(e => [e.a.y, e.b.y])
      const x = Math.min(...xs), y = Math.min(...ys)
      const r = newRect(x, y, Math.max(...xs) - x, Math.max(...ys) - y)
      const confirm = (horizontal: boolean) => { const e = es.find(q => q.locked && (q.a.y === q.b.y) === horizontal); return e ? meas(cmToMm(Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y)), 'cm') : null }
      r.mw = confirm(true); r.md = confirm(false)
      doc.entities.push(r)
    }
    // remaining edges: connected components become polylines
    const rest = s.edges.map((_, i) => i).filter(i => !used.has(i))
    const left = new Set(rest)
    while (left.size) {
      const first = [...left][0]; left.delete(first)
      const chain: V1Edge[] = [s.edges[first]], flags: boolean[] = [!!s.edges[first].locked]
      let pts = [s.edges[first].a, s.edges[first].b]
      for (let progress = true; progress;) {
        progress = false
        for (const i of [...left]) {
          const e = s.edges[i], end = pts[pts.length - 1], start = pts[0]
          if (eq(e.a, end)) { pts.push(e.b); flags.push(!!e.locked); chain.push(e) }
          else if (eq(e.b, end)) { pts.push(e.a); flags.push(!!e.locked); chain.push(e) }
          else if (eq(e.b, start)) { pts.unshift(e.a); flags.unshift(!!e.locked); chain.unshift(e) }
          else if (eq(e.a, start)) { pts.unshift(e.b); flags.unshift(!!e.locked); chain.unshift(e) }
          else continue
          left.delete(i); progress = true
        }
      }
      const closed = pts.length > 3 && eq(pts[0], pts[pts.length - 1])
      if (closed) pts = pts.slice(0, -1)
      const p = newPoly(pts, closed)
      p.me = flags.slice(0, closed ? pts.length : pts.length - 1).map((f, i) => {
        if (!f) return null
        const a = pts[i], b = pts[(i + 1) % pts.length]
        return meas(cmToMm(Math.hypot(b.x - a.x, b.y - a.y)), 'cm')
      })
      while (p.me.length < p.pts.length) p.me.push(null)
      doc.entities.push(p)
    }
    // the biggest closed outline is the room; everything else keeps the safe default role
    const areas = doc.entities.map(e => [e, areaOf(e) ?? 0] as const).sort((a, b) => b[1] - a[1])
    if (areas[0] && areas[0][1] > 0 && (areas[0][0].kind === 'rect' || (areas[0][0].kind === 'poly' && areas[0][0].closed))) areas[0][0].role = 'room'
    doc.entities.forEach((e, i) => { if (!e.name || e.name === 'Object' || e.name === 'Outline') e.name = (e.role === 'room' ? 'Room' : 'Object') + (e.role === 'room' ? '' : ' ' + (i + 1)) })
    return doc
  })
}
