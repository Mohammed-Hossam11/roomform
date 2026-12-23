/**
 * RoomForm Draft exporters: SVG / PNG / print, ASCII DXF (R12), and JSON bundles.
 *
 * The string builders (docToSvg, docToDxf, parseDxfBasic, docToJson, parseDraftJson, exportFileName) are pure and
 * never touch the DOM, so they run in node. The browser-only helpers (svgToPngBlob, downloadBlob, printDrawing) are at
 * the bottom of the file and must only be called from UI code.
 *
 * All document geometry is in centimetres (1 unit = 1 cm).
 */
import { PROJECT_TYPES, areaOf, corners, formatMm, perimeterOf, shoelace, uid } from './model.ts'
import { evalDim, wallOf } from './ops'
import { edge, edgeAngle, type Constraint, type EdgeRef, type Rule } from './cad'
import type { Anchor, Arc, Dim, Doc, Entity, Meas, Opening, Point, ProjectType, Role, Unit, WallSide, Wardrobe } from './model.ts'

/* ============================== options ============================== */
export type ExportOptions = {
  paper: 'A4' | 'A3' | 'fit'; orientation: 'portrait' | 'landscape'
  dimensions: boolean; estimated: boolean; confirmed: boolean; annotations: boolean
  furnitureDimensions?: boolean
  grid: boolean; names: boolean; scale: boolean; areas: boolean; titleBlock: boolean
  notes: string; unit: Unit; projectName: string; date: string; background: 'white' | 'dark'
}
export function defaultExportOptions(): ExportOptions {
  return {
    paper: 'A4', orientation: 'landscape', dimensions: true, estimated: true, confirmed: true, annotations: true,
    grid: false, names: true, scale: true, areas: false, titleBlock: true, notes: '', unit: 'cm',
    projectName: 'RoomForm Draft', date: new Date().toISOString().slice(0, 10), background: 'white',
  }
}

/* ============================== shared geometry ============================== */
type Prim =
  | { t: 'line'; a: Point; b: Point; kind: 'gap' | 'leaf' | 'frame' }
  | { t: 'arc'; c: Point; r: number; a0: number; a1: number }

const deg = (r: number) => r * 180 / Math.PI
const norm360 = (a: number) => ((a % 360) + 360) % 360
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y })
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k })
const len = (a: Point) => Math.hypot(a.x, a.y)
const unit = (a: Point): Point => { const l = len(a); return l < 1e-9 ? { x: 1, y: 0 } : { x: a.x / l, y: a.y / l } }
const f = (v: number) => String(Number(v.toFixed(4)))

/** Ring of points of a host room (rect corners or closed poly points). */
function ringOf(e: Entity): Point[] | null {
  if (e.kind === 'rect' || e.kind === 'wardrobe') return corners(e)
  if (e.kind === 'poly') return e.pts
  return null
}
/** Drawing primitives of a door/window: shared by the SVG and DXF writers. */
function openingPrims(doc: Doc, op: Opening): Prim[] {
  const frame = wallOf(doc, op)
  const wall = frame && {a:frame.a,b:frame.b,n:frame.normal}
  if (!wall) return []
  const d = unit(sub(wall.b, wall.a))
  const wl = len(sub(wall.b, wall.a))
  const off = Math.max(0, Math.min(op.offset, wl)), w = Math.max(0, Math.min(op.width, wl - off))
  if (w <= 0) return []
  const s = add(wall.a, mul(d, off)), e = add(wall.a, mul(d, off + w))
  const prims: Prim[] = [{ t: 'line', a: s, b: e, kind: 'gap' }]
  if (op.kind === 'window') {
    const t = 5
    prims.push({ t: 'line', a: add(s, mul(wall.n, t)), b: add(e, mul(wall.n, t)), kind: 'frame' })
    prims.push({ t: 'line', a: add(s, mul(wall.n, -t)), b: add(e, mul(wall.n, -t)), kind: 'frame' })
    prims.push({ t: 'line', a: s, b: e, kind: 'frame' })
    prims.push({ t: 'line', a: add(s, mul(wall.n, t)), b: add(s, mul(wall.n, -t)), kind: 'frame' })
    prims.push({ t: 'line', a: add(e, mul(wall.n, t)), b: add(e, mul(wall.n, -t)), kind: 'frame' })
    return prims
  }
  if (op.sliding) {
    prims.push({ t: 'line', a: add(s, mul(wall.n, 3)), b: add(add(s, mul(d, w * 0.55)), mul(wall.n, 3)), kind: 'leaf' })
    prims.push({ t: 'line', a: add(e, mul(wall.n, -3)), b: add(add(e, mul(d, -w * 0.55)), mul(wall.n, -3)), kind: 'leaf' })
    return prims
  }
  const hinge = op.hinge === 'end' ? e : s, other = op.hinge === 'end' ? s : e
  const dir = op.swing === 'out' ? mul(wall.n, -1) : wall.n
  const tip = add(hinge, mul(dir, w))
  prims.push({ t: 'line', a: hinge, b: tip, kind: 'leaf' })
  const u = sub(tip, hinge), v = sub(other, hinge)
  const cross = u.x * v.y - u.y * v.x
  const aT = deg(Math.atan2(u.y, u.x)), aO = deg(Math.atan2(v.y, v.x))
  // arcs run a0 -> a1 clockwise on screen (increasing angle in a y-down plane)
  prims.push(cross > 0 ? { t: 'arc', c: hinge, r: w, a0: norm360(aT), a1: norm360(aO) } : { t: 'arc', c: hinge, r: w, a0: norm360(aO), a1: norm360(aT) })
  return prims
}
const arcSweep = (a0: number, a1: number) => { const s = norm360(a1 - a0); return s === 0 && a1 !== a0 ? 360 : s }
const ptAt = (c: Point, r: number, aDeg: number): Point => ({ x: c.x + r * Math.cos(aDeg * Math.PI / 180), y: c.y + r * Math.sin(aDeg * Math.PI / 180) })
function arcPath(c: Point, r: number, a0: number, a1: number): string {
  const sw = arcSweep(a0, a1), p0 = ptAt(c, r, a0)
  if (sw >= 359.999) { const m = ptAt(c, r, a0 + 180); return `M${f(p0.x)} ${f(p0.y)}A${f(r)} ${f(r)} 0 1 1 ${f(m.x)} ${f(m.y)}A${f(r)} ${f(r)} 0 1 1 ${f(p0.x)} ${f(p0.y)}` }
  const p1 = ptAt(c, r, a1)
  return `M${f(p0.x)} ${f(p0.y)}A${f(r)} ${f(r)} 0 ${sw > 180 ? 1 : 0} 1 ${f(p1.x)} ${f(p1.y)}`
}
/** Division lines of a wardrobe's front (edge corner3 -> corner2) in top view. */
function wardrobeDivisions(w: Wardrobe): { a: Point; b: Point }[] {
  const c = corners(w), n = Math.max(1, Math.min(40, Math.round(Math.max(w.lowerDoors, w.upperDoors, 1))))
  const across = unit(sub(c[1], c[0])), inward = unit(sub(c[0], c[3]))
  const depth = Math.min(w.d, Math.max(w.panel, 1) * 2)
  const out: { a: Point; b: Point }[] = []
  for (let i = 1; i < n; i++) {
    const p = add(c[3], mul(across, w.w * i / n))
    out.push({ a: p, b: add(p, mul(inward, depth)) })
  }
  return out
}
const isAnnotationish = (e: Entity) => e.kind === 'text' || e.kind === 'free' || e.role === 'annotation' || e.role === 'reference'

