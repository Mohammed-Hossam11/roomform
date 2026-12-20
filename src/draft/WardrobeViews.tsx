import { useEffect, type KeyboardEvent, type MouseEvent } from 'react'
import { NumberField } from '../ui'
import { X } from 'lucide-react'
import { cmToMm, formatMm } from './model.ts'
import type { Point, Unit, Wardrobe } from './model.ts'
import { wardrobeFigures } from './wardrobeFigures.ts'
import './WardrobeViews.css'

export { wardrobeFigures } from './wardrobeFigures.ts'
export type { WardrobeFigures } from './wardrobeFigures.ts'

type Field = 'wardW' | 'wardD' | 'wardH' | 'wardUpper'
type Anchor = { x: number; y: number } | null
type Props = { w: Wardrobe; unit: Unit; onEdit: (field: Field, anchor: Anchor) => void; onClose: () => void; onConfigure: (w: Wardrobe) => void }

const C = { ok: 'var(--cy,#64E7FA)', est: 'var(--am,#FFBD6F)', ge: 'var(--ge,#EDF6FF)', mt: 'var(--mt,#9DAFC4)' }

/** One architectural dimension line: ticks, extension lines and a label that is tappable when `field` is set. */
type D = { a: Point; b: Point; off: number; label: string; field?: Field; ok?: boolean }

function DimLine({ d, fs, onEdit }: { d: D; fs: number; onEdit: Props['onEdit'] }) {
  const dx = d.b.x - d.a.x, dy = d.b.y - d.a.y, len = Math.hypot(dx, dy) || 1
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux
  const sgn = d.off < 0 ? -1 : 1, gap = fs * 0.35, over = fs * 0.5
  const a2 = { x: d.a.x + nx * d.off, y: d.a.y + ny * d.off }, b2 = { x: d.b.x + nx * d.off, y: d.b.y + ny * d.off }
  const ext = (p: Point, q: Point) => `M${p.x + nx * sgn * gap} ${p.y + ny * sgn * gap}L${q.x + nx * sgn * over} ${q.y + ny * sgn * over}`
  const tick = (q: Point) => `M${q.x - (ux + nx) * fs * 0.3} ${q.y - (uy + ny) * fs * 0.3}L${q.x + (ux + nx) * fs * 0.3} ${q.y + (uy + ny) * fs * 0.3}`
  let ang = Math.atan2(dy, dx) * 180 / Math.PI
  if (ang > 90) ang -= 180
  if (ang <= -90) ang += 180
  const mx = (a2.x + b2.x) / 2, my = (a2.y + b2.y) / 2
  const hw = Math.max(d.label.length * fs * 0.32 + fs * 0.6, fs * 2.2)
  const col = d.field ? (d.ok ? C.ok : C.est) : C.mt
  const interactive = !!d.field
  const fire = (anchor: Anchor) => { if (d.field) onEdit(d.field, anchor) }
  const click = (e: MouseEvent) => fire({ x: e.clientX, y: e.clientY })
  const key = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    fire({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
  }
  return (
    <g className={'wv-dim' + (interactive ? ' wv-dim-tap' : '')} stroke={col} strokeWidth={fs * 0.07} fill="none">
      <path d={ext(d.a, a2) + ext(d.b, b2) + `M${a2.x} ${a2.y}L${b2.x} ${b2.y}` + tick(a2) + tick(b2)} />
      <g transform={`translate(${mx} ${my}) rotate(${ang})`}
        {...(interactive ? { role: 'button', tabIndex: 0, 'aria-label': `Edit ${d.label}`, onClick: click, onKeyDown: key } : {})}>
        <rect x={-hw} y={-fs * 1.9} width={hw * 2} height={fs * 2.7} fill="transparent" stroke="none" />
        <text y={-fs * 0.35} textAnchor="middle" fontSize={fs} fill={col} stroke="none" fontWeight={interactive ? 700 : 500}
          style={{ fontFamily: 'ui-monospace,Consolas,monospace' }}>{d.label}</text>
      </g>
    </g>
  )
}

const line = (x1: number, y1: number, x2: number, y2: number, extra: Record<string, unknown> = {}) => {
  const { key, ...rest } = extra as { key?: string }
  return <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} {...rest} />
}

