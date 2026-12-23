/** Which dimensions are shown (per display mode) and where their labels go on screen. Pure: no DOM. */
import { shoelace, corners, formatMm, type Doc, type Entity, type Point, type Unit } from './model'
import { cutoutOffsets, cutoutStatus, evalDim, dimStatus, openingGeometry, openingRemain, wallOf, type Status, type Target } from './ops'
import { derivedWalls } from './survey'
import type { DimMode } from './store'

export type DimItem = { key: string; a: Point; b: Point; text: string; status: Status; target?: Target; owner: string; centroid: Point | null; pinned?: boolean; hostEdge?: boolean; normal?: Point; /** wall and opening dimensions stay outside the shape */ outer?: boolean; /** 0 = next to the wall, 1 = the overall wall track */ track?: number }
const mmText = (cm: number, unit: Unit) => formatMm(Math.round(cm * 10), unit) + ' ' + unit
const centroidOf = (pts: Point[]) => pts.length > 2 ? { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length } : null

/** `tolerance` (cm) is how far a confirmed reading may differ from the drawn wall before it is a conflict. */
export function dimItems(doc: Doc, mode: DimMode, selected: string[], unit: Unit, editing = '', tolerance = .1): DimItem[] {
  const out: DimItem[] = [], sel = new Set(selected)
  const family = (e: Entity) => sel.has(e.id) || (!!e.parent && sel.has(e.parent))
  // Walls that currently carry door/window offsets move their own length to the outer track.
  const openWalls = new Set(mode === 'hidden' ? [] : doc.entities.flatMap(o => (o.kind === 'door' || o.kind === 'window') && (mode === 'all' || sel.has(o.id) || sel.has(o.host)) ? [o.host + '|' + o.side] : []))
  for (const e of doc.entities) {
    if (e.role === 'cutout' && e.parent) {
      if (mode !== 'hidden' && (sel.has(e.id) || sel.has(e.parent) || mode === 'all') || editing.startsWith(e.id + ':')) cutoutDims(doc, e, out, unit)
      continue
    }
    const detail = mode === 'all' || family(e)
    if (!(mode !== 'hidden' && (detail || mode === 'minimal' && (e.role === 'room' || e.role === 'wall'))) && !editing.startsWith(e.id + ':')) continue
    if (e.kind === 'rect' || e.kind === 'wardrobe') {
      const c = corners(e), cen = centroidOf(c), mw = e.mw, md = e.md
      const wt: Target = e.kind === 'rect' ? { kind: 'rectW', id: e.id } : { kind: 'wardW', id: e.id }, dt: Target = e.kind === 'rect' ? { kind: 'rectD', id: e.id } : { kind: 'wardD', id: e.id }
      out.push({ key: e.id + ':w', a: c[0], b: c[1], text: mmText(e.w, unit), status: mw ? 'confirmed' : 'estimated', target: wt, owner: e.id, centroid: cen, outer: true, track: openWalls.has(e.id + '|top') ? 1 : 0 })
      out.push({ key: e.id + ':d', a: c[1], b: c[2], text: mmText(e.d, unit), status: md ? 'confirmed' : 'estimated', target: dt, owner: e.id, centroid: cen, outer: true, track: openWalls.has(e.id + '|right') ? 1 : 0 })
    } else if (e.kind === 'poly') {
      const cen = centroidOf(e.pts), n = e.closed ? e.pts.length : e.pts.length - 1
      const sign = e.closed ? Math.sign(shoelace(e.pts)) : 0
      for (const fillet of e.fillets ?? []) if (fillet.segments.every(i => i < n)) {
        out.push({ key: e.id+':fillet:'+fillet.segments[0], a: fillet.center, b: e.pts[fillet.segments[0]], text: 'R'+mmText(fillet.radius,unit), status: 'estimated', owner:e.id,centroid:null })
      }
      const derived = derivedWalls(e)
      const lens = e.pts.map((a, i) => { const b = e.pts[(i + 1) % e.pts.length]; return Math.hypot(b.x - a.x, b.y - a.y) })
      const rectangle = e.closed && n === 4 && e.pts.every((a, i) => { const b = e.pts[(i + 1) % 4]; return Math.abs(a.x - b.x) < .01 || Math.abs(a.y - b.y) < .01 })
      const statusOf = (i: number): Status => e.pendingReadings?.[i] ? 'conflict' : e.me[i] ? Math.abs(e.me[i]!.mm - lens[i] * 10) > tolerance * 10 + .01 ? 'conflict' : 'confirmed' : derived.has(i) ? 'derived' : 'estimated'
      // A rectangle reads once per direction: show the measured wall of each equal pair.
      const rank = (i: number) => ({ conflict: 3, confirmed: 2, derived: 0, estimated: 1 })[statusOf(i)]
      const twin = (i: number) => {
        if (mode === 'all' || !rectangle || Math.abs(lens[i] - lens[(i + 2) % 4]) > .05 || editing === `${e.id}:e${i}`) return false
        const j = (i + 2) % 4
        if (editing === `${e.id}:e${j}` || rank(j) > rank(i)) return true
        return rank(j) === rank(i) && j < i && statusOf(i) !== 'confirmed'
      }
      for (let i = 0; i < n; i++) {
        if (e.fillets?.some(f => f.segments.includes(i)) || twin(i)) continue
        const a = e.pts[i], b = e.pts[(i + 1) % e.pts.length], len = lens[i]
        out.push({ key: `${e.id}:e${i}`, a, b, text: e.me[i] && statusOf(i) === 'confirmed' ? formatMm(e.me[i]!.mm, unit) + ' ' + unit : mmText(len, unit), status: statusOf(i), normal: sign && len ? { x:sign*(b.y-a.y)/len,y:-sign*(b.x-a.x)/len } : undefined, target: { kind: 'polyEdge', id: e.id, index: i }, owner: e.id, centroid: cen, outer: true, track: openWalls.has(e.id + '|' + i) ? 1 : 0 })
      }
    } else if (e.kind === 'arc') {
      const angle = (e.a0 + ((e.a1-e.a0+360)%360)/2)*Math.PI/180
      out.push({ key:e.id+':r',a:e.c,b:{x:e.c.x+e.r*Math.cos(angle),y:e.c.y+e.r*Math.sin(angle)},text:'R'+mmText(e.r,unit),status:e.mr?'confirmed':'estimated',target:{kind:'circR',id:e.id},owner:e.id,centroid:e.c })
    } else if (e.kind === 'circle') {
      out.push({ key: e.id + ':r', a: { x: e.c.x - e.r, y: e.c.y }, b: { x: e.c.x + e.r, y: e.c.y }, text: 'Ø ' + mmText(e.r * 2, unit), status: e.mr ? 'confirmed' : 'estimated', target: { kind: 'circD', id: e.id }, owner: e.id, centroid: e.c })
    } else if ((e.kind === 'door' || e.kind === 'window') && (detail || sel.has(e.host))) {
      const w = wallOf(doc, e), g = openingGeometry(doc, e)
      if (!w || !g) continue
      const d = g.dir, normal = { x: -g.normal.x, y: -g.normal.y }
      const start = w.a, end = w.b, ex = (cm: number): Point => ({ x: w.a.x + d.x * cm, y: w.a.y + d.y * cm })
      out.push({ key: e.id + ':o', a: start, b: g.a, text: mmText(e.offset, unit), status: e.mo ? 'confirmed' : 'estimated', target: { kind: 'opOffset', id: e.id }, owner: e.id, centroid: null, normal, hostEdge: true, outer: true, track: 0 })
      out.push({ key: e.id + ':wd', a: g.a, b: g.b, text: mmText(e.width, unit), status: e.mwid ? 'confirmed' : 'estimated', target: { kind: 'opWidth', id: e.id }, owner: e.id, centroid: null, normal, hostEdge: true, outer: true, track: 0 })
      out.push({ key: e.id + ':rm', a: ex(e.offset + e.width), b: end, text: mmText(openingRemain(doc, e), unit), status: 'derived', target: { kind: 'opRemain', id: e.id }, owner: e.id, centroid: null, normal, hostEdge: true, outer: true, track: 0 })
    }
  }
  for (const d of doc.dims) {
    if (mode !== 'all' && editing !== 'dim:'+d.id && (mode === 'hidden' || !sel.has(d.a.id) && !sel.has(d.b.id))) continue
    const v = evalDim(doc, d); if (!v) continue
    out.push({ key: 'dim:' + d.id, a: v.pa, b: v.projected, text: mmText(v.value, unit), status: dimStatus(d, v.value), target: { kind: 'dim', id: d.id }, owner: d.a.id, centroid: null, pinned: true })
  }
  return mode === 'hidden' ? out.filter(it => it.key === editing) : out
}


