/** Which dimensions are shown (per display mode) and where their labels go on screen. Pure: no DOM. */
import { corners, formatMm, type Doc, type Entity, type Point, type Unit } from './model'
import { cutoutOffsets, cutoutStatus, evalDim, dimStatus, openingGeometry, openingRemain, wallOf, type Status, type Target } from './ops'
import type { DimMode } from './store'

export type DimItem = { key: string; a: Point; b: Point; text: string; status: Status; target?: Target; owner: string; centroid: Point | null; pinned?: boolean; hostEdge?: boolean }
const mmText = (cm: number, unit: Unit) => formatMm(Math.round(cm * 10), unit) + ' ' + unit
const centroidOf = (pts: Point[]) => pts.length > 2 ? { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length } : null

export function dimItems(doc: Doc, mode: DimMode, selected: string[], unit: Unit): DimItem[] {
  if (mode === 'hidden') return []
  const out: DimItem[] = [], sel = new Set(selected)
  const family = (e: Entity) => sel.has(e.id) || (!!e.parent && sel.has(e.parent)) || (e.kind === 'door' || e.kind === 'window') && sel.has(e.host)
  const parentSel = (e: Entity) => !!e.parent && sel.has(e.parent)
  for (const e of doc.entities) {
    if (e.role === 'cutout' && e.parent) {
      if (sel.has(e.id) || sel.has(e.parent) || mode === 'all') cutoutDims(doc, e, out, unit)
      continue
    }
    const detail = mode === 'all' || family(e), top = !e.parent && e.role !== 'cutout' && e.role !== 'annotation'
    const show = mode === 'minimal' ? top || parentSel(e) && false : detail
    if (!show && !(mode === 'selected' && detail)) continue
    if (e.kind === 'rect' || e.kind === 'wardrobe') {
      const c = corners(e), cen = centroidOf(c), mw = e.mw, md = e.md
      const wt: Target = e.kind === 'rect' ? { kind: 'rectW', id: e.id } : { kind: 'wardW', id: e.id }, dt: Target = e.kind === 'rect' ? { kind: 'rectD', id: e.id } : { kind: 'wardD', id: e.id }
      out.push({ key: e.id + ':w', a: c[0], b: c[1], text: mmText(e.w, unit), status: mw ? 'confirmed' : 'estimated', target: wt, owner: e.id, centroid: cen })
      out.push({ key: e.id + ':d', a: c[1], b: c[2], text: mmText(e.d, unit), status: md ? 'confirmed' : 'estimated', target: dt, owner: e.id, centroid: cen })
      if (detail && mode !== 'minimal') {
        out.push({ key: e.id + ':w2', a: c[3], b: c[2], text: mmText(e.w, unit), status: 'derived', owner: e.id, centroid: cen })
        out.push({ key: e.id + ':d2', a: c[0], b: c[3], text: mmText(e.d, unit), status: 'derived', owner: e.id, centroid: cen })
      }
    } else if (e.kind === 'poly') {
      const cen = centroidOf(e.pts), n = e.closed ? e.pts.length : e.pts.length - 1
      for (let i = 0; i < n; i++) {
        const a = e.pts[i], b = e.pts[(i + 1) % e.pts.length], len = Math.hypot(b.x - a.x, b.y - a.y)
        out.push({ key: `${e.id}:e${i}`, a, b, text: mmText(len, unit), status: e.me[i] ? 'confirmed' : 'estimated', target: { kind: 'polyEdge', id: e.id, index: i }, owner: e.id, centroid: cen })
      }
    } else if (e.kind === 'circle') {
      out.push({ key: e.id + ':r', a: { x: e.c.x - e.r, y: e.c.y }, b: { x: e.c.x + e.r, y: e.c.y }, text: 'Ø ' + mmText(e.r * 2, unit), status: e.mr ? 'confirmed' : 'estimated', target: { kind: 'circD', id: e.id }, owner: e.id, centroid: e.c })
    } else if ((e.kind === 'door' || e.kind === 'window') && (detail || sel.has(e.host))) {
      const w = wallOf(doc, e), g = openingGeometry(doc, e)
      if (!w || !g) continue
      const d = g.dir, off = { x: -g.normal.x * 0, y: 0 }; void off
      const start = w.a, end = w.b, ex = (cm: number): Point => ({ x: w.a.x + d.x * cm, y: w.a.y + d.y * cm })
      out.push({ key: e.id + ':o', a: start, b: g.a, text: mmText(e.offset, unit), status: e.mo ? 'confirmed' : 'estimated', target: { kind: 'opOffset', id: e.id }, owner: e.id, centroid: null, hostEdge: true })
      out.push({ key: e.id + ':wd', a: g.a, b: g.b, text: mmText(e.width, unit), status: e.mwid ? 'confirmed' : 'estimated', target: { kind: 'opWidth', id: e.id }, owner: e.id, centroid: null, hostEdge: true })
      out.push({ key: e.id + ':rm', a: ex(e.offset + e.width), b: end, text: mmText(openingRemain(doc, e), unit), status: 'derived', target: { kind: 'opRemain', id: e.id }, owner: e.id, centroid: null, hostEdge: true })
    }
  }
  for (const d of doc.dims) {
    const v = evalDim(doc, d); if (!v) continue
    out.push({ key: 'dim:' + d.id, a: v.pa, b: v.pb, text: mmText(v.value, unit), status: dimStatus(d, v.value), target: { kind: 'dim', id: d.id }, owner: d.a.id, centroid: null, pinned: true })
  }
  return out
}