/* ============================== SVG ============================== */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/
const PX_PER_MM = 96 / 25.4
const PAPER_MM = { A4: [297, 210], A3: [420, 297] } as const
export const PRINT_ACCURACY_NOTE = 'Printed accuracy must be verified (measure a known length on the printout) before relying on this drawing.'

function wrapText(s: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = []
  for (const para of s.split(/\r?\n/)) {
    let cur = ''
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (word.length > maxChars) { if (cur) { lines.push(cur); cur = '' } lines.push(word.slice(0, maxChars)); word = word.slice(maxChars) }
      if (!cur) cur = word
      else if ((cur + ' ' + word).length <= maxChars) cur += ' ' + word
      else { lines.push(cur); cur = word }
    }
    if (cur) lines.push(cur)
  }
  if (lines.length > maxLines) { const k = lines.slice(0, maxLines); k[maxLines - 1] = k[maxLines - 1].slice(0, Math.max(0, maxChars - 1)) + '…'; return k }
  return lines
}



export function docToSvg(doc: Doc, o: ExportOptions): { svg: string; width: number; height: number; scaleText: string } {
  const dark = o.background === 'dark'
  const pal = dark
    ? { bg: '#0b1220', ink: '#e8eef7', conf: '#64E7FA', est: '#FFBD6F', fill: '#16213a', grid: '#22304d', cut: '#1d2a47' }
    : { bg: '#ffffff', ink: '#111111', conf: '#000000', est: '#555555', fill: '#f1f1f1', grid: '#e2e2e2', cut: '#e6e6e6' }
  const show = (e: Entity) => o.annotations || !isAnnotationish(e)
  const ents = doc.entities.filter(show)

  /* ----- extent in cm ----- */
  const pts: Point[] = []
  for (const e of ents) {
    if (e.kind === 'rect' || e.kind === 'wardrobe') pts.push(...corners(e))
    else if (e.kind === 'poly' || e.kind === 'free') pts.push(...e.pts)
    else if (e.kind === 'circle' || e.kind === 'arc') pts.push({ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r })
    else if (e.kind === 'text') pts.push(e.at, { x: e.at.x + e.text.length * e.size * 0.6, y: e.at.y - e.size })
    else for (const p of openingPrims(doc, e)) { if (p.t === 'line') pts.push(p.a, p.b); else pts.push({ x: p.c.x - p.r, y: p.c.y - p.r }, { x: p.c.x + p.r, y: p.c.y + p.r }) }
  }
  const finite = pts.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
  const minX = finite.length ? Math.min(...finite.map(p => p.x)) : 0, minY = finite.length ? Math.min(...finite.map(p => p.y)) : 0
  const maxX = finite.length ? Math.max(...finite.map(p => p.x)) : 100, maxY = finite.length ? Math.max(...finite.map(p => p.y)) : 100
  const bw = Math.max(maxX - minX, 1), bh = Math.max(maxY - minY, 1)

  /* ----- page layout (viewBox units are millimetres of printable area) ----- */
  const tbH = o.titleBlock ? 32 : 0, tbGap = o.titleBlock ? 2 : 0
  const pad = o.dimensions ? 16 : 4
  let vbW: number, vbH: number, availH: number, k: number, scaleText: string
  if (o.paper === 'fit') {
    k = 260 / Math.max(bw, bh)
    vbW = Math.max(200, bw * k + 2 * pad); availH = bh * k + 2 * pad; vbH = availH + tbGap + tbH
    scaleText = 'Fit to page - not to scale'
  } else {
    const [pw, ph] = o.orientation === 'portrait' ? [PAPER_MM[o.paper][1], PAPER_MM[o.paper][0]] : PAPER_MM[o.paper]
    vbW = pw - 20; vbH = ph - 20; availH = vbH - tbH - tbGap
    const kmax = Math.min((vbW - 2 * pad) / bw, (availH - 2 * pad) / bh)
    const N = Math.max(1, Math.ceil(10 / kmax - 1e-9))
    k = 10 / N                                        // millimetres of paper per centimetre of room
    scaleText = `1:${N}`
  }
  vbW = Number(vbW.toFixed(3)); vbH = Number(vbH.toFixed(3))
  const tx = (vbW - bw * k) / 2 - minX * k, ty = (availH - bh * k) / 2 - minY * k
  const mm = (v: number) => v / k                      // printed millimetres -> cm in the drawing group

  /* ----- helpers ----- */
  const txt = (x: number, y: number, s: string, size: number, p: { anchor?: 'start' | 'middle' | 'end'; fill?: string; bold?: boolean; rot?: number } = {}) => {
    const rtl = RTL.test(s)
    let anchor = p.anchor ?? 'middle'
    if (rtl && anchor !== 'middle') anchor = anchor === 'start' ? 'end' : 'start'
    const tr = p.rot ? ` transform="rotate(${f(p.rot)} ${f(x)} ${f(y)})"` : ''
    return `<text x="${f(x)}" y="${f(y)}" font-size="${f(size)}" text-anchor="${anchor}" fill="${p.fill ?? pal.ink}" direction="${rtl ? 'rtl' : 'ltr'}" style="unicode-bidi:plaintext"${p.bold ? ' font-weight="bold"' : ''}${tr}>${esc(s)}</text>`
  }
  const stroke = (w: number, c: string, dash?: string, cap: 'round' | 'butt' = 'round') => `stroke="${c}" stroke-width="${f(mm(w))}" stroke-linejoin="round" stroke-linecap="${cap}"${dash ? ` stroke-dasharray="${dash.split(',').map(d => f(mm(Number(d)))).join(',')}"` : ''}`
  const poly = (ps: Point[]) => ps.map(p => `${f(p.x)},${f(p.y)}`).join(' ')
  const label = (cm: number, m?: Meas | null) => `${formatMm(m ? m.mm : Math.round(cm * 10), o.unit)} ${o.unit}`
  const allow = (confirmed: boolean) => o.dimensions && (confirmed ? o.confirmed : o.estimated)

  const out: string[] = []
  /* grid */
  if (o.grid) {
    const step = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find(s => s * k >= 8) ?? 10000
    const g: string[] = []
    for (let x = Math.floor((minX - pad / k) / step) * step; x <= maxX + pad / k; x += step) g.push(`M${f(x)} ${f(minY - pad / k)}V${f(maxY + pad / k)}`)
    for (let y = Math.floor((minY - pad / k) / step) * step; y <= maxY + pad / k; y += step) g.push(`M${f(minX - pad / k)} ${f(y)}H${f(maxX + pad / k)}`)
    out.push(`<path d="${g.join('')}" fill="none" ${stroke(0.15, pal.grid)}/>`)
  }
  /* dimension builder */
  const dimension = (a: Point, b: Point, outward: Point, label_: string, confirmed: boolean, offMm = 8) => {
    const l = len(sub(b, a))
    if (l < 1e-6) return
    const d = unit(sub(b, a)), n = unit(outward), off = mm(offMm)
    const col = confirmed ? pal.conf : pal.est, dash = confirmed ? undefined : '2,1.2'
    const p1 = add(a, mul(n, off)), p2 = add(b, mul(n, off)), gap = mm(1), ext = mm(1.8), tk = mm(1.1)
    const tick = unit(add(d, n))
    const s = stroke(0.2, col, dash)
    out.push(`<path d="M${f(a.x + n.x * gap)} ${f(a.y + n.y * gap)}L${f(p1.x + n.x * ext)} ${f(p1.y + n.y * ext)}M${f(b.x + n.x * gap)} ${f(b.y + n.y * gap)}L${f(p2.x + n.x * ext)} ${f(p2.y + n.y * ext)}M${f(p1.x)} ${f(p1.y)}L${f(p2.x)} ${f(p2.y)}M${f(p1.x - tick.x * tk)} ${f(p1.y - tick.y * tk)}L${f(p1.x + tick.x * tk)} ${f(p1.y + tick.y * tk)}M${f(p2.x - tick.x * tk)} ${f(p2.y - tick.y * tk)}L${f(p2.x + tick.x * tk)} ${f(p2.y + tick.y * tk)}" fill="none" ${s}/>`)
    let ang = deg(Math.atan2(d.y, d.x)); if (ang > 90 || ang <= -90) ang += 180
    const ar = ang * Math.PI / 180, up = { x: Math.sin(ar), y: -Math.cos(ar) }
    const mid = mul(add(p1, p2), 0.5), pos = add(mid, mul(up, mm(0.9)))
    out.push(txt(pos.x, pos.y, label_, mm(2.8), { rot: ang, fill: col }))
  }
  const outwardOf = (ring: Point[], a: Point, b: Point) => {
    const d = unit(sub(b, a)); const n = { x: -d.y, y: d.x }
    return shoelace(ring) >= 0 ? mul(n, -1) : n
  }
  const style = (e: Entity) => {
    if (e.role === 'room') return { w: 0.7, fill: 'none', dash: undefined as string | undefined }
    if (e.role === 'wall') return { w: 1.0, fill: pal.ink, dash: undefined }
    if (e.role === 'cutout') return { w: 0.3, fill: pal.cut, dash: '2,1' }
    if (e.role === 'reference') return { w: 0.25, fill: 'none', dash: '1.5,1.5' }
    return { w: 0.35, fill: pal.fill, dash: undefined }
  }
  const order: Record<string, number> = { room: 0, wall: 1, furniture: 2, custom: 2, cutout: 3, opening: 4, reference: 5, annotation: 6 }
  const sorted = ents.slice().sort((p, q) => (order[p.role] ?? 3) - (order[q.role] ?? 3))
  const dimAfter: (() => void)[] = []
  const labelsAfter: string[] = []

  for (const e of sorted) {
    const st = style(e)
    const fillFor = e.role === 'wall' ? pal.ink : st.fill
    const detail=o.furnitureDimensions!==false||e.role==='room'||e.role==='wall'
    if (e.kind === 'rect' || e.kind === 'wardrobe') {
      const c = corners(e)
      out.push(`<polygon points="${poly(c)}" fill="${fillFor}" ${stroke(st.w, pal.ink, st.dash)}/>`)
      if (e.kind === 'wardrobe') {
        const d = wardrobeDivisions(e)
        if (d.length) out.push(`<path d="${d.map(l => `M${f(l.a.x)} ${f(l.a.y)}L${f(l.b.x)} ${f(l.b.y)}`).join('')}" fill="none" ${stroke(0.25, pal.ink)}/>`)
      }
      if (detail && e.role !== 'annotation' && e.role !== 'reference') {
        const wc = !!e.mw, dc = !!e.md
        dimAfter.push(() => {
          if (allow(wc)) dimension(c[0], c[1], outwardOf(c, c[0], c[1]), label(e.w, e.mw), wc)
          if (allow(dc)) dimension(c[1], c[2], outwardOf(c, c[1], c[2]), label(e.d, e.md), dc)
        })
      }
    } else if (e.kind === 'poly') {
      out.push(e.closed
        ? `<polygon points="${poly(e.pts)}" fill="${fillFor}" ${stroke(st.w, pal.ink, st.dash)}/>`
        : `<polyline points="${poly(e.pts)}" fill="none" ${stroke(st.w, pal.ink, st.dash)}/>`)
      if (detail && e.role !== 'annotation' && e.role !== 'reference') {
        const segs = e.closed ? e.pts.length : e.pts.length - 1
        dimAfter.push(() => {
          if(allow(false))for(const f of e.fillets??[])labelsAfter.push(txt(f.center.x,f.center.y,'R'+label(f.radius),mm(2.7),{fill:pal.est}))
          for (let i = 0; i < segs; i++) {
            const a = e.pts[i], b = e.pts[(i + 1) % e.pts.length], conf = !!e.me[i]
            if(e.fillets?.some(f=>f.segments.includes(i)))continue
            if (len(sub(b, a)) < (conf ? 1 : 8) || !allow(conf)) continue
            dimension(a, b, outwardOf(e.pts, a, b), label(len(sub(b, a)), e.me[i]), conf)
          }
        })
      }
    } else if (e.kind === 'circle') {
      out.push(`<circle cx="${f(e.c.x)}" cy="${f(e.c.y)}" r="${f(e.r)}" fill="${fillFor}" ${stroke(st.w, pal.ink, st.dash)}/>`)
      const conf = !!e.mr
      if (detail && allow(conf)) labelsAfter.push(txt(e.c.x, e.c.y + mm(3.2), `Ø ${label(e.r * 2, e.mr ? { ...e.mr, mm: e.mr.mm * 2 } : null)}`, mm(2.6), { fill: conf ? pal.conf : pal.est }))
    } else if (e.kind === 'arc') {
      out.push(`<path d="${arcPath(e.c, e.r, e.a0, e.a1)}" fill="none" ${stroke(0.4, pal.ink)}/>`)
      if(detail&&allow(!!e.mr))labelsAfter.push(txt(e.c.x,e.c.y,'R'+label(e.r,e.mr),mm(2.7),{fill:e.mr?pal.conf:pal.est}))
    } else if (e.kind === 'free') {
      out.push(`<polyline points="${poly(e.pts)}" fill="none" ${stroke(0.3, pal.ink)}/>`)
    } else if (e.kind === 'text') {
      const size=Math.max(e.size,mm(1.8))
      const color=e.color&&/^#[\da-f]{6}$/i.test(e.color)?e.color:undefined
      const rows=e.text.split('\n').map((row,i)=>txt(e.at.x,e.at.y+i*size*1.25,row,size,{anchor:e.align??'start',fill:color,bold:e.bold})).join('')
      out.push(e.rotation?`<g transform="rotate(${e.rotation} ${f(e.at.x)} ${f(e.at.y)})">${rows}</g>`:rows)
    } else {
      for (const p of openingPrims(doc, e)) {
        if (p.t === 'arc') out.push(`<path d="${arcPath(p.c, p.r, p.a0, p.a1)}" fill="none" ${stroke(0.2, pal.ink, '1.5,1')}/>`)
        else if (p.kind === 'gap') out.push(`<line x1="${f(p.a.x)}" y1="${f(p.a.y)}" x2="${f(p.b.x)}" y2="${f(p.b.y)}" ${stroke(e.role === 'room' ? 0.9 : 1.1, pal.bg, undefined, 'butt')}/>`)
        else out.push(`<line x1="${f(p.a.x)}" y1="${f(p.a.y)}" x2="${f(p.b.x)}" y2="${f(p.b.y)}" ${stroke(p.kind === 'leaf' ? 0.5 : 0.3, pal.ink)}/>`)
      }
    }
    /* names, area, perimeter */
    if ((o.names || o.areas) && (e.kind === 'rect' || e.kind === 'poly' || e.kind === 'circle' || e.kind === 'wardrobe') && e.role !== 'annotation' && e.role !== 'reference' && e.role !== 'wall') {
      const ring = e.kind === 'circle' ? null : ringOf(e)
      const cxs = ring ? ring.map(p => p.x) : e.kind === 'circle' ? [e.c.x - e.r, e.c.x + e.r] : [], cys = ring ? ring.map(p => p.y) : e.kind === 'circle' ? [e.c.y - e.r, e.c.y + e.r] : []
      if (cxs.length) {
        const cx = (Math.min(...cxs) + Math.max(...cxs)) / 2, cy = (Math.min(...cys) + Math.max(...cys)) / 2
        const wmm = (Math.max(...cxs) - Math.min(...cxs)) * k
        if (wmm >= 10) {
          const fs = mm(Math.min(3, Math.max(1.8, wmm / 14))), lines: { s: string; bold?: boolean }[] = []
          if (o.names && e.name && !(e.role==='room'&&o.titleBlock&&e.name===doc.name) && !(e.role==='cutout'&&e.parent&&!detail)) lines.push({ s: e.name, bold: true })
          if (o.areas) {
            const ar = areaOf(e), pm = perimeterOf(e)
            if (ar !== null && e.role !== 'cutout') lines.push({ s: `${(ar / 10000).toFixed(2)} m²` })
            if (pm !== null) lines.push({ s: `P ${formatMm(Math.round(pm * 10), o.unit)} ${o.unit}` })
          }
          const bordered=doc.entities.some(c=>c.parent===e.id&&c.role==='cutout')
          lines.forEach((l, i) => labelsAfter.push(txt(bordered?Math.min(...cxs)+mm(2):cx, (bordered?Math.min(...cys)+mm(4):cy) + (i - (lines.length - 1) / 2) * fs * 1.25 + fs * 0.35, l.s, fs, { bold: l.bold,anchor:bordered?'start':'middle' })))
        }
      }
    }
  }
  /* persistent dimensions (Doc.dims) */
  for (const d of doc.dims as Dim[]) {
    const value=evalDim(doc,d)
    const conf=!!d.meas
    if(!value||!allow(conf))continue
    const {pa,projected}=value,dv=sub(projected,pa)
    dimAfter.push(()=>dimension(pa,projected,{x:-dv.y,y:dv.x},label(value.value,d.meas),conf,12))
  }
  if(o.dimensions)for(const angular of doc.angles??[]){
    const a=edge(doc,angular.a), angle=edgeAngle(doc,angular.a,angular.b)
    if(a&&angle!==null)labelsAfter.push(txt((a[0].x+a[1].x)/2,(a[0].y+a[1].y)/2-mm(3),angle.toFixed(1)+'°',mm(2.7),{fill:pal.conf}))
  }
  dimAfter.forEach(fn => fn())
  out.push(...labelsAfter)

  /* ----- assemble ----- */
  const parts: string[] = []
  parts.push(`<rect width="${f(vbW)}" height="${f(vbH)}" fill="${pal.bg}"/>`)
  parts.push(`<g transform="translate(${f(tx)} ${f(ty)}) scale(${f(k)})">${out.join('')}</g>`)

  /* scale bar (only with a real numeric scale) */
  if (o.scale && o.paper !== 'fit') {
    const lenCm = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(s => s * k >= 20) ?? 5000
    const x0 = 2, y0 = availH - 3, x1 = x0 + lenCm * k
    parts.push(`<path d="M${f(x0)} ${f(y0)}H${f(x1)}M${f(x0)} ${f(y0 - 1.2)}V${f(y0 + 1.2)}M${f(x1)} ${f(y0 - 1.2)}V${f(y0 + 1.2)}" fill="none" stroke="${pal.ink}" stroke-width="0.3"/>`)
    parts.push(txt(x0, y0 - 2, `${formatMm(lenCm * 10, o.unit)} ${o.unit}`, 2.6, { anchor: 'start' }))
  }
  /* title block */
  if (o.titleBlock) {
    const y0 = vbH - tbH, col = vbW * 0.62
    const b: string[] = []
    b.push(`<rect x="0.15" y="${f(y0)}" width="${f(vbW - 0.3)}" height="${f(tbH - 0.15)}" fill="none" stroke="${pal.ink}" stroke-width="0.35"/>`)
    b.push(txt(3, y0 + 7, o.projectName || 'Untitled project', 4.2, { anchor: 'start', bold: true }))
    b.push(txt(3, y0 + 12, doc.name || 'Untitled drawing', 3.2, { anchor: 'start' }))
    b.push(txt(col, y0 + 6, `Date: ${o.date}`, 2.7, { anchor: 'start' }))
    b.push(txt(col, y0 + 10.5, `Unit: ${o.unit}`, 2.7, { anchor: 'start' }))
    b.push(txt(col, y0 + 15, `Scale: ${scaleText}`, 2.7, { anchor: 'start' }))
    const notes = wrapText((o.notes || doc.notes || '').trim(), Math.max(20, Math.floor((vbW - 8) / (2.4 * 0.55))), 3)
    notes.forEach((l, i) => b.push(txt(3, y0 + 19.5 + i * 3.6, l, 2.4, { anchor: 'start' })))
    if (o.paper !== 'fit') b.push(txt(3, y0 + tbH - 2.5, PRINT_ACCURACY_NOTE, 2.1, { anchor: 'start', fill: pal.est }))
    parts.push(`<g>${b.join('')}</g>`)
  }
  const width = Math.round(vbW * PX_PER_MM), height = Math.round(vbH * PX_PER_MM)
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${f(vbW)} ${f(vbH)}" font-family="Arial, Tahoma, 'Noto Sans Arabic', sans-serif">${parts.join('')}</svg>`
  return { svg, width, height, scaleText }
}