function cutoutDims(doc: Doc, e: Entity, out: DimItem[], unit: Unit) {
  const off = cutoutOffsets(doc, e), host = doc.entities.find(x => x.id === e.parent)
  if (!off || !host || (host.kind !== 'rect' && host.kind !== 'wardrobe')) return
  const cc = e.kind === 'rect' ? corners(e) : e.kind === 'circle' ? [{ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r }, { x: e.c.x - e.r, y: e.c.y + e.r }] : null
  if (!cc) return
  const d = host.rot*Math.PI/180, u = {x:Math.cos(d),y:Math.sin(d)}, v={x:-u.y,y:u.x}
  const cen = centroidOf(cc), mid = (p: Point, q: Point) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
  const sides: [keyof typeof off, Point, Point][] = [['left', mid(cc[0], cc[3]), u], ['right', mid(cc[1], cc[2]), {x:-u.x,y:-u.y}], ['rear', mid(cc[0], cc[1]), v], ['front', mid(cc[3], cc[2]), {x:-v.x,y:-v.y}]]
  for (const [side, b, axis] of sides) { const a = {x:b.x-axis.x*off[side],y:b.y-axis.y*off[side]}; out.push({ key: `${e.id}:${side}`, a, b, text: mmText(off[side], unit), status: cutoutStatus(e, side), target: { kind: 'cutout', id: e.id, side }, owner: e.id, centroid: cen, hostEdge: true }) }
}