function cutoutDims(doc: Doc, e: Entity, out: DimItem[], unit: Unit) {
  const off = cutoutOffsets(doc, e), host = doc.entities.find(x => x.id === e.parent)
  if (!off || !host || (host.kind !== 'rect' && host.kind !== 'wardrobe')) return
  const hc = corners(host), cc = e.kind === 'rect' ? corners(e) : e.kind === 'circle' ? [{ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r }, { x: e.c.x - e.r, y: e.c.y + e.r }] : null
  if (!cc) return
  const cen = centroidOf(cc), mid = (p: Point, q: Point) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
  const sides: [keyof typeof off, Point, Point][] = [['left', mid(hc[0], hc[3]), mid(cc[0], cc[3])], ['right', mid(cc[1], cc[2]), mid(hc[1], hc[2])], ['rear', mid(hc[0], hc[1]), mid(cc[0], cc[1])], ['front', mid(cc[3], cc[2]), mid(hc[3], hc[2])]]
  for (const [side, a, b] of sides) out.push({ key: `${e.id}:${side}`, a, b, text: mmText(off[side], unit), status: cutoutStatus(e, side), target: { kind: 'cutout', id: e.id, side }, owner: e.id, centroid: cen, hostEdge: true })
}

export type Placed = DimItem & { x: number; y: number; rot: number; w: number; off: number; nx: number; ny: number; len: number; pa: Point; pb: Point }
export const chipWidth = (text: string) => text.length * 8.6 + 22
/** Positions labels outside their shape, pushes crowded ones outward, and drops only those that cannot fit on screen. */
export function layoutDims(items: DimItem[], toScreen: (p: Point) => Point, size: { w: number; h: number }, labelOff: Record<string, number> = {}, keep = ''): Placed[] {
  const placed: { x: number; y: number; hx: number; hy: number }[] = [], out: Placed[] = []
  const sorted = items.map((it, i) => ({ it, i, len: Math.hypot(toScreen(it.b).x - toScreen(it.a).x, toScreen(it.b).y - toScreen(it.a).y) })).sort((p, q) => (q.it.key === keep ? 1 : 0) - (p.it.key === keep ? 1 : 0) || q.len - p.len)
  for (const { it, len } of sorted) {
    const a = toScreen(it.a), b = toScreen(it.b), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1
    let nx = -dy / l, ny = dx / l
    const c = it.centroid ? toScreen(it.centroid) : null
    const out0 = c ? (m.x - c.x) * nx + (m.y - c.y) * ny : (it.hostEdge ? 0 : (ny > 0 || (ny === 0 && nx < 0) ? -1 : 1))
    if (out0 < 0) { nx = -nx; ny = -ny }
    let rot = Math.atan2(dy, dx) * 180 / Math.PI
    if (rot > 90) rot -= 180
    if (rot <= -90) rot += 180
    const w = chipWidth(it.text), cs = Math.abs(Math.cos(rot * Math.PI / 180)), sn = Math.abs(Math.sin(rot * Math.PI / 180))
    const hx = cs * w / 2 + sn * 14, hy = sn * w / 2 + cs * 14
    const manual = labelOff[it.key]
    const tries = manual !== undefined ? [manual] : [24, 58, 92]
    let done = false
    for (const off of tries) {
      const x = m.x + nx * off, y = m.y + ny * off
      const onScreen = x - hx >= 0 && x + hx <= size.w && y - hy >= 0 && y + hy <= size.h
      if (manual !== undefined || (onScreen && !placed.some(q => Math.abs(q.x - x) < q.hx + hx + 3 && Math.abs(q.y - y) < q.hy + hy + 3))) { placed.push({ x, y, hx, hy }); out.push({ ...it, x, y, rot, w, off, nx, ny, len, pa: a, pb: b }); done = true; break }
    }
    if (!done && (len >= w || it.key === keep)) { const x = m.x + nx * 24, y = m.y + ny * 24; placed.push({ x, y, hx, hy }); out.push({ ...it, x, y, rot, w, off: 24, nx, ny, len, pa: a, pb: b }) }
  }
  return out
}