/* ============================== DXF ============================== */
const LAYERS = ['ROOM', 'WALLS', 'FURNITURE', 'CUTOUT', 'OPENING', 'ANNOTATION'] as const
type Layer = typeof LAYERS[number]
const layerOf = (e: Entity): Layer => {
  if (e.kind === 'door' || e.kind === 'window') return 'OPENING'
  if (e.kind === 'text' || e.kind === 'free') return 'ANNOTATION'
  switch (e.role) {
    case 'room': return 'ROOM'
    case 'wall': return 'WALLS'
    case 'cutout': return 'CUTOUT'
    case 'annotation': case 'reference': return 'ANNOTATION'
    default: return 'FURNITURE'
  }
}
const dxfNum = (v: number) => Number(v.toFixed(6)).toString()
const dxfText = (s: string) => {
  let r = ''
  for (const ch of s.replace(/[\r\n\t]+/g, ' ')) {
    const cp = ch.codePointAt(0) ?? 32
    r += cp < 32 ? ' ' : cp < 127 ? ch : cp <= 0xffff ? `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}` : ' '
  }
  return r
}
function decodeDxfText(s: string): string { return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))) }

export function docToDxf(doc: Doc): string {
  const rows: (string | number)[] = []
  const push = (code: number, v: string | number) => { rows.push(code, v) }
  const Y = (y: number) => dxfNum(-y)                       // flip Y: DXF is y-up, the document is y-down
  const line = (layer: Layer, a: Point, b: Point) => { push(0, 'LINE'); push(8, layer); push(10, dxfNum(a.x)); push(20, Y(a.y)); push(30, 0); push(11, dxfNum(b.x)); push(21, Y(b.y)); push(31, 0) }
  const circle = (layer: Layer, c: Point, r: number) => { push(0, 'CIRCLE'); push(8, layer); push(10, dxfNum(c.x)); push(20, Y(c.y)); push(30, 0); push(40, dxfNum(r)) }
  const arc = (layer: Layer, c: Point, r: number, a0: number, a1: number) => {
    // clockwise a0->a1 on a y-down plane is counter-clockwise (-a1)->(-a0) after flipping Y
    push(0, 'ARC'); push(8, layer); push(10, dxfNum(c.x)); push(20, Y(c.y)); push(30, 0); push(40, dxfNum(r)); push(50, dxfNum(norm360(-a1))); push(51, dxfNum(norm360(-a0)))
  }
  const ring = (layer: Layer, ps: Point[], closed: boolean) => { const n = closed ? ps.length : ps.length - 1; for (let i = 0; i < n; i++) line(layer, ps[i], ps[(i + 1) % ps.length]) }

  push(0, 'SECTION'); push(2, 'HEADER'); push(9, '$ACADVER'); push(1, 'AC1009'); push(9, '$INSUNITS'); push(70, 5); push(0, 'ENDSEC')
  push(0, 'SECTION'); push(2, 'TABLES')
  push(0, 'TABLE'); push(2, 'LTYPE'); push(70, 1); push(0, 'LTYPE'); push(2, 'CONTINUOUS'); push(70, 0); push(3, 'Solid line'); push(72, 65); push(73, 0); push(40, 0); push(0, 'ENDTAB')
  push(0, 'TABLE'); push(2, 'LAYER'); push(70, LAYERS.length)
  LAYERS.forEach((l, i) => { push(0, 'LAYER'); push(2, l); push(70, 0); push(62, i + 1); push(6, 'CONTINUOUS') })
  push(0, 'ENDTAB'); push(0, 'ENDSEC')
  push(0, 'SECTION'); push(2, 'ENTITIES')
  for (const e of doc.entities) {
    const layer = layerOf(e)
    if (e.kind === 'rect' || e.kind === 'wardrobe') ring(layer, corners(e), true)
    else if (e.kind === 'poly') ring(layer, e.pts, e.closed)
    else if (e.kind === 'free') ring(layer, e.pts, false)
    else if (e.kind === 'circle') circle(layer, e.c, e.r)
    else if (e.kind === 'arc') arc(layer, e.c, e.r, e.a0, e.a1)
    else if (e.kind === 'text') {
      const r=(e.rotation??0)*Math.PI/180
      e.text.split('\n').forEach((row,i)=>{
        const shift=i*e.size*1.25
        push(0,'TEXT');push(8,layer);push(10,dxfNum(e.at.x-shift*Math.sin(r)));push(20,Y(e.at.y+shift*Math.cos(r)));push(30,0)
        push(40,dxfNum(e.size));push(50,dxfNum(-(e.rotation??0)));push(1,dxfText(row))
      })
    }
    else for (const p of openingPrims(doc, e)) { if (p.t === 'line') line(layer, p.a, p.b); else arc(layer, p.c, p.r, p.a0, p.a1) }
  }
  push(0, 'ENDSEC'); push(0, 'EOF')
  let s = ''
  for (let i = 0; i < rows.length; i += 2) s += String(rows[i]).padStart(3, ' ') + '\n' + rows[i + 1] + '\n'
  return s
}

