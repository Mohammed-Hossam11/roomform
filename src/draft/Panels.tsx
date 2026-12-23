import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { areaOf, formatMm, PROJECT_TYPES, perimeterOf, type Doc, type ProjectType, type Unit } from './model'
import { cutoutIssues, netArea, roomSummaries } from './ops'
import type { DimMode, InputMode, Prefs } from './store'
import { TOLERANCES } from './rooms'

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return <div className={`rf-panel ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
    <div className="rf-panel-head"><b>{title}</b><button type="button" className="rf-icon" aria-label="Close" onClick={onClose}><X /></button></div>
    <div className="rf-panel-body">{children}</div>
  </div>
}
const Seg = <T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) =>
  <div className="rf-seg wide" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button type="button" role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} key={v} onClick={() => onChange(v)}>{t}</button>)}</div>
const Toggle = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) =>
  <label className="rf-toggle"><span>{label}</span><input type="checkbox" role="switch" checked={on} onChange={e => onChange(e.target.checked)} /><i /></label>

export function Settings({ prefs, set, doc, setType, onClose }: { prefs: Prefs; set: (p: Prefs) => void; doc: Doc; setType: (t: ProjectType) => void; onClose: () => void }) {
  const sn = prefs.snap, ps = (k: keyof Prefs['snap'], v: boolean | number) => set({ ...prefs, snap: { ...sn, [k]: v } })
  return <Sheet title="Settings" onClose={onClose}>
    <h4>Units</h4><Seg label="Units" value={prefs.unit} options={[['mm', 'mm'], ['cm', 'cm'], ['m', 'm']]} onChange={unit => set({ ...prefs, unit })} />
    <h4>Dimensions shown</h4><Seg<DimMode> label="Dimension display" value={prefs.dimMode} options={[['hidden', 'Clean'], ['minimal', 'Essential'], ['selected', 'Selected'], ['all', 'All']]} onChange={dimMode => set({ ...prefs, dimMode })} />
    <h4>Input</h4><Seg<InputMode> label="Input mode" value={prefs.inputMode} options={[['auto', 'Automatic'], ['pencil', 'Pencil only'], ['touch', 'Touch'], ['mouse', 'Mouse']]} onChange={inputMode => set({ ...prefs, inputMode })} />
    <p className="rf-note">Automatic: once the Pencil touches the screen, fingers only pan and zoom. Switch to Touch to draw with a finger.</p>
    <h4>Measurement tolerance</h4><Seg label="Measurement tolerance" value={String(prefs.tolerance)} options={TOLERANCES.map(t => [String(t), `${t} cm`])} onChange={v => set({ ...prefs, tolerance: Number(v) })} />
    <p className="rf-note">How far a measured wall may differ from the drawing before it counts as a conflict. Your readings are never changed.</p>
    <h4>Grid</h4>
    <Toggle label="Show grid" on={prefs.grid} onChange={grid => set({ ...prefs, grid })} />
    <Toggle label="Major grid lines" on={prefs.majorGrid} onChange={majorGrid => set({ ...prefs, majorGrid })} />
    <Toggle label="Rulers" on={prefs.rulers} onChange={rulers => set({ ...prefs, rulers })} />
    <Seg label="Grid spacing" value={String(prefs.gridSize)} options={[['1', '1 cm'], ['5', '5 cm'], ['10', '10 cm'], ['50', '50 cm']]} onChange={v => set({ ...prefs, gridSize: Number(v) })} />
    <h4>Snapping</h4>
    <Toggle label="Snap to grid" on={sn.grid} onChange={v => ps('grid', v)} />
    <Toggle label="Corners and ends" on={sn.endpoint} onChange={v => ps('endpoint', v)} />
    <Toggle label="Midpoints" on={sn.midpoint} onChange={v => ps('midpoint', v)} />
    <Toggle label="Crossings" on={sn.intersection} onChange={v => ps('intersection', v)} />
    <Toggle label="Centres" on={sn.center} onChange={v => ps('center', v)} />
    <Toggle label="Perpendicular" on={sn.perpendicular} onChange={v => ps('perpendicular', v)} />
    <Toggle label="Alignment guides" on={sn.align} onChange={v => ps('align', v)} />
    <Toggle label="Angles" on={sn.angle} onChange={v => ps('angle', v)} />
    <Seg label="Angle step" value={String(sn.angleStep)} options={[['15', '15°'], ['30', '30°'], ['45', '45°'], ['90', '90°']]} onChange={v => ps('angleStep', Number(v))} />
    <p className="rf-note">Hold Alt on a keyboard to place a point without snapping.</p>
    <h4>Sketch type</h4>
    <select className="rf-select" aria-label="Sketch type" value={doc.type} onChange={e => setType(e.target.value as ProjectType)}>{Object.entries(PROJECT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
  </Sheet>
}

const m2 = (cm2: number) => (Math.round(cm2 / 100) / 100).toLocaleString('en', { maximumFractionDigits: 2 })
export function Summary({ doc, unit, onClose }: { doc: Doc; unit: Unit; onClose: () => void }) {
  const { rooms, combined, overlap } = roomSummaries(doc)
  const tops = doc.entities.filter(e => e.role === 'furniture' && doc.entities.some(c => c.parent === e.id && c.role === 'cutout'))
  const issues = cutoutIssues(doc)
  const len = (cm: number) => formatMm(Math.round(cm * 10), unit) + ' ' + unit
  return <Sheet title="Areas and totals" onClose={onClose}>
    {!rooms.length && !tops.length && <p className="rf-note">Mark a closed shape as a Room to see its area and perimeter.</p>}
    {rooms.map(r => <div className="rf-stat" key={r.id}><b>{r.name}</b><span>{m2(r.area)} m²</span><span>{len(r.perimeter)} perimeter</span>{r.volume ? <span>{m2(r.volume)} m³</span> : null}</div>)}
    {rooms.length > 1 && <div className="rf-stat total"><b>All rooms combined</b><span>{m2(combined)} m²</span>{overlap && <small>Overlapping parts are counted once.</small>}</div>}
    {tops.map(t => { const n = netArea(doc, t.id); return <div className="rf-stat" key={t.id}><b>{t.name}</b><span>Gross {m2(n.gross)} m²</span><span>Cutouts {m2(n.cut)} m²</span><span>Net {m2(n.net)} m²</span></div> })}
    {issues.map((i, k) => <p className="rf-warn" key={k}>{i.message}</p>)}
    <h4>Objects</h4>
    {doc.entities.filter(e => e.kind !== 'door' && e.kind !== 'window').map(e => <div className="rf-stat small" key={e.id}><b>{e.name}</b><span>{e.role}</span>{areaOf(e) ? <span>{m2(areaOf(e)!)} m²</span> : null}{perimeterOf(e) ? <span>{len(perimeterOf(e)!)}</span> : null}</div>)}
  </Sheet>
}

export function History({ doc, unit, onReuse, onClose }: { doc: Doc; unit: Unit; onReuse: (text: string, unit: Unit) => void; onClose: () => void }) {
  const list = [...(doc.history ?? [])].reverse().slice(0, 30)
  return <Sheet title="Measurement history" onClose={onClose}>
    {!list.length && <p className="rf-note">Values you apply appear here, so you can reuse a reading for a similar edge.</p>}
    {list.map((h, i) => <div className="rf-hist" key={i}><div><b>{formatMm(h.mm, h.unit)} {h.unit}</b><small>{h.label.replace(/ (?:â€”|—) (edge )?/g, (_, edge) => edge ? ' — Edge ' : ' — ')}</small></div><button type="button" className="rf-soft" onClick={() => onReuse(formatMm(h.mm, unit), unit)}>Reuse</button></div>)}
  </Sheet>
}

export function TypePicker({ onPick, onClose }: { onPick: (t: ProjectType) => void; onClose: () => void }) {
  const hint: Record<ProjectType, string> = { room: 'Walls, doors, windows', house: 'Several rooms', furniture: 'A single piece', wardrobe: 'Front, top and side views', kitchen: 'Counters and cutouts', countertop: '300 × 65 with a sink to start', free: 'Anything' }
  return <Sheet title="New sketch" onClose={onClose}>
    <div className="rf-types">{(Object.entries(PROJECT_TYPES) as [ProjectType, { label: string }][]).map(([k, v]) => <button type="button" key={k} onClick={() => onPick(k)}><b>{v.label}</b><small>{hint[k]}</small></button>)}</div>
  </Sheet>
}
