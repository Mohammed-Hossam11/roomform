import { Annotation } from './Annotation'
import { memo } from 'react'
import { corners, outlineOf, type Doc, type Entity, type Point } from './model'
import { openingGeometry } from './ops'

export const COLORS = { canvas: '#091624', geo: '#EDF6FF', selected: '#39D9FF', confirmed: '#64E7FA', estimated: '#FFBD6F', derived: '#8FA6BD', error: '#FF6565', muted: '#9DAFC4' }
type Tx = (p: Point) => Point
const path = (pts: Point[], tx: Tx, closed: boolean) => pts.map((p, i) => { const q = tx(p); return (i ? 'L' : 'M') + q.x.toFixed(2) + ' ' + q.y.toFixed(2) }).join('') + (closed ? 'Z' : '')
const stroke = (e: Entity) => e.role === 'room' ? 3 : e.role === 'reference' ? 1.2 : 2
const dash = (e: Entity) => e.role === 'cutout' ? '7 5' : e.role === 'reference' ? '3 5' : undefined

function Door({ doc, e, tx, z, sel }: { doc: Doc; e: Extract<Entity, { kind: 'door' | 'window' }>; tx: Tx; z: number; sel: boolean }) {
  const g = openingGeometry(doc, e); if (!g) return null
  const a = tx(g.a), b = tx(g.b), n = { x: g.normal.x, y: g.normal.y }, col = sel ? COLORS.selected : COLORS.geo
  const side = e.swing === 'in' ? 1 : -1, wpx = Math.hypot(b.x - a.x, b.y - a.y)
  const gap = <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={COLORS.canvas} strokeWidth={6} />
  if (e.kind === 'window') {
    const o = 2.5, p = (q: Point, k: number) => ({ x: q.x + n.x * k, y: q.y + n.y * k })
    return <g data-open={e.id} opacity={.95}>{gap}{[-o, 0, o].map(k => <line key={k} x1={p(a, k).x} y1={p(a, k).y} x2={p(b, k).x} y2={p(b, k).y} stroke={col} strokeWidth={1.4} />)}</g>
  }
  if (e.sliding) return <g data-open={e.id}>{gap}<line x1={a.x} y1={a.y} x2={(a.x+b.x)/2} y2={(a.y+b.y)/2} stroke={col} strokeWidth={2}/><line x1={(a.x+b.x)/2+n.x*3} y1={(a.y+b.y)/2+n.y*3} x2={b.x+n.x*3} y2={b.y+n.y*3} stroke={col} strokeWidth={2}/></g>
  // hinged door: leaf perpendicular to the wall at the hinge, quarter-circle swing to the other jamb
  const hinge = e.hinge === 'start' ? a : b, free = e.hinge === 'start' ? b : a
  const lead = { x: hinge.x + n.x * side * wpx, y: hinge.y + n.y * side * wpx }
  const sweep = (e.hinge === 'start' ? 1 : -1) * side * (g.dir.x * n.y - g.dir.y * n.x) > 0 ? 1 : 0
  return <g data-open={e.id}>{gap}<line x1={hinge.x} y1={hinge.y} x2={lead.x} y2={lead.y} stroke={col} strokeWidth={2} />
    {!e.sliding && <path d={`M${lead.x} ${lead.y}A${wpx} ${wpx} 0 0 ${sweep} ${free.x} ${free.y}`} fill="none" stroke={col} strokeWidth={1} strokeDasharray="4 4" opacity={.8} />}
    {z > 0 && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={16} />}</g>
}
function Shape({ doc, e, tx, z, sel, bad }: { doc: Doc; e: Entity; tx: Tx; z: number; sel: boolean; bad: boolean }) {
  const col = bad ? COLORS.error : sel ? COLORS.selected : e.role === 'annotation' ? '#C9B6FF' : COLORS.geo
  const common = { stroke: col, strokeWidth: stroke(e) + (sel ? .8 : 0), strokeDasharray: dash(e), fill: 'none', strokeLinejoin: 'round' as const, vectorEffect: undefined }
  const fill = sel ? 'rgba(57,217,255,.08)' : e.role === 'room' ? 'rgba(237,246,255,.035)' : e.role === 'cutout' ? 'rgba(9,22,36,.85)' : e.role === 'furniture' ? 'rgba(237,246,255,.05)' : 'none'
  switch (e.kind) {
    case 'rect': return <path d={path(corners(e), tx, true)} {...common} fill={fill} />
    case 'wardrobe': {
      const c = corners(e), n = Math.max(e.upperDoors, e.lowerDoors, 1)
      const lerp = (p: Point, q: Point, t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
      return <g><path d={path(c, tx, true)} {...common} fill={fill} />{Array.from({ length: n - 1 }, (_, i) => { const t = (i + 1) / n, a = tx(lerp(c[3], c[2], t)), q = tx(lerp(c[0], c[1], t)); return <line key={i} x1={a.x} y1={a.y} x2={q.x} y2={q.y} stroke={col} strokeWidth={1} opacity={.5} /> })}</g>
    }
    case 'poly': return <path d={path(e.pts, tx, e.closed)} {...common} fill={e.closed ? fill : 'none'} />
    case 'circle': { const c = tx(e.c); return <circle cx={c.x} cy={c.y} r={e.r * z} {...common} fill={fill} /> }
    case 'arc': { const c = tx(e.c), r = e.r * z, p = (d: number) => ({ x: c.x + r * Math.cos(d * Math.PI / 180), y: c.y + r * Math.sin(d * Math.PI / 180) }), s = p(e.a0), t = p(e.a1), large = ((e.a1 - e.a0 + 360) % 360) > 180 ? 1 : 0; return <path d={`M${s.x} ${s.y}A${r} ${r} 0 ${large} 1 ${t.x} ${t.y}`} {...common} /> }
    case 'free': return <path d={path(e.pts, tx, false)} stroke={col} strokeWidth={e.width} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={.9} />
    case 'text': return <Annotation item={e} at={tx(e.at)} size={Math.max(11,e.size*z)} color={col} />
    case 'door': case 'window': return <Door doc={doc} e={e} tx={tx} z={z} sel={sel} />
  }
}
export default memo(function Shapes({ doc, selection, bad, tx, z }: { doc: Doc; selection: string[]; bad: string[]; tx: Tx; z: number }) {
  const sel = new Set(selection), badSet = new Set(bad)
  return <g>{doc.entities.map(e => <g key={e.id} data-entity={e.id}><Shape doc={doc} e={e} tx={tx} z={z} sel={sel.has(e.id)} bad={badSet.has(e.id)} /></g>)}</g>
})
export const outlinePts = outlineOf