export type DxfParsed = {
  lines: { layer: string; a: Point; b: Point }[]
  circles: { layer: string; c: Point; r: number }[]
  arcs: { layer: string; c: Point; r: number; a0: number; a1: number }[]
  texts: { layer: string; at: Point; text: string }[]
}
/** Minimal reader for what docToDxf writes. By default Y is flipped back so values compare directly with the document. */
export function parseDxfBasic(dxf: string, opts: { flipY?: boolean } = {}): DxfParsed {
  const flip = opts.flipY !== false
  const raw = dxf.split(/\r?\n/)
  const res: DxfParsed = { lines: [], circles: [], arcs: [], texts: [] }
  let section = '', cur: { type: string; codes: Map<number, string> } | null = null
  const flush = () => {
    if (!cur || section !== 'ENTITIES') { cur = null; return }
    const g = (c: number) => Number(cur?.codes.get(c) ?? 'NaN')
    const layer = (cur.codes.get(8) ?? '0').trim()
    const y = (v: number) => flip ? -v + 0 : v
    const P = (cx: number, cy: number): Point => ({ x: g(cx), y: y(g(cy)) })
    if (cur.type === 'LINE') res.lines.push({ layer, a: P(10, 20), b: P(11, 21) })
    else if (cur.type === 'CIRCLE') res.circles.push({ layer, c: P(10, 20), r: g(40) })
    else if (cur.type === 'ARC') {
      const s = g(50), e = g(51)
      res.arcs.push({ layer, c: P(10, 20), r: g(40), a0: flip ? norm360(-e) : s, a1: flip ? norm360(-s) : e })
    } else if (cur.type === 'TEXT') res.texts.push({ layer, at: P(10, 20), text: decodeDxfText(cur.codes.get(1) ?? '') })
    cur = null
  }
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const code = parseInt(raw[i].trim(), 10), val = raw[i + 1].replace(/\r$/, '')
    if (!Number.isFinite(code)) continue
    if (code === 0) {
      flush()
      const v = val.trim()
      if (v === 'SECTION') section = '?'
      else if (v === 'ENDSEC') section = ''
      else if (v === 'EOF') break
      else if (section === 'ENTITIES') cur = { type: v, codes: new Map() }
    } else if (section === '?' && code === 2) section = val.trim()
    else if (cur) cur.codes.set(code, val.trim() === val ? val : code === 1 ? val : val.trim())
  }
  flush()
  return res
}