function View({ title, vb, children }: { title: string; vb: [number, number, number, number]; children: React.ReactNode }) {
  return (
    <section className="wv-card" aria-label={title}>
      <h3 className="wv-h">{title}</h3>
      <svg className="wv-svg" viewBox={vb.join(' ')} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title}>
        {children}
      </svg>
    </section>
  )
}

export default function WardrobeViews({ w, unit, onEdit, onClose, onConfigure }: Props) {
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const fg = wardrobeFigures(w)
  const W = Math.max(1, w.w), H = Math.max(1, w.h), D = Math.max(1, w.d)
  const U = Math.min(Math.max(0, w.upperH), H), p = Math.max(0, w.panel)
  const nU = Math.max(1, Math.round(w.upperDoors || 1)), nL = Math.max(1, Math.round(w.lowerDoors || 1))
  const compartments=w.compartments?.length===nL?w.compartments:Array.from({length:nL},()=>({width:W/nL,shelves:w.shelves,drawers:w.drawers,hanging:false}))
  const sum=compartments.reduce((s,c)=>s+c.width,0)||W
  let start=0
  const sections=compartments.map(c=>{const width=c.width*W/sum,entry={...c,width,start};start+=width;return entry})
  const L = (v: number) => formatMm(cmToMm(v), unit) + unit
  const okW = !!w.mw, okD = !!w.md, okH = !!w.mh, okU = !!w.mu

  /* shared sizing: label font scales with the drawing so it stays legible at every width */
  const mk = (cw: number, ch: number) => Math.max(5, Math.max(cw, ch) * 0.042)
  const geo = (fs: number) => ({ stroke: C.ge, strokeWidth: fs * 0.09, fill: 'none' as const })
  const thin = (fs: number) => ({ stroke: C.mt, strokeWidth: fs * 0.05, fill: 'none' as const })

  /* ---------------- FRONT ---------------- */
  const ff = mk(W, H), fg1 = ff * 2.6
  const frontDims: D[] = [
    { a: { x: 0, y: H }, b: { x: W, y: H }, off: fg1 * 2, label: L(w.w), field: 'wardW', ok: okW },
    { a: { x: 0, y: H }, b: { x: fg.lowerDoorW, y: H }, off: fg1, label: `${nL} × ${L(fg.lowerDoorW)}` },
    { a: { x: W, y: 0 }, b: { x: W, y: H }, off: -fg1 * 2.3, label: L(w.h), field: 'wardH', ok: okH },
    ...(U > 0 ? [{ a: { x: W, y: 0 }, b: { x: W, y: U }, off: -fg1, label: L(w.upperH), field: 'wardUpper' as Field, ok: okU }] : []),
    ...(fg.mainH > 0 ? [{ a: { x: W, y: U }, b: { x: W, y: H }, off: -fg1, label: L(fg.mainH) }] : []),
    ...(U > 0 ? [{ a: { x: 0, y: 0 }, b: { x: fg.upperDoorW, y: 0 }, off: -fg1, label: `${nU} × ${L(fg.upperDoorW)}` }] : []),
  ]
  const front = (
    <View title="Front" vb={[-ff, -fg1 - ff, W + fg1 * 2.3 + ff * 3, H + fg1 * 3 + ff * 2.5]}>
      <rect x={0} y={0} width={W} height={H} {...geo(ff)} />
      {p > 0 && W > 2 * p && H > 2 * p && <rect x={p} y={p} width={W - 2 * p} height={H - 2 * p} {...thin(ff)} />}
      {U > 0 && U < H && line(0, U, W, U, geo(ff))}
      {U>0&&(nU===nL?sections.slice(1).map(s=>s.start):Array.from({length:nU-1},(_,i)=>W*(i+1)/nU)).map(x=>line(x,0,x,U,{key:'u'+x,...thin(ff)}))}
      {sections.map((s,j)=>{const dh=Math.min(20,fg.mainH/(s.drawers+2));return <g key={j}>
        {j>0&&line(s.start,U,s.start,H,thin(ff))}
        {Array.from({length:Math.min(20,s.shelves)},(_,i)=>{const y=U+fg.mainH*(i+1)/(s.shelves+1);return line(s.start+p,y,s.start+s.width-p,y,{key:'s'+i,...thin(ff),strokeDasharray:'3 2'})})}
        {Array.from({length:Math.min(10,s.drawers)},(_,i)=><rect key={'d'+i} x={s.start+p} y={H-p-dh*(i+1)} width={Math.max(0,s.width-2*p)} height={dh} {...thin(ff)}/>)}
        {s.hanging&&line(s.start+p,U+fg.mainH*.12,s.start+s.width-p,U+fg.mainH*.12,geo(ff))}
      </g>})}
      {frontDims.map((d, i) => <DimLine key={i} d={d} fs={ff} onEdit={onEdit} />)}
    </View>
  )

  /* ---------------- TOP ---------------- */
  const tf = mk(W, D), tg = tf * 2.6
  const topDims: D[] = [
    { a: { x: 0, y: D }, b: { x: W, y: D }, off: tg * 2, label: L(w.w), field: 'wardW', ok: okW },
    { a: { x: 0, y: D }, b: { x: fg.lowerDoorW, y: D }, off: tg, label: `${nL} × ${L(fg.lowerDoorW)}` },
    { a: { x: W, y: 0 }, b: { x: W, y: D }, off: -tg, label: L(w.d), field: 'wardD', ok: okD },
  ]
  const top = (
    <View title="Top" vb={[-tf, -tf * 1.5, W + tg + tf * 3.5, D + tg * 2 + tf * 3.5]}>
      <rect x={0} y={0} width={W} height={D} {...geo(tf)} />
      {p > 0 && W > 2 * p && D > 2 * p && <rect x={p} y={p} width={W - 2 * p} height={D - 2 * p} {...thin(tf)} />}
      <text x={W / 2} y={tf * 1.1} textAnchor="middle" fontSize={tf * 0.8} fill={C.mt} stroke="none">back</text>
      {line(0, D, W, D, { stroke: C.ge, strokeWidth: tf * 0.22 })}
      {sections.slice(1).map(s=>line(s.start,p,s.start,D,{key:'t'+s.start,...thin(tf)}))}
      {topDims.map((d, i) => <DimLine key={i} d={d} fs={tf} onEdit={onEdit} />)}
    </View>
  )

  /* ---------------- SIDE ---------------- */
  const sf = mk(D, H), sg = sf * 2.6
  const sideDims: D[] = [
    { a: { x: 0, y: H }, b: { x: D, y: H }, off: sg, label: L(w.d), field: 'wardD', ok: okD },
    { a: { x: D, y: 0 }, b: { x: D, y: H }, off: -sg * 2.3, label: L(w.h), field: 'wardH', ok: okH },
    ...(U > 0 ? [{ a: { x: D, y: 0 }, b: { x: D, y: U }, off: -sg, label: L(w.upperH), field: 'wardUpper' as Field, ok: okU }] : []),
    ...(fg.mainH > 0 ? [{ a: { x: D, y: U }, b: { x: D, y: H }, off: -sg, label: L(fg.mainH) }] : []),
  ]
  const side = (
    <View title="Side" vb={[-sf, -sf * 1.5, D + sg * 2.3 + sf * 3.2, H + sg * 2 + sf * 3]}>
      <rect x={0} y={0} width={D} height={H} {...geo(sf)} />
      {p > 0 && D > 2 * p && H > 2 * p && <rect x={p} y={p} width={D - 2 * p} height={H - 2 * p} {...thin(sf)} />}
      {U > 0 && U < H && line(0, U, D, U, { stroke: C.ge, strokeWidth: sf * 0.09, strokeDasharray: `${sf * 0.8} ${sf * 0.5}` })}
      <text x={D / 2} y={sf * 1.2} textAnchor="middle" fontSize={sf * 0.8} fill={C.mt} stroke="none">front →</text>
      {sideDims.map((d, i) => <DimLine key={i} d={d} fs={sf} onEdit={onEdit} />)}
    </View>
  )

  const chips: { f: Field; name: string; v: number; ok: boolean }[] = [
    { f: 'wardW', name: 'Width', v: w.w, ok: okW },
    { f: 'wardH', name: 'Height', v: w.h, ok: okH },
    { f: 'wardUpper', name: 'Upper', v: w.upperH, ok: okU },
    { f: 'wardD', name: 'Depth', v: w.d, ok: okD },
  ]
  return (
    <aside className="wv-panel" role="region" aria-label="Wardrobe views">
      <header className="wv-head">
        <div className="wv-title">
          <strong>Wardrobe views</strong>
          <span className="wv-sub">{w.name || 'Wardrobe'} · front, top, side</span>
        </div>
        <button type="button" className="wv-x" onClick={onClose} aria-label="Close wardrobe views"><X size={20} aria-hidden /></button>
      </header>
      <div className="wv-body">
        <div className="wv-legend" aria-hidden>
          <span><i className="wv-dot wv-ok" /> confirmed</span>
          <span><i className="wv-dot wv-est" /> estimated</span>
          <span><i className="wv-dot wv-der" /> derived</span>
        </div>
        <div className="wv-chips">
          {chips.map(c => (
            <button key={c.f} type="button" className={'wv-chip ' + (c.ok ? 'wv-ok' : 'wv-est')}
              onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onEdit(c.f, { x: r.left + r.width / 2, y: r.top + r.height / 2 }) }}>
              <span>{c.name}</span><b>{L(c.v)}</b>
            </button>
          ))}
        </div>
        <details className="wv-config"><summary>Doors and compartments</summary>
          <div className="field-grid">
            <NumberField label="Upper doors" value={w.upperDoors} min={1} max={12} suffix="" onChange={n=>onConfigure({...w,upperDoors:Math.round(n)})}/>
            <NumberField label="Lower doors" value={w.lowerDoors} min={1} max={12} suffix="" onChange={n=>onConfigure({...w,lowerDoors:Math.round(n),compartments:undefined})}/>
          </div>
          {sections.map((s,i)=><details key={i}><summary>Section {i+1} · {L(s.width)}</summary><div className="field-grid">
            <NumberField label="Width" value={s.width} min={10} max={nL>1?W-10*(nL-1):W} step={.1} onChange={width=>{if(nL<2)return;const rest=W-s.width;onConfigure({...w,compartments:sections.map(({start:_,...c},j)=>({...c,width:j===i?width:c.width*(W-width)/rest}))})}}/>
            <NumberField label="Shelves" value={s.shelves} min={0} max={20} suffix="" onChange={shelves=>onConfigure({...w,compartments:sections.map(({start:_,...c},j)=>j===i?{...c,shelves:Math.round(shelves)}:c)})}/>
            <NumberField label="Drawers" value={s.drawers} min={0} max={10} suffix="" onChange={drawers=>onConfigure({...w,compartments:sections.map(({start:_,...c},j)=>j===i?{...c,drawers:Math.round(drawers)}:c)})}/>
            <label className="check-row"><input type="checkbox" checked={s.hanging} onChange={e=>onConfigure({...w,compartments:sections.map(({start:_,...c},j)=>j===i?{...c,hanging:e.target.checked}:c)})}/> Hanging section</label>
          </div></details>)}
        </details>
        <div className="wv-views">{front}{side}{top}</div>
        <p className="wv-note">
          Main section {L(fg.mainH)} · inner {L(fg.innerW)} × {L(fg.innerD)} × {L(fg.innerH)} (panel {L(p)}).
          Tap a cyan/amber value to edit it; grey values are derived.
        </p>
      </div>
    </aside>
  )
}
