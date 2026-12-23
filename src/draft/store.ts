/** Draft persistence: roomform-drafts-v2 (documents) + roomform-drafts-prefs. roomform-drafts-v1 is read for migration and never written. */
import { migrateV1, newDoc, type Doc, type Unit } from './model'
import { defaultSmart, type SmartPrefs } from './smart'
import { DEFAULT_TOLERANCE } from '../apartment/walls'
import { TOLERANCES } from './rooms'

export const KEY_V1 = 'roomform-drafts-v1', KEY_V2 = 'roomform-drafts-v2', KEY_PREFS = 'roomform-drafts-prefs'
export type DimMode = 'minimal' | 'selected' | 'all' | 'hidden'
export type InputMode = 'auto' | 'pencil' | 'touch' | 'mouse'
export type Prefs = {
  unit: Unit; active: number; dimMode: DimMode; inputMode: InputMode
  snapEnabled?: boolean
  /** How far (cm) a confirmed reading may differ from the drawn wall. */
  tolerance: number
  smart: SmartPrefs
  grid: boolean; gridSize: number; majorGrid: boolean; rulers: boolean
  snap: { grid: boolean; endpoint: boolean; midpoint: boolean; intersection: boolean; center: boolean; perpendicular: boolean; angle: boolean; angleStep: number; align: boolean }
}
export const defaultPrefs = (): Prefs => ({ unit: 'cm', active: 0, tolerance: DEFAULT_TOLERANCE, dimMode: 'minimal', inputMode: 'auto', grid: true, smart: defaultSmart(), gridSize: 10, majorGrid: true, rulers: false,
  snap: { grid: false, endpoint: true, midpoint: true, intersection: true, center: true, perpendicular: true, angle: true, angleStep: 45, align: true } })
export function loadPrefs(): Prefs {
  const d = defaultPrefs()
  try {
    const p = JSON.parse(localStorage.getItem(KEY_PREFS) || '{}')
    return { ...d, ...p, tolerance: TOLERANCES.includes(p.tolerance) ? p.tolerance : d.tolerance, dimMode: ['minimal','selected','all','hidden'].includes(p.dimMode) ? p.dimMode : d.dimMode, gridSize: Number.isFinite(p.gridSize) && p.gridSize > 0 ? p.gridSize : d.gridSize, unit: ['mm', 'cm', 'm'].includes(p.unit) ? p.unit : d.unit, active: Number.isInteger(p.active) && p.active >= 0 ? p.active : 0, snap: { ...d.snap, ...(p.snap ?? {}) }, smart: { ...d.smart, ...(p.smart ?? {}) } }
  } catch { return d }
}
export const savePrefs = (p: Prefs) => { try { localStorage.setItem(KEY_PREFS, JSON.stringify(p)) } catch { /* optional */ } }

export type Loaded = { docs: Doc[]; persist: boolean; notice: string }
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const point = (p: { x?: unknown; y?: unknown } | null | undefined) => isNum(p?.x) && isNum(p?.y)
const validDoc = (d: unknown): d is Doc => {
  const x = d as Doc
  return !!x && x.v === 2 && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.entities) && Array.isArray(x.dims) &&
    x.entities.every(e => {
      if (!e || typeof e.id !== 'string' || typeof e.name !== 'string') return false
      switch(e.kind){
        case 'rect': case 'wardrobe': return [e.x,e.y,e.w,e.d,e.rot].every(isNum)
        case 'poly': return Array.isArray(e.pts)&&e.pts.every(point)&&Array.isArray(e.me)
        case 'free': return Array.isArray(e.pts)&&e.pts.every(point)&&isNum(e.width)
        case 'arc': return point(e.c)&&[e.r,e.a0,e.a1].every(isNum)
        case 'circle': return point(e.c)&&isNum(e.r)
        case 'text': return point(e.at)&&typeof e.text==='string'&&isNum(e.size)
        case 'door': case 'window': return typeof e.host==='string'&&[e.width,e.height,e.offset,e.sill].every(isNum)
        default:return false
      }
    }) && x.dims.every(d=>!!d&&typeof d.id==='string'&&!!d.a&&!!d.b)
}
/** Reads v2; migrates v1 once (kept untouched) when v2 does not exist. Unreadable data is backed up before anything is written. */
export function loadDocs(): Loaded {
  let raw: string | null = null, v1: string | null = null
  try { raw = localStorage.getItem(KEY_V2); v1 = localStorage.getItem(KEY_V1) } catch { return { docs: [newDoc('Sketch 1')], persist: false, notice: '' } }
  if (raw) {
    let docs: Doc[] = [], damaged = false
    try { const data = JSON.parse(raw); if (!Array.isArray(data)) throw Error(); for (const d of data) validDoc(d) ? docs.push(d) : (damaged = true) } catch { damaged = true }
    if (!damaged && docs.length) return { docs, persist: true, notice: '' }
    return backup(raw, KEY_V2, docs)
  }
  if (v1) {
    try {
      const data = JSON.parse(v1)
      if (Array.isArray(data) && data.length) {
        const clean = data.filter(s => s && typeof s.name === 'string' && Array.isArray(s.edges)).map(s => ({ name: String(s.name).slice(0, 55), edges: s.edges.filter((e: { a?: { x?: number; y?: number }; b?: { x?: number; y?: number } }) => isNum(e?.a?.x) && isNum(e?.a?.y) && isNum(e?.b?.x) && isNum(e?.b?.y)) }))
        if (clean.length) return { docs: migrateV1(clean), persist: true, notice: clean.length === data.length ? '' : 'Some old sketches were unreadable; the original data was kept.' }
      }
    } catch { /* fall through to a backup of the unreadable v1 value */ }
    return backup(v1, KEY_V1, [])
  }
  return { docs: [newDoc('Sketch 1')], persist: true, notice: '' }
}
function backup(raw: string, key: string, salvaged: Doc[]): Loaded {
  const docs = salvaged.length ? salvaged : [newDoc('Sketch 1')]
  try { localStorage.setItem(`${key}-backup-${Date.now()}`, raw); return { docs, persist: true, notice: 'Some saved sketch data was unreadable. A backup copy was kept.' } }
  catch { return { docs, persist: false, notice: 'Saved sketches could not be backed up, so nothing is saved this session.' } }
}
export function saveDocs(docs: Doc[]): boolean { try { localStorage.setItem(KEY_V2, JSON.stringify(docs)); return true } catch { return false } }
