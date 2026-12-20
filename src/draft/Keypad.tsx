import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react'
import { Delete, X, ChevronsRight } from 'lucide-react'
import { formatMm, parseMm, type Unit } from './model'

export type KeypadProps = {
  title: string; subtitle: string; status: 'confirmed' | 'estimated' | 'derived' | 'conflict'
  currentMm: number | null; unit: Unit; onUnit: (u: Unit) => void
  error: string; onClearError: () => void
  onApply: (mm: number, unit: Unit, next: boolean) => void; onCancel: () => void
  canNext?: boolean; onUnlockApply?: { label: string; run: (mm: number, unit: Unit) => void } | null
  initial?: string
  allowZero?: boolean
  onKeepReading?: (mm: number, unit: Unit) => void
}
const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '⌫']
export default function Keypad(p: KeypadProps) {
  const [value, setValue] = useState(p.initial ?? '')
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const reused = useRef(!!p.initial)
  const type = (c: string) => {
    p.onClearError()
    const replace = reused.current; reused.current = false
    setValue(prev => { const v = replace && c !== '⌫' ? '' : prev; return c === '⌫' ? v.slice(0, -1) : c === ',' ? (v.includes('.') ? v : v + '.') : c === '.' ? (v.includes('.') ? v : (v || '0') + '.') : v.length < 12 ? v + c : v })
  }
  const apply = (next: boolean, unlock?: boolean) => {
    const mm = parseMm(value, p.unit)
    if (mm === null || mm < (p.allowZero ? 0 : 1)) return void setBad()
    if (unlock && p.onUnlockApply) p.onUnlockApply.run(mm, p.unit); else p.onApply(mm, p.unit, next)
  }
  const [localError, setLocalError] = useState('')
  const setBad = () => setLocalError(p.unit === 'mm' ? 'Enter whole millimetres.' : p.unit === 'cm' ? 'Enter cm with at most one decimal (whole mm).' : 'Enter metres with at most three decimals (whole mm).')
  useEffect(() => { setLocalError('') }, [value, p.unit])
  const switchUnit = (u: Unit) => {
    if (u === p.unit) return
    const mm = value ? parseMm(value, p.unit) : null
    p.onUnit(u); setValue(mm === null ? '' : formatMm(mm, u))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input,textarea,select') && !t.closest('.rf-keypad')) return
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); type(e.key) }
      else if (e.key === '.' || e.key === ',') { e.preventDefault(); type('.') }
      else if (e.key === 'Backspace') { e.preventDefault(); type('⌫') }
      else if (e.key === 'Enter' && !t.closest('button,select')) { e.preventDefault(); apply(e.shiftKey && !!p.canNext) }
      else if (e.key === 'Escape') { e.preventDefault(); p.onCancel() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  useEffect(() => {
    const orientation = matchMedia('(orientation: portrait)')
    const reset = () => { drag.current = null; setPos(null) }
    orientation.addEventListener('change', reset)
    return () => orientation.removeEventListener('change', reset)
  }, [])
  const startDrag = (e: RPointerEvent) => {
    if (matchMedia('(orientation: portrait)').matches || (e.target as HTMLElement).closest('button')) return
    const r = panel.current!.getBoundingClientRect(), host = panel.current!.parentElement!.getBoundingClientRect()
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setPos({ x: r.left - host.left, y: r.top - host.top })
  }
  const moveDrag = (e: RPointerEvent) => { if (!drag.current) return; const host = panel.current!.parentElement!.getBoundingClientRect(); setPos({ x: e.clientX - host.left - drag.current.dx, y: e.clientY - host.top - drag.current.dy }) }
  const err = p.error || localError
  const style = pos ? { '--kp-x': `${pos.x}px`, '--kp-y': `${pos.y}px` } as CSSProperties : undefined
  const preview = parseMm(value, p.unit)
  return <div ref={panel} className={`rf-keypad${pos ? ' moved' : ''}`} style={style} role="dialog" aria-label={p.title}>
    <div className="rf-kp-head" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      <div><b>{p.title}</b><small><i className={`dot ${p.status}`} />{p.subtitle}</small></div>
      <button type="button" aria-label="Cancel" className="rf-icon" onClick={p.onCancel}><X /></button>
    </div>
    <div className="rf-kp-display">
      <div className={`rf-kp-value ${value ? '' : 'empty'}`} aria-live="polite">{value || (p.currentMm !== null ? formatMm(p.currentMm, p.unit) : '0')}<span>{p.unit}</span></div>
      <div className="rf-seg" role="radiogroup" aria-label="Unit">{(['mm', 'cm', 'm'] as Unit[]).map(u => <button type="button" key={u} role="radio" aria-checked={u === p.unit} className={u === p.unit ? 'on' : ''} onClick={() => switchUnit(u)}>{u}</button>)}</div>
    </div>
    <div className="rf-kp-grid">{KEYS.map(k => <button type="button" key={k} aria-label={k === '⌫' ? 'Backspace' : k === '.' ? 'Decimal point' : k} onClick={() => type(k)}>{k === '⌫' ? <Delete /> : k}</button>)}</div>
    {err && <p className="rf-kp-error" role="alert">{err}</p>}
    <div className="rf-kp-actions">
      <button type="button" className="rf-ghost" onClick={() => { setValue(''); p.onClearError() }}>Clear</button>
      {p.canNext && <button type="button" className="rf-soft" disabled={preview === null} onClick={() => apply(true)}>Apply &amp; next <ChevronsRight /></button>}
      <button type="button" className="rf-apply" disabled={preview === null} onClick={() => apply(false)}>Apply</button>
    </div>
    {p.onKeepReading && p.error && preview !== null && preview > 0 && <button type="button" className="rf-kp-unlock" onClick={() => p.onKeepReading?.(preview,p.unit)}>Keep reading for review</button>}
    {p.onUnlockApply && <button type="button" className="rf-kp-unlock" disabled={preview === null} onClick={() => apply(false, true)}>{p.onUnlockApply.label}</button>}
  </div>
}