export type Placed = DimItem & { x: number; y: number; rot: number; w: number; off: number; nx: number; ny: number; len: number; pa: Point; pb: Point }
export const chipWidth = (text: string) => text.length * 7.2 + 22
/** Positions labels outside their shape, pushes crowded ones outward, and drops only those that cannot fit on screen. */
export function layoutDims(items: DimItem[], toScreen: (p: Point) => Point, size: { w: number; h: number }, labelOff: Record<string, number> = {}, keep = ''): Placed[] {
  const placed: { x: number; y: number; hx: number; hy: number }[] = [], out: Placed[] = []
  // Priority when space is tight: the edited value, then whole walls, then openings and details.
  const rank = (it: DimItem) => it.key === keep ? 3 : it.hostEdge ? 0 : it.outer ? 2 : 1
  const sorted = items.map((it, i) => ({ it, i, len: Math.hypot(toScreen(it.b).x - toScreen(it.a).x, toScreen(it.b).y - toScreen(it.a).y) })).sort((p, q) => rank(q.it) - rank(p.it) || q.len - p.len)
  for (const { it, len } of sorted) {
    const a = toScreen(it.a), b = toScreen(it.b), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1
    let nx = -dy / l, ny = dx / l
    const c = it.centroid ? toScreen(it.centroid) : null
    const out0 = c ? (m.x - c.x) * nx + (m.y - c.y) * ny : (it.hostEdge ? 0 : (ny > 0 || (ny === 0 && nx < 0) ? -1 : 1))
    if (it.normal) { nx = it.normal.x; ny = it.normal.y } else if (out0 < 0) { nx = -nx; ny = -ny }
    let rot = Math.atan2(dy, dx) * 180 / Math.PI
    if (rot > 90) rot -= 180
    if (rot <= -90) rot += 180
    const w = chipWidth(it.text), cs = Math.abs(Math.cos(rot * Math.PI / 180)), sn = Math.abs(Math.sin(rot * Math.PI / 180))
    const hx = cs * w / 2 + sn * 12, hy = sn * w / 2 + cs * 12
    const manual = labelOff[it.key]
    const base = it.track ? 50 : 24
    const tries = manual !== undefined ? [manual, manual+28, manual+56] : it.outer ? [base, base + 26, base + 52, base + 78] : [22, 48, 74, -22, -48]
    let done = false
    for (const off of tries) {
      const x = m.x + nx * off, y = m.y + ny * off
      const onScreen = x - hx >= 0 && x + hx <= size.w && y - hy >= 0 && y + hy <= size.h
      if (onScreen && !placed.some(q => Math.abs(q.x - x) < q.hx + hx + 3 && Math.abs(q.y - y) < q.hy + hy + 3)) { placed.push({ x, y, hx, hy }); out.push({ ...it, x, y, rot, w, off, nx, ny, len, pa: a, pb: b }); done = true; break }
    }
    if (!done && it.key === keep) { const x = m.x + nx * 24, y = m.y + ny * 24; placed.push({ x, y, hx, hy }); out.push({ ...it, x, y, rot, w, off: 24, nx, ny, len, pa: a, pb: b }) }
  }
  return out
}