/* ============================== JSON ============================== */
export function docToJson(docs: Doc[]): string {
  return JSON.stringify({ kind: 'roomform-draft', version: 2, exported: new Date().toISOString(), docs }, null, 2)
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const LIM = 1e6
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const reqNum = (v: unknown, lo = -LIM, hi = LIM): number | null => typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : null
const optNum = (v: unknown, def: number, lo = -LIM, hi = LIM): number => reqNum(v, lo, hi) ?? def
const str = (v: unknown, def = '', max = 2000): string => typeof v === 'string' ? v.slice(0, max) : def
const ROLES: Role[] = ['room', 'wall', 'furniture', 'opening', 'cutout', 'reference', 'annotation', 'custom']
const UNITS: Unit[] = ['mm', 'cm', 'm']
const SIDES: WallSide[] = ['top', 'right', 'bottom', 'left']
const MAX_ENTITIES = 20000, MAX_POINTS = 20000, MAX_DOCS = 500

function parsePoint(v: unknown): Point | null {
  if (!isRec(v)) return null
  const x = reqNum(v.x), y = reqNum(v.y)
  return x === null || y === null ? null : { x, y }
}
function parsePoints(v: unknown): Point[] | null {
  if (!Array.isArray(v) || v.length > MAX_POINTS) return null
  const out: Point[] = []
  for (const p of v) { const q = parsePoint(p); if (!q) return null; out.push(q) }
  return out
}
function parseMeas(v: unknown): Meas | null {
  if (!isRec(v)) return null
  const mmv = reqNum(v.mm, 0, 1e9)
  if (mmv === null || typeof v.unit !== 'string' || !UNITS.includes(v.unit as Unit)) return null
  return { mm: Math.round(mmv), unit: v.unit as Unit, at: optNum(v.at, 0, 0, 1e15) }
}

function parseEntity(raw: unknown, used: Set<string>): { e: Entity | null; why?: string } {
  if (!isRec(raw)) return { e: null, why: 'not an object' }
  const kind = raw.kind
  if (typeof kind !== 'string') return { e: null, why: 'missing kind' }
  let id = str(raw.id, '', 200)
  if (!id || used.has(id)) id = uid()
  const defRole: Role = kind === 'text' || kind === 'free' ? 'annotation' : kind === 'door' || kind === 'window' ? 'opening' : 'furniture'
  const role: Role = typeof raw.role === 'string' && ROLES.includes(raw.role as Role) ? raw.role as Role : defRole
  const base = {
    id, name: str(raw.name, kind, 200), role,
    ...(raw.locked === true ? { locked: true } : {}),
    ...(typeof raw.group === 'string' ? { group: raw.group.slice(0, 200) } : {}),
    ...(typeof raw.parent === 'string' ? { parent: raw.parent.slice(0, 200) } : {}),
    ...(typeof raw.notes === 'string' ? { notes: raw.notes.slice(0, 5000) } : {}),
  }
  const mOpt = (k: string) => raw[k] === undefined ? {} : { [k]: parseMeas(raw[k]) }
  let e: Entity | null = null
  switch (kind) {
    case 'rect': {
      const x = reqNum(raw.x), y = reqNum(raw.y), w = reqNum(raw.w, 0), d = reqNum(raw.d, 0)
      if (x === null || y === null || w === null || d === null) return { e: null, why: 'rect needs numeric x, y, w, d' }
      e = { ...base, kind: 'rect', x, y, w, d, rot: optNum(raw.rot, 0, -3600, 3600), ...(reqNum(raw.h, 0) !== null ? { h: reqNum(raw.h, 0) as number } : {}), ...mOpt('mw'), ...mOpt('md') }
      break
    }
    case 'poly': {
      const ps = parsePoints(raw.pts)
      if (!ps || ps.length < 2) return { e: null, why: 'poly needs at least 2 valid points' }
      const closed = raw.closed === true && ps.length >= 3
      const me: (Meas | null)[] = ps.map((_, i) => Array.isArray(raw.me) ? parseMeas(raw.me[i]) : null)
      const fillets=Array.isArray(raw.fillets)?raw.fillets.filter(isRec).flatMap(f=>{const center=parsePoint(f.center),radius=reqNum(f.radius,.001);return center&&radius!==null&&Array.isArray(f.segments)&&f.segments.every(i=>Number.isInteger(i)&&i>=0&&i<ps.length)?[{center,radius,segments:f.segments as number[]}]:[]}):undefined
      const pendingReadings=isRec(raw.pendingReadings)?Object.fromEntries(Object.entries(raw.pendingReadings).flatMap(([i,m])=>{const v=parseMeas(m);return v&&Number.isInteger(+i)&&+i>=0&&+i<ps.length?[[i,v]]:[]})):undefined
      const angles=isRec(raw.angles)?Object.fromEntries(Object.entries(raw.angles).flatMap(([i,v])=>typeof v==='number'&&Number.isFinite(v)&&Number.isInteger(+i)&&+i>=0&&+i<ps.length?[[i,v]]:[])):undefined
      e = { ...base, kind: 'poly', pts: ps, closed, me, ...(angles&&Object.keys(angles).length?{angles}:{}), ...(fillets?{fillets}:{}),...(pendingReadings?{pendingReadings}:{}), ...(reqNum(raw.h, 0) !== null ? { h: reqNum(raw.h, 0) as number } : {}), ...(reqNum(raw.thickness, 0) !== null ? { thickness: reqNum(raw.thickness, 0) as number } : {}) }
      break
    }
    case 'circle': {
      const c = parsePoint(raw.c), r = reqNum(raw.r, 0)
      if (!c || r === null) return { e: null, why: 'circle needs c and r' }
      e = { ...base, kind: 'circle', c, r, ...(reqNum(raw.h, 0) !== null ? { h: reqNum(raw.h, 0) as number } : {}), ...mOpt('mr') }
      break
    }
    case 'arc': {
      const c = parsePoint(raw.c), r = reqNum(raw.r, 0), a0 = reqNum(raw.a0, -7200, 7200), a1 = reqNum(raw.a1, -7200, 7200)
      if (!c || r === null || a0 === null || a1 === null) return { e: null, why: 'arc needs c, r, a0, a1' }
      e = { ...base, kind: 'arc', c, r, a0, a1, ...mOpt('mr') } as Arc
      break
    }
    case 'text': {
      const at = parsePoint(raw.at)
      if (!at || typeof raw.text !== 'string') return { e: null, why: 'text needs at and text' }
      e = { ...base, kind: 'text', at, text: raw.text.slice(0, 2000), size: optNum(raw.size, 12, 0.1, 10000),
        ...(typeof raw.color==='string'&&/^#[0-9a-f]{6}$/i.test(raw.color)?{color:raw.color}:{}),
        ...(raw.align==='start'||raw.align==='middle'||raw.align==='end'?{align:raw.align}:{}),
        ...(raw.bold===true?{bold:true}:{}), ...(typeof raw.rotation==='number'&&Number.isFinite(raw.rotation)?{rotation:raw.rotation}:{}) }
      break
    }
    case 'free': {
      const ps = parsePoints(raw.pts)
      if (!ps || ps.length < 2) return { e: null, why: 'freehand needs at least 2 valid points' }
      e = { ...base, kind: 'free', pts: ps, width: optNum(raw.width, 2, 0, 1000) }
      break
    }
    case 'door': case 'window': {
      const host = str(raw.host, '', 200)
      const side = typeof raw.side === 'number' && Number.isInteger(raw.side) && raw.side >= 0 && raw.side < 100000 ? raw.side
        : typeof raw.side === 'string' && SIDES.includes(raw.side as WallSide) ? raw.side as WallSide : null
      const offset = reqNum(raw.offset, 0), width = reqNum(raw.width, 0)
      if (!host || side === null || offset === null || width === null) return { e: null, why: `${kind} needs host, side, offset, width` }
      e = {
        ...base, kind, host, side, offset, width, height: optNum(raw.height, kind === 'door' ? 210 : 120, 0), sill: optNum(raw.sill, kind === 'door' ? 0 : 90, 0),
        hinge: raw.hinge === 'end' ? 'end' : 'start', swing: raw.swing === 'out' ? 'out' : 'in',
        ...(raw.sliding === true ? { sliding: true } : {}), ...mOpt('mo'), ...mOpt('mwid'),
      } as Opening
      break
    }
    case 'wardrobe': {
      const x = reqNum(raw.x), y = reqNum(raw.y), w = reqNum(raw.w, 0), d = reqNum(raw.d, 0)
      if (x === null || y === null || w === null || d === null) return { e: null, why: 'wardrobe needs x, y, w, d' }
      const compartments=Array.isArray(raw.compartments)?raw.compartments.slice(0,12).filter(isRec).map(c=>({width:optNum(c.width,60,1),shelves:Math.round(optNum(c.shelves,0,0,20)),drawers:Math.round(optNum(c.drawers,0,0,10)),hanging:c.hanging===true})):undefined
      const n = (k: string, def: number, hi: number) => Math.round(optNum(raw[k], def, 0, hi))
      e = {
        ...base, kind: 'wardrobe', x, y, ...(compartments?{compartments}:{}), rot: optNum(raw.rot, 0, -3600, 3600), w, d, h: optNum(raw.h, 240, 0), upperH: optNum(raw.upperH, 0, 0),
        upperDoors: n('upperDoors', 0, 40), lowerDoors: n('lowerDoors', 2, 40), panel: optNum(raw.panel, 2, 0, 1000), shelves: n('shelves', 0, 100), drawers: n('drawers', 0, 100),
        ...mOpt('mw'), ...mOpt('md'), ...mOpt('mh'), ...mOpt('mu'),
      }
      break
    }
    default: return { e: null, why: `unknown entity kind "${kind.slice(0, 40)}"` }
  }
  used.add(id)
  return { e }
}

const ANCHOR_AT = ['v0', 'v1', 'v2', 'v3', 'center']
function parseAnchor(v: unknown): Anchor | null {
  if (!isRec(v) || typeof v.id !== 'string') return null
  const at = v.at
  if (typeof at === 'string' && ANCHOR_AT.includes(at)) return { id: v.id, at: at as 'center' }
  if (isRec(at)) {
    const edge = reqNum(at.edge, 0, 100000), vertex = reqNum(at.vertex, 0, 100000), pt = parsePoint(at.point)
    if (edge !== null) return { id: v.id, at: { edge: Math.round(edge) } }
    if (vertex !== null) return { id: v.id, at: { vertex: Math.round(vertex) } }
    if (pt) return { id: v.id, at: { point: pt } }
  }
  return null
}
function parseDim(raw: unknown, used: Set<string>): Dim | null {
  if (!isRec(raw)) return null
  const a = parseAnchor(raw.a), b = parseAnchor(raw.b)
  if (!a || !b) return null
  const modes = ['dist', 'h', 'v', 'perp']
  let id = str(raw.id, '', 200)
  if (!id || used.has(id)) id = uid()
  used.add(id)
  const meas = parseMeas(raw.meas)
  return { id, a, b, mode: (typeof raw.mode === 'string' && modes.includes(raw.mode) ? raw.mode : 'dist') as Dim['mode'], moves: raw.moves === 'b' ? 'b' : 'a', ...(meas ? { meas } : {}), ...(typeof raw.label === 'string' ? { label: raw.label.slice(0, 200) } : {}) }
}

function parseDocValue(raw: unknown, index: number, warnings: string[]): Doc | null {
  if (!isRec(raw)) { warnings.push(`Drawing ${index + 1}: not an object, skipped.`); return null }
  if (!Array.isArray(raw.entities)) { warnings.push(`Drawing ${index + 1}: has no entities list, skipped.`); return null }
  const name = str(raw.name, 'Imported drawing', 200) || 'Imported drawing'
  const used = new Set<string>(), entities: Entity[] = []
  const list = raw.entities.slice(0, MAX_ENTITIES)
  if (raw.entities.length > MAX_ENTITIES) warnings.push(`"${name}": only the first ${MAX_ENTITIES} entities were imported.`)
  list.forEach((r, i) => {
    const res = parseEntity(r, used)
    if (res.e) entities.push(res.e); else warnings.push(`"${name}": entity ${i + 1} dropped (${res.why}).`)
  })
  const dims: Dim[] = []
  const dimUsed = new Set<string>()
  if (Array.isArray(raw.dims)) raw.dims.slice(0, MAX_ENTITIES).forEach((r, i) => {
    const d = parseDim(r, dimUsed)
    if (d) dims.push(d); else warnings.push(`"${name}": dimension ${i + 1} dropped (invalid anchors).`)
  })
  const ref=(r:unknown):EdgeRef|null=>isRec(r)&&typeof r.id==='string'&&used.has(r.id)&&typeof r.index==='number'&&Number.isInteger(r.index)&&r.index>=0?{id:r.id,index:r.index}:null
  const rules:Rule[]=['horizontal','vertical','equal','parallel','perpendicular','coincident']
  const constraints:Constraint[]=Array.isArray(raw.constraints)?raw.constraints.slice(0,MAX_ENTITIES).filter(isRec).flatMap(c=>{
    const a=ref(c.a),b=ref(c.b),rule=c.rule as Rule
    return a&&rules.includes(rule)&&(b||rule==='horizontal'||rule==='vertical')?[{a,b:b??undefined,rule}]:[]
  }):[]
  const angles=Array.isArray(raw.angles)?raw.angles.slice(0,MAX_ENTITIES).filter(isRec).flatMap(c=>{
    const a=ref(c.a),b=ref(c.b);return a&&b?[{a,b,id:str(c.id,uid(),200)}]:[]
  }):[]
  const labelOff=isRec(raw.labelOff)?Object.fromEntries(Object.entries(raw.labelOff).filter((entry):entry is [string,number]=>typeof entry[1]==='number'&&Number.isFinite(entry[1]))):undefined
  const now = Date.now()
  const type: ProjectType = typeof raw.type === 'string' && raw.type in PROJECT_TYPES ? raw.type as ProjectType : 'free'
  return {
    v: 2, id: uid(), name, type, created: optNum(raw.created, now, 0, 1e15), updated: optNum(raw.updated, now, 0, 1e15),
    entities, dims, ...(constraints.length?{constraints}:{}),...(angles.length?{angles}:{}),...(labelOff?{labelOff}:{}), ...(typeof raw.notes === 'string' ? { notes: raw.notes.slice(0, 5000) } : {}),
  }
}

/** Defensive importer: never throws. Every returned Doc has a brand-new id so importing always adds copies. */
export function parseDraftJson(text: string): { docs: Doc[]; warnings: string[] } {
  const warnings: string[] = []
  let root: unknown
  try { root = JSON.parse(text) } catch { return { docs: [], warnings: ['The file is not valid JSON.'] } }
  let rawDocs: unknown[]
  if (Array.isArray(root)) rawDocs = root
  else if (isRec(root) && root.kind === 'roomform-draft') {
    if (!Array.isArray(root.docs)) return { docs: [], warnings: ['The RoomForm Draft file has no drawings list.'] }
    if (typeof root.version === 'number' && root.version > 2) warnings.push(`File version ${root.version} is newer than this app understands (2); importing what is readable.`)
    rawDocs = root.docs
  } else if (isRec(root) && Array.isArray(root.entities)) rawDocs = [root]
  else if (isRec(root) && typeof root.kind === 'string') return { docs: [], warnings: [`Unsupported file kind "${root.kind.slice(0, 40)}"; expected "roomform-draft".`] }
  else return { docs: [], warnings: ['This does not look like a RoomForm Draft file.'] }
  if (rawDocs.length > MAX_DOCS) warnings.push(`Only the first ${MAX_DOCS} drawings were imported.`)
  const docs: Doc[] = []
  rawDocs.slice(0, MAX_DOCS).forEach((r, i) => { const d = parseDocValue(r, i, warnings); if (d) docs.push(d) })
  if (!docs.length) warnings.push('No drawings could be imported.')
  return { docs, warnings }
}

/* ============================== file names ============================== */
export function exportFileName(doc: Doc, ext: string): string {
  const base = (doc.name || '').normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().replace(/\s+/g, '-').replace(/^\.+/, '').replace(/[. -]+$/, '').slice(0, 80)
  const e = ext.replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return `${base || 'draft'}${e ? '.' + e : ''}`
}

/* ============================== browser-only helpers (call from UI only) ============================== */
export function svgToPngBlob(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    const img = new Image()
    img.onload = () => {
      try {
        const s = Math.max(0.1, Math.min(scale, 8192 / Math.max(width, height, 1)))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(width * s)); canvas.height = Math.max(1, Math.round(height * s))
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Canvas is not available')
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(b => { URL.revokeObjectURL(url); b ? resolve(b) : reject(new Error('PNG export failed')) }, 'image/png')
      } catch (err) { URL.revokeObjectURL(url); reject(err instanceof Error ? err : new Error(String(err))) }
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not render the drawing')) }
    img.src = url
  })
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function printDrawing(svg: string, o: ExportOptions, title: string): void {
  const paper = o.paper === 'A3' ? 'A3' : 'A4'
  const [pw, ph] = PAPER_MM[paper]
  const [w, h] = o.orientation === 'portrait' ? [ph - 20, pw - 20] : [pw - 20, ph - 20]
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const win = frame.contentWindow, d = frame.contentDocument
  if (!win || !d) { frame.remove(); return }
  const sizing = `width:${w}mm;height:${h}mm`
  d.open()
  d.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${paper} ${o.orientation};margin:10mm}html,body{margin:0;padding:0;background:#fff}svg{display:block;${sizing};max-width:100%}</style></head><body>${svg.replace(/^<\?xml[^>]*\?>\s*/, '').replace(/ width="\d+" height="\d+"/, ' width="100%" height="100%" preserveAspectRatio="xMidYMid meet"')}</body></html>`)
  d.close()
  let done = false
  const cleanup = () => { if (done) return; done = true; frame.remove() }
  win.onafterprint = cleanup
  setTimeout(() => {
    try { win.focus(); win.print() } catch { cleanup() }
    setTimeout(cleanup, 120000)
  }, 60)
}
