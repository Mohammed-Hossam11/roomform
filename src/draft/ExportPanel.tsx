import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Doc, Unit } from './model.ts'
import {
  PRINT_ACCURACY_NOTE, defaultExportOptions, docToDxf, docToJson, docToSvg, downloadBlob, exportFileName, printDrawing, svgToPngBlob,
} from './exporter.ts'
import type { ExportOptions } from './exporter.ts'
import './ExportPanel.css'

type Format = 'pdf' | 'png' | 'svg' | 'dxf' | 'json'
const FORMATS: { id: Format; label: string; hint: string }[] = [
  { id: 'pdf', label: 'PDF', hint: 'Opens the print dialog — choose “Save as PDF”.' },
  { id: 'png', label: 'PNG', hint: 'Raster image of the drawing shown below.' },
  { id: 'svg', label: 'SVG', hint: 'Vector drawing, exact to the centimetre.' },
  { id: 'dxf', label: 'DXF', hint: 'CAD file (R12, centimetres). Layout options do not apply.' },
  { id: 'json', label: 'JSON', hint: 'RoomForm Draft backup that can be imported again.' },
]
type BoolKey = 'dimensions' | 'furnitureDimensions' | 'confirmed' | 'estimated' | 'annotations' | 'names' | 'areas' | 'grid' | 'scale' | 'titleBlock'
const CHECKS: { key: BoolKey; label: string }[] = [
  { key: 'dimensions', label: 'Dimensions' }, { key: 'furnitureDimensions', label: 'Furniture dimensions' }, { key: 'confirmed', label: 'Confirmed values' }, { key: 'estimated', label: 'Estimated values' },
  { key: 'annotations', label: 'Annotations' }, { key: 'names', label: 'Object names' }, { key: 'areas', label: 'Areas' },
  { key: 'grid', label: 'Grid' }, { key: 'scale', label: 'Scale bar' }, { key: 'titleBlock', label: 'Title block' },
]
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** The preview SVG: drop the XML prolog and let the CSS frame size it. */
const inlineSvg = (svg: string) => svg.replace(/^<\?xml[^>]*\?>\s*/, '').replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%" preserveAspectRatio="xMidYMid meet"')

type Props = { doc: Doc; docs: Doc[]; unit: Unit; onClose: () => void; onNotice: (msg: string) => void }

export default function ExportPanel({ doc, docs, unit, onClose, onNotice }: Props) {
  const [format, setFormat] = useState<Format>('pdf')
  const [o, setO] = useState<ExportOptions>(() => ({ ...defaultExportOptions(), furnitureDimensions:false, unit, projectName: doc.name || 'RoomForm Draft' }))
  const [scope, setScope] = useState<'all' | 'this'>('this')
  const [pngScale, setPngScale] = useState(2)
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const set = <K extends keyof ExportOptions>(k: K, v: ExportOptions[K]) => setO(p => ({ ...p, [k]: v }))

  useEffect(() => { first.current?.focus() }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  useEffect(() => { setO(p => ({ ...p, projectName: doc.name || p.projectName })) }, [doc.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const built = useMemo(() => {
    try { return { r: docToSvg(doc, o), err: '' } } catch (e) { return { r: null, err: msg(e) } }
  }, [doc, o])
  const layout = format === 'pdf' || format === 'png' || format === 'svg'
  const hint = FORMATS.find(f => f.id === format)!.hint

  async function run() {
    if (busy) return
    setBusy(true)
    try {
      if (format === 'dxf') {
        downloadBlob(exportFileName(doc, 'dxf'), new Blob([docToDxf(doc)], { type: 'application/dxf' }))
        onNotice('DXF exported')
      } else if (format === 'json') {
        const list = scope === 'all' ? docs : [doc]
        downloadBlob(scope === 'all' ? exportFileName({ ...doc, name: 'roomform-drafts' }, 'json') : exportFileName(doc, 'json'),
          new Blob([docToJson(list)], { type: 'application/json' }))
        onNotice(`JSON exported (${list.length} sketch${list.length === 1 ? '' : 'es'})`)
      } else {
        if (!built.r) throw new Error(built.err || 'Could not build the drawing')
        const { svg, width, height } = built.r
        if (format === 'svg') {
          downloadBlob(exportFileName(doc, 'svg'), new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
          onNotice('SVG exported')
        } else if (format === 'png') {
          downloadBlob(exportFileName(doc, 'png'), await svgToPngBlob(svg, width, height, pngScale))
          onNotice('PNG exported')
        } else {
          printDrawing(svg, o, o.projectName || doc.name || 'RoomForm Draft')
          onNotice('Print dialog opened — verify the printed scale')
        }
      }
    } catch (e) { onNotice('Export failed: ' + msg(e)) }
    finally { setBusy(false) }
  }

  return (
    <div className="ex-back" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ex-dlg" role="dialog" aria-modal="true" aria-labelledby="ex-title">
        <header className="ex-head">
          <strong id="ex-title">Export “{doc.name || 'Sketch'}”</strong>
          <button type="button" className="ex-x" onClick={onClose} aria-label="Close export"><X size={20} aria-hidden /></button>
        </header>

        <div className="ex-body">
          <div className="ex-ctl">
            <div className="ex-seg" role="radiogroup" aria-label="Format">
              {FORMATS.map((f, i) => (
                <button key={f.id} ref={i === 0 ? first : undefined} type="button" role="radio" aria-checked={format === f.id}
                  className={'ex-btn' + (format === f.id ? ' on' : '')} onClick={() => setFormat(f.id)}>{f.label}</button>
              ))}
            </div>
            <p className="ex-hint">{hint}</p>

            {format === 'json' && (
              <div className="ex-seg" role="radiogroup" aria-label="JSON contents">
                <button type="button" role="radio" aria-checked={scope === 'this'} className={'ex-btn' + (scope === 'this' ? ' on' : '')} onClick={() => setScope('this')}>This sketch</button>
                <button type="button" role="radio" aria-checked={scope === 'all'} className={'ex-btn' + (scope === 'all' ? ' on' : '')} onClick={() => setScope('all')}>All sketches ({docs.length})</button>
              </div>
            )}

            {layout && (<>
              <div className="ex-row">
                <label className="ex-f">Page
                  <select value={o.paper} onChange={e => set('paper', e.target.value as ExportOptions['paper'])}>
                    <option value="A4">A4</option><option value="A3">A3</option><option value="fit">Fit to drawing</option>
                  </select></label>
                <label className="ex-f">Orientation
                  <select value={o.orientation} onChange={e => set('orientation', e.target.value as ExportOptions['orientation'])}>
                    <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
                  </select></label>
                <label className="ex-f">Units
                  <select value={o.unit} onChange={e => set('unit', e.target.value as Unit)}>
                    <option value="mm">mm</option><option value="cm">cm</option><option value="m">m</option>
                  </select></label>
                <label className="ex-f">Background
                  <select value={o.background} onChange={e => set('background', e.target.value as ExportOptions['background'])}>
                    <option value="white">White (print)</option><option value="dark">Dark</option>
                  </select></label>
                {format === 'png' && (
                  <label className="ex-f">Resolution
                    <select value={pngScale} onChange={e => setPngScale(Number(e.target.value))}>
                      <option value={1}>1× (screen)</option><option value={2}>2×</option><option value={3}>3× (sharp)</option>
                    </select></label>
                )}
              </div>
              <fieldset className="ex-checks">
                <legend>Show on drawing</legend>
                {CHECKS.map(c => (
                  <label key={c.key} className="ex-chk">
                    <input type="checkbox" checked={o[c.key]} onChange={e => set(c.key, e.target.checked)} /><span>{c.label}</span>
                  </label>
                ))}
              </fieldset>
              <div className="ex-row">
                <label className="ex-f ex-grow">Project name
                  <input type="text" value={o.projectName} maxLength={80} onChange={e => set('projectName', e.target.value)} /></label>
                <label className="ex-f">Date
                  <input type="text" value={o.date} maxLength={24} onChange={e => set('date', e.target.value)} /></label>
              </div>
              <label className="ex-f">Notes (title block)
                <textarea rows={2} value={o.notes} maxLength={400} onChange={e => set('notes', e.target.value)} /></label>
            </>)}
          </div>

          <div className="ex-prev">
            <div className="ex-page" style={built.r ? { aspectRatio: `${built.r.width} / ${built.r.height}` } : undefined} aria-label="Drawing preview">
              {built.r
                ? <div className="ex-svg" dangerouslySetInnerHTML={{ __html: inlineSvg(built.r.svg) }} />
                : <p className="ex-err">Preview unavailable: {built.err}</p>}
            </div>
            {built.r && <p className="ex-scale">{built.r.scaleText}</p>}
            <p className="ex-note">{PRINT_ACCURACY_NOTE}</p>
          </div>
        </div>

        <footer className="ex-foot">
          <button type="button" className="ex-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ex-btn ex-go" onClick={run} disabled={busy || (layout && !built.r)}>
            {busy ? 'Working…' : format === 'pdf' ? 'Print / Save PDF' : `Download ${format.toUpperCase()}`}
          </button>
        </footer>
      </div>
    </div>
  )
}
