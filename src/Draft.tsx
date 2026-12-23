import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Undo2, Redo2, Download, Home, MoreHorizontal, Maximize2, Minimize2, MousePointer2, Slash, Spline, RectangleHorizontal, Circle as CircleIcon, Ruler, Hand, DoorOpen, Type, Pencil, Eraser, Scissors, Copy, Trash2, RotateCw, Plus, Minus, ScanLine, ChevronLeft, ChevronRight, Check, SquareDashed, MoveDiagonal, Move, ListChecks, List as ListIcon, PenLine, Shapes as ShapesIcon, SlidersHorizontal } from 'lucide-react'
import TextEditor from './draft/TextEditor'
import { detectRooms, type DetectedRoom } from './apartment/detect'
import { adoptRoom, measureConnected, roomOfSelection } from './draft/rooms'
import { constrain, conflictingRule, edgeAngle, type EdgeRef, type Rule } from './draft/cad'
import { Toast, useDialogs } from './ui'
import GenerateRoomDialog, { type GenerateRoom } from './draft/GenerateRoom'
import Canvas, { type CanvasApi } from './draft/Canvas'
import Keypad from './draft/Keypad'
import { Settings, Summary, History, TypePicker } from './draft/Panels'
import WardrobeViews from './draft/WardrobeViews'
import ExportPanel from './draft/ExportPanel'
import { parseDraftJson } from './draft/exporter'
import { addCutout, addWardrobeAt, convertToPoly, groupEntities, joinLines, offsetEntity, presetFor, renameEntity, roundCorner, setLocked, splitEdge, toPoly } from './draft/edit'
import { dimItems } from './draft/dimsLayout'
import { byId, cmToMm, meas, uid, formatMm, newDoc, PROJECT_TYPES, type Doc, type Point, type ProjectType, type Role, type Text as Annotation, type Unit } from './draft/model'
import { openingRemain, deleteEntities, duplicateEntities, measurables, mirrorEntity, rotateEntity, type Measurable, type Result, type Target } from './draft/ops'
import { loadDocs, loadPrefs, saveDocs, savePrefs, type Prefs } from './draft/store'
import { MORE_GROUPS, PRIMARY, SHAPES, TOOL_HINT, TOOL_LABEL, type Tool } from './draft/tools'
import { applyReading, applyWallAngle, derivedWalls } from './draft/survey'
import { polygonArea } from './draft/geom'
import type { Poly } from './draft/model'
import './draft.css'

const ICON: Record<Tool, typeof Slash> = { smart: PenLine, select: MousePointer2, line: Slash, poly: Spline, rect: RectangleHorizontal, circle: CircleIcon, measure: Ruler, pan: Hand, door: DoorOpen, window: SquareDashed, text: Type, free: Pencil, eraser: Eraser, trim: Scissors, extend: MoveDiagonal, split: Scissors, offset: Copy, fillet: Spline, chamfer: Slash, join: Plus, arc: Spline, angle: MoveDiagonal, dimension: Ruler, rotate: RotateCw, constraint: ScanLine }
type EditFailure = Extract<Result, { ok: false }>
type Session = { title: string; subtitle: string; status: Measurable['status']; currentMm: number | null; focus?: Point; key: string; apply: (mm: number, unit: Unit) => Result; unlock?: { label: string; run: (mm: number, unit: Unit) => Result }; guided?: boolean; keep?: (mm: number, unit: Unit) => void; allowZero?: boolean }
const ROLES: Role[] = ['room', 'wall', 'furniture', 'cutout', 'reference', 'annotation', 'custom']

export default function Draft({ onBack, onCreate }: { onBack: () => void; onCreate: GenerateRoom }) {
  const [loaded] = useState(loadDocs)
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs)
  const [docs, setDocs] = useState(loaded.docs)
  const [active, setActive] = useState(Math.min(prefs.active, loaded.docs.length - 1))
  const doc = docs[active]
  const [past, setPast] = useState<Doc[]>([]), [future, setFuture] = useState<Doc[]>([])
  const [selection, setSelection] = useState<string[]>([])
  const [tool, setToolState] = useState<Tool>(doc.entities.length ? 'select' : 'smart')
  const [multi, setMulti] = useState(false), [resizeMode, setResizeMode] = useState(false)
  const [session, setSession] = useState<Session | null>(null), [kpError, setKpError] = useState<EditFailure | null>(null)
  const [panel, setPanel] = useState<'' | 'settings' | 'summary' | 'history' | 'types' | 'wardrobe' | 'export'>('')
  const [menu, setMenu] = useState(false), [ctxMore, setCtxMore] = useState(false), [flyout, setFlyout] = useState<'' | 'shapes' | 'more'>(''), [polyOpen, setPolyOpen] = useState(false)
  const [qm, setQm] = useState<{ roomId: string; i: number } | null>(null), [smartOptions, setSmartOptions] = useState(false)
  const [guided, setGuided] = useState<{ keys: string[]; i: number } | null>(null)
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null)
  const [creating, setCreating] = useState(false)
  const [annotation, setAnnotation] = useState<Annotation | null>(null)
  const [full, setFull] = useState(false)
  const [saveError, setSaveError] = useState(!loaded.persist)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null)
  const [cadEdge, setCadEdge] = useState<EdgeRef | null>(null)
  const [rule, setRule] = useState<Rule>('horizontal')
  const [dimType, setDimType] = useState<'dist'|'h'|'v'|'circR'|'circD'>('dist')
  const [pickA, setPickA] = useState<string | null>(null)
  const api = useRef<CanvasApi>(null), root = useRef<HTMLDivElement>(null), clip = useRef<string[]>([])
  const dialogs = useDialogs()
  useLayoutEffect(() => {
    const html = document.documentElement
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const previousTheme = theme?.content
    html.classList.add('roomform-draft-open')
    if (theme) theme.content = '#091624'
    return () => {
      html.classList.remove('roomform-draft-open')
      if (theme && previousTheme !== undefined) theme.content = previousTheme
    }
  }, [])
  useEffect(() => {
    const keypad = root.current?.querySelector('.rf-keypad')
    const stage = keypad?.parentElement
    if (!session || !keypad || !stage) return
    const focus = session.focus
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const bounds = keypad.getBoundingClientRect()
        stage.style.setProperty('--rf-keypad-height', `${bounds.height}px`)
        const survey = stage.querySelector('.rf-survey')?.getBoundingClientRect()
        const room = qm ? byId(docNow.current, qm.roomId) : null
        const portrait = matchMedia('(orientation: portrait)').matches
        const tools = portrait && matchMedia('(max-width:899px)').matches
          ? stage.querySelector('.rf-palette')?.getBoundingClientRect()
          : undefined
        if (survey && room?.kind === 'poly') {
          // Quick Measure: keep the whole room, and so the highlighted wall, clear of both panels.
          const area = stage.getBoundingClientRect()
          const sideDock = bounds.left > area.left + area.width / 2
          const rail = stage.querySelector('.rf-palette')?.getBoundingClientRect()
          api.current?.frame(room.pts, {
            left: rail && rail.height > rail.width ? rail.right : area.left,
            right: sideDock ? bounds.left : area.right,
            top: survey.top < area.top + area.height / 2 ? survey.bottom : area.top,
            bottom: sideDock ? area.bottom - 24 : Math.min(bounds.top, tools?.height ? tools.top : bounds.top),
          })
          return
        }
        if (!focus) return
        const occupied = tools
          ? new DOMRect(Math.min(bounds.left, tools.left), tools.top, Math.max(bounds.right, tools.right) - Math.min(bounds.left, tools.left), bounds.bottom - tools.top)
          : bounds
        api.current?.reveal(focus, occupied, portrait)
      })
    })
    observer.observe(stage)
    observer.observe(keypad)
    return () => { observer.disconnect(); cancelAnimationFrame(frame); stage.style.removeProperty('--rf-keypad-height') }
  }, [session])
  const say = useCallback((text: string, tone: 'info' | 'error' = 'info') => setNotice({ text, tone }), [])
  useEffect(() => { if (loaded.notice) say(loaded.notice, 'error') }, [loaded.notice, say])
  const setPrefs = (p: Prefs) => { setPrefsState(p); savePrefs({ ...p, active }) }
  useEffect(() => { if (loaded.persist) setSaveError(!saveDocs(docs)) }, [docs, loaded.persist])
  useEffect(() => { savePrefs({ ...prefs, active }) }, [active])  // eslint-disable-line react-hooks/exhaustive-deps
  const unit = prefs.unit
  const setTool = (t: Tool) => { setToolState(t); setPickA(null); setCadEdge(null); setFlyout(''); setSession(null); setSmartOptions(false); if (t !== 'select') setQm(null) }

  /* ---------- document history ---------- */
  const replace = (d: Doc) => setDocs(all => all.map((x, i) => i === active ? d : x))
  function commit(d: Doc, label?: string) { const conflict=conflictingRule(d); if(conflict && conflict!==conflictingRule(doc)){say('This edit conflicts with the '+conflict.rule+' constraint. Remove it before editing.','error');return} setPast(p => [...p.slice(-59), doc]); setFuture([]); replace(d); if (label) say(label) }
  function undo() { if (!past.length) return; setFuture(f => [doc, ...f]); replace(past[past.length - 1]); setPast(p => p.slice(0, -1)); setSelection([]); setSession(null) }
  function redo() { if (!future.length) return; setPast(p => [...p, doc]); replace(future[0]); setFuture(f => f.slice(1)); setSelection([]); setSession(null) }
  function switchTo(i: number, list = docs) { setActive(i); setPast([]); setFuture([]); setSelection([]); setSession(null); setGuided(null); setToolState(list[i].entities.length ? 'select' : 'smart'); setQm(null) }
  const ents = selection.map(id => byId(doc, id)).filter(Boolean) as NonNullable<ReturnType<typeof byId>>[]
  const one = ents.length === 1 ? ents[0] : null
  const docNow = useRef(doc); docNow.current = doc
  const detection = useMemo(() => detectRooms(doc), [doc])
  const rooms = detection.rooms

  /* ---------- measurement sessions (the floating keypad) ---------- */
  const keyOf = (d: Doc, t: Target) => { const s = JSON.stringify(t); return dimItems(d, 'all', [], unit, '', prefs.tolerance).find(i => i.target && JSON.stringify(i.target) === s) }
  function openFor(d: Doc, t: Target, guidedRun: boolean) {
    const m = measurables(d).find(x => x.key === JSON.stringify(t)); if (!m) return
    const it = keyOf(d, t)
    setKpError(null); setPickA(null)
    const exec = (mm: number, u: Unit, unlock?: boolean): Result => {
      const r = measureConnected(d, t, mm, { unit: u, unlock })
      // A room wall that cannot move on its own may still close by re-estimating several unmeasured walls.
      if (!r.ok && !unlock && t.kind === 'polyEdge' && byId(d, t.id)?.role === 'room') { const s = applyReading(d, t.id, t.index, mm, u, false, prefs.tolerance); if (s.ok) return s }
      return r
    }
    setSession({
      allowZero: ['opOffset','opRemain','opSill','cutout','dim'].includes(t.kind),
      keep: t.kind==='polyEdge'&&byId(d,t.id)?.role==='room' ? (mm,u) => {
        commit({...d,entities:d.entities.map(e => e.kind==='poly'&&e.id===t.id ? {...e,pendingReadings:{...e.pendingReadings,[t.index]:meas(mm,u)}}:e)}, 'Reading kept for closure review')
        setSession(null);setKpError(null);setPrefill(null)
      } : undefined,
      title: m.label, status: m.status, currentMm: m.mm ?? cmToMm(m.cm), focus: it && { x: (it.a.x + it.b.x) / 2, y: (it.a.y + it.b.y) / 2 }, key: it?.key ?? '', guided: guidedRun,
      subtitle: m.status === 'confirmed' ? `Confirmed ${formatMm(m.mm ?? cmToMm(m.cm), unit)} ${unit}` : m.status === 'derived' ? 'Calculated from other measurements' : `Estimated ${formatMm(cmToMm(m.cm), unit)} ${unit}. Enter the measured value.`,
      apply: (mm: number, u: Unit) => exec(mm, u), unlock: t.kind === 'polyEdge' ? { label: 'Unlock conflicting readings and apply', run: (mm: number, u: Unit) => exec(mm, u, true) } : undefined,
    })
  }
  function run(r: Result, label?: string): boolean {
    if (!r.ok) { setKpError(r); say(r.message, 'error'); return false }
    commit(r.doc, r.note ?? label); return true
  }
  function applyKeypad(mm: number, u: Unit, next: boolean) {
    if (!session) return
    const r = session.apply(mm, u)
    if (!r.ok) { setKpError(r); return }
    setPrefill(null)
    const d: Doc = { ...r.doc, history: [...(r.doc.history ?? []).slice(-49), { label: session.title, entity: '', mm, unit: u, at: Date.now() }] }
    commit(d, r.note ?? `${session.title}: ${formatMm(mm, u)} ${u} confirmed`)
    if (qm) {
      const room = byId(d, qm.roomId)
      if (room?.kind !== 'poly') { setSession(null); return setQm(null) }
      if (!next) return openWall(d, qm.roomId, qm.i)
      const to = nextWall(room, qm.i)
      if (to === null) {
        // This room is finished: carry on with the next one that still needs readings.
        for (const other of detectRooms(d).rooms) {
          // Rectangles and wall-line rooms become outlines only when measured, so look at the detected shape.
          const shape: Poly = { kind: 'poly', id: other.entity, name: other.name, role: 'room', pts: other.pts, closed: true, me: other.me }
          if (other.entity !== qm.roomId && nextWall(shape, shape.pts.length - 1) !== null) { say(`${room.name} is done. Now measuring ${other.name}.`); return measureRoom(d, other) }
        }
        setSession(null); setQm(null); return say('Every wall is measured or follows from your readings.')
      }
      return openWall(d, qm.roomId, to)
    }
    const g = session.guided && guided
    setSession(null)
    if (g && next) {
      if (guided.i + 1 >= guided.keys.length) { setGuided(null); say('All measurements entered.') } else stepGuided(guided.i + 1, d, guided.keys)
    }
  }
  const guidedList = (d: Doc) => measurables(d).filter(m => m.status === 'estimated' && !['dim','circD','opRemain','opSill','opHeight'].includes(m.target.kind)).map(m => m.key)
  function startGuided() {
    setQm(null)
    const keys = guidedList(doc)
    if (!keys.length) return say('Everything is already confirmed.')
    setSelection([]); setGuided({ keys, i: 0 }); stepGuided(0, doc, keys)
  }
  function stepGuided(i: number, d: Doc, keys: string[]) { setGuided({ keys, i }); if (keys[i]) setTimeout(() => openFor(d, JSON.parse(keys[i]) as Target, true), 0) }
  const stepTo = (delta: number) => { if (guided) stepGuided(Math.max(0, Math.min(guided.keys.length - 1, guided.i + delta)), doc, guided.keys) }
  const guidedLabel = guided ? measurables(doc).find(m => m.key === guided.keys[guided.i])?.label : ''

  /* ---------- Quick Measure: walk the room wall by wall ---------- */
  const nextWall = (room: Poly, from: number) => {
    const derived = derivedWalls(room), n = room.pts.length
    for (let k = 1; k <= n; k++) { const i = (from + k) % n; if (!room.me[i] && !derived.has(i)) return i }
    return null
  }
  function openWall(d: Doc, roomId: string, i: number) {
    const room = byId(d, roomId)
    if (room?.kind !== 'poly') return setQm(null)
    const n = room.pts.length, a = room.pts[i], b = room.pts[(i + 1) % n], cm = Math.hypot(b.x - a.x, b.y - a.y)
    const status = room.me[i] ? 'confirmed' : derivedWalls(room).has(i) ? 'derived' : 'estimated'
    const mm = room.me[i]?.mm ?? cmToMm(cm), value = `${formatMm(mm, unit)} ${unit}`
    const name = detectRooms(d).rooms.find(r => r.entity === roomId)?.name ?? room.name
    const keep = (mm: number, u: Unit) => { commit({ ...d, entities: d.entities.map(e => e.id === roomId && e.kind === 'poly' ? { ...e, pendingReadings: { ...e.pendingReadings, [i]: meas(mm, u) } } : e) }, 'Reading kept for review'); setKpError(null) }
    setKpError(null); setPrefill(null); setSelection([]); setToolState('select'); setQm({ roomId, i })
    setSession({
      title: `${name} — Wall ${i + 1} of ${n}`, status, currentMm: mm, guided: true, keep,
      subtitle: status === 'confirmed' ? `Confirmed ${value}` : status === 'derived' ? `${value}, calculated from your other readings` : `Estimated ${value}. Enter the measured length.`,
      focus: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, key: `${roomId}:e${i}`,
      apply: (mm: number, u: Unit) => applyReading(d, roomId, i, mm, u, false, prefs.tolerance),
      unlock: { label: 'Clear the conflicting reading and apply', run: (mm: number, u: Unit) => applyReading(d, roomId, i, mm, u, true, prefs.tolerance) },
    })
  }
  /** Opens Quick Measure on one room, first turning a rectangle or separate wall lines into an editable outline. */
  function measureRoom(d: Doc, room: DetectedRoom) {
    const made = adoptRoom(d, room)
    let next = made.doc
    if (byId(next, made.id)?.kind === 'rect') { const r = convertToPoly(next, made.id); if (!r.ok) return say(r.message, 'error'); next = r.doc }
    const poly = byId(next, made.id)
    if (poly?.kind !== 'poly') return say('Draw a closed room outline first, then tap Quick Measure.', 'error')
    // `d !== doc` means this same tap already committed one edit: keep both in that one undo step.
    if (next !== d) d === doc ? commit(next) : replace(next)
    if (made.dropped) say(`${made.dropped} pinned measurement${made.dropped > 1 ? 's' : ''} on the old wall lines ${made.dropped > 1 ? 'were' : 'was'} removed. Undo restores.`)
    openWall(next, poly.id, nextWall(poly, poly.pts.length - 1) ?? 0)
  }
  function quickMeasure() {
    const room = roomOfSelection(rooms, selection) ?? [...rooms].sort((a, b) => polygonArea(b.pts) - polygonArea(a.pts))[0]
    setMenu(false); setGuided(null)
    if (!room) return say('Draw a closed room outline first, then tap Quick Measure.', 'error')
    measureRoom(doc, room)
  }
  async function renameRoom(room: DetectedRoom) {
    const value = await dialogs.prompt({ title: 'Rename room', label: 'Room name', initial: room.name })
    if (!value?.trim()) return
    const made = adoptRoom(docNow.current, room)
    const next = renameEntity(made.doc, made.id, value.trim().slice(0, 40))
    // Mark it as a room, so a name such as "Dining table area" can never turn it into furniture.
    commit({ ...next, entities: next.entities.map(e => e.id === made.id ? { ...e, role: 'room' as const } : e) })
    setSelection([made.id])
    if (made.dropped) say('Pinned measurements on the old wall lines were removed. Undo restores them.')
  }
  const qmRoom = qm ? byId(doc, qm.roomId) : null
  const qmPoly = qmRoom?.kind === 'poly' ? qmRoom : null
  const qmDerived = qmPoly ? derivedWalls(qmPoly) : null
  const qmDone = qmPoly ? qmPoly.pts.filter((_, i) => qmPoly.me[i] || qmDerived!.has(i)).length : 0
  const qmEdge = qmPoly && qm ? (() => { const a = qmPoly.pts[qm.i], b = qmPoly.pts[(qm.i + 1) % qmPoly.pts.length]; return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI })() : 0
  async function setWallAngle() {
    if (!qm) return
    const value = await dialogs.prompt({ title: `Angle of wall ${qm.i + 1}`, label: 'Degrees clockwise from the horizontal', initial: qmEdge.toFixed(1), validate: v => v.trim() && Math.abs(Number(v)) <= 360 ? null : 'Enter an angle from -360 to 360.' })
    if (value === null) return
    const r = applyWallAngle(doc, qm.roomId, qm.i, Number(value), prefs.tolerance)
    if (!r.ok) return say(r.message, 'error')
    commit(r.doc, 'Wall angle set'); openWall(r.doc, qm.roomId, qm.i)
  }

  /* ---------- tool picks (split / offset / fillet / chamfer / join) ---------- */
  function ask(title: string, subtitle: string, apply: (cm: number) => Result, focus: Point) {
    setKpError(null)
    setSession({ title, subtitle, status: 'estimated', currentMm: null, focus, key: '', apply: mm => apply(mm / 10) })
  }
  function onPick(t: Tool, hit: { id: string; part: string; index: number }, at: Point) {
    if (t==='constraint'||t==='angle') {
      if(hit.part!=='edge')return say('Tap along an edge.','error')
      const ref={id:hit.id,index:hit.index}
      if(t==='constraint'&&(rule==='horizontal'||rule==='vertical')){run(constrain(doc,rule,ref));return}
      if(!cadEdge){setCadEdge(ref);return}
      setCadEdge(null)
      if(t==='constraint'){run(constrain(doc,rule,cadEdge,ref));return}
      const angle=edgeAngle(doc,cadEdge,ref)
      if(angle===null)return
      const item={id:uid(),a:cadEdge,b:ref}
      commit({...doc,angles:[...(doc.angles??[]),item]},'Angle pinned')
      return
    }
    const e = byId(doc, hit.id); if (!e) return
    if (t === 'join') {
      if (!pickA) { setPickA(e.id); setSelection([e.id]); return say('Now tap the line that touches it.') }
      const a = pickA; setPickA(null); if (run(joinLines(doc, a, e.id))) setSelection([a]); return
    }
    if (e.locked) return say(`${e.name} is locked.`, 'error')
    setSelection([e.id])
    if (t === 'split') {
      if (hit.part === 'body') return say('Tap an edge or line, not the inside.', 'error')
      const p = toPoly(e); if (!p) return say('Split works on lines and outlines.', 'error')
      const a = p.pts[hit.index], b = p.pts[(hit.index + 1) % p.pts.length], len = Math.hypot(b.x - a.x, b.y - a.y)
      ask('Split at…', `Distance from the start of this ${formatMm(cmToMm(len), unit)} ${unit} edge`, cm => splitEdge(doc, e.id, hit.index, cm), at)
    } else if (t === 'offset') ask('Offset by…', 'A copy is added, outside the shape', cm => offsetEntity(doc, e.id, cm), at)
    else if (t === 'fillet' || t === 'chamfer') {
      if (hit.part !== 'vertex') return say('Tap a corner.', 'error')
      ask(t === 'fillet' ? 'Round corner: radius' : 'Cut corner: distance', 'Measured along both edges', cm => roundCorner(doc, e.id, hit.index, cm, t), at)
    }
  }
  function askText(at: Point) {
    setAnnotation({ kind:'text', id:Math.random().toString(36).slice(2), name:'Note', role:'annotation', at, text:'', size:14 })
  }

  /* ---------- actions on the selection ---------- */
  const lockedSel = ents.some(e => e.locked)
  async function removeSel() {
    if (!ents.length) return
    const names = ents.map(e => e.name).join(', ')
    if (ents.length > 1 || ents[0].role === 'room') { if (!(await dialogs.confirm({ title: `Delete ${ents.length > 1 ? ents.length + ' objects' : ents[0].name}?`, message: names + ', and anything attached to it. You can undo this.', confirmLabel: 'Delete', danger: true }))) return }
    commit(deleteEntities(doc, selection), `Deleted ${names}`); setSelection([])
  }
  function dup() { const r = duplicateEntities(doc, selection); commit(r.doc, 'Duplicated'); setSelection(r.ids) }
  async function rotateExact() {
    const v = await dialogs.prompt({ title: 'Rotate', label: 'Angle in degrees (clockwise)', initial: '45', validate: s => Number.isFinite(Number(s)) && Number(s) !== 0 ? null : 'Enter an angle, e.g. 30 or -15.' })
    if (v && one) run(rotateEntity(doc, one.id, Number(v)))
  }
  async function renameSel() { if (!one) return; const room = rooms.find(r => r.entity === one.id); if (room) return renameRoom(room); if (one.kind==='text') { setAnnotation(one); return } const v = await dialogs.prompt({ title: 'Rename', label: 'Name', initial: one.name }); if (v?.trim()) commit(renameEntity(doc, one.id, v.trim().slice(0, 40))) }
  const keys = useRef({ undo, redo, dup, removeSel }); keys.current = { undo, redo, dup, removeSel }
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,[role=dialog]') || dialogs.open) return
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) keys.current.redo(); else keys.current.undo() }
      else if (mod && k === 'y') { e.preventDefault(); keys.current.redo() }
      else if (mod && k === 'c') clip.current = selection
      else if (mod && k === 'v' && clip.current.length) { e.preventDefault(); const r = duplicateEntities(doc, clip.current); commit(r.doc, 'Pasted'); setSelection(r.ids) }
      else if (mod && k === 'd') { e.preventDefault(); keys.current.dup() }
      else if ((k === 'delete' || k === 'backspace') && selection.length && !session) { e.preventDefault(); void keys.current.removeSel() }
      else if (!mod && !session && !e.altKey) { const m: Record<string, Tool> = { v: 'select', l: 'line', p: 'poly', r: 'rect', c: 'circle', m: 'measure', s: 'smart', h: 'pan', d: 'door', w: 'window', e: 'eraser' }; if (m[k]) setTool(m[k]) }
    }
    window.addEventListener('keydown', kd); return () => window.removeEventListener('keydown', kd)
  })

  /* ---------- sketches and project ---------- */
  function newSketch(t: ProjectType) {
    const d = presetFor(t, newDoc(`${PROJECT_TYPES[t].label} ${docs.length + 1}`, t)), next = [...docs, d]
    setDocs(next); setPanel(''); switchTo(next.length - 1, next)
  }
  async function removeSketch() {
    if (!(await dialogs.confirm({ title: 'Delete this sketch?', message: `“${doc.name}” and its measurements will be removed from this device. Your RoomForm rooms are not affected.`, confirmLabel: 'Delete sketch', danger: true }))) return
    const rest = docs.filter((_, i) => i !== active), next = rest.length ? rest : [newDoc('Sketch 1')]
    setDocs(next); switchTo(Math.min(active, next.length - 1), next)
  }
  function duplicateSketch() { const c = { ...doc, id: Math.random().toString(36).slice(2), name: doc.name + ' copy', created: Date.now(), updated: Date.now() }; const next = [...docs, c]; setDocs(next); switchTo(next.length - 1, next) }
  async function importFile(f: File) {
    try {
      const r = parseDraftJson(await f.text())
      if (!r.docs.length) return say('No sketches found in that file.', 'error')
      const next = [...docs, ...r.docs]; setDocs(next); switchTo(next.length - 1, next)
      say(`Imported ${r.docs.length} sketch${r.docs.length > 1 ? 'es' : ''} as copies.${r.warnings.length ? ' ' + r.warnings[0] : ''}`)
    } catch { say('That file could not be read.', 'error') }
  }
  const startCreate = () => { setMenu(false); setCreating(true) }
  function fullscreen() { const el = root.current!; if (document.fullscreenElement) void document.exitFullscreen(); else if (el.requestFullscreen) void el.requestFullscreen().catch(() => setFull(f => !f)); else setFull(f => !f) }
  useEffect(() => { const h = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', h); return () => document.removeEventListener('fullscreenchange', h) }, [])
  useEffect(() => {
    if (!flyout && !smartOptions) return
    const esc = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; e.stopImmediatePropagation(); setFlyout(''); setSmartOptions(false) }
    window.addEventListener('keydown', esc, true); return () => window.removeEventListener('keydown', esc, true)
  }, [flyout, smartOptions])
  const wardrobe = ents.find(e => e.kind === 'wardrobe') ?? doc.entities.find(e => e.kind === 'wardrobe')
  const hasRoom = rooms.length > 0
  // Also enabled when something is wrong, so the dialog can say what.
  const canGenerate = hasRoom || detection.issues.some(i => i.blocking)
  const highlight = session?.key || (qm ? `${qm.roomId}:e${qm.i}` : null) || (guided && guided.keys[guided.i] ? keyOf(doc, JSON.parse(guided.keys[guided.i]) as Target)?.key ?? null : null)

  const inMore = MORE_GROUPS.some(([, list]) => list.includes(tool))
  const Tb = ({ t }: { t: Tool }) => { const I = ICON[t]; return <button type="button" className={`rf-tool ${tool === t ? 'on' : ''}`} aria-pressed={tool === t} aria-label={TOOL_LABEL[t]} title={TOOL_LABEL[t]} onClick={() => setTool(t)}><I /><span>{TOOL_LABEL[t]}</span></button> }
  const Fly = ({ id, label, name, active, icon: I }: { id: 'shapes' | 'more'; label: string; name: string; active: boolean; icon: typeof Slash }) => <button type="button" className={`rf-tool ${active || flyout === id ? 'on' : ''}`} aria-expanded={flyout === id} aria-label={name} onClick={() => setFlyout(f => f === id ? '' : id)}><I /><span>{label}</span></button>
  const smart = prefs.smart, setSmart = (patch: Partial<typeof smart>) => setPrefs({ ...prefs, smart: { ...smart, ...patch } })

  return <div className={`rf-draft ${full ? 'full' : ''}`} ref={root} data-tool={tool}>
    <header className="rf-head">
      <button type="button" className="rf-icon" aria-label="Back to RoomForm" onClick={onBack}><ArrowLeft /></button>
      <input className="rf-name" aria-label="Sketch name" maxLength={55} value={doc.name} onChange={e => replace({ ...doc, name: e.target.value })} />
      <span className="rf-sel-wrap hide-m"><ListIcon /><select title="Switch sketch" aria-label="Saved sketches" value={active} onChange={e => switchTo(+e.target.value)}>{docs.map((d, i) => <option key={d.id} value={i}>{d.name}</option>)}</select></span>
      <button type="button" className="rf-icon" aria-label="Undo" disabled={!past.length} onClick={undo}><Undo2 /></button>
      <button type="button" className="rf-icon" aria-label="Redo" disabled={!future.length} onClick={redo}><Redo2 /></button>
      <div className="rf-seg hide-s" role="radiogroup" aria-label="Units">{(['mm', 'cm', 'm'] as Unit[]).map(u => <button type="button" role="radio" aria-checked={u === unit} className={u === unit ? 'on' : ''} key={u} onClick={() => setPrefs({ ...prefs, unit: u })}>{u}</button>)}</div>
      <button type="button" className="rf-btn hide-s" onClick={() => setPanel('export')}><Download /> Export</button>
      <button type="button" className="rf-btn accent" aria-label="Generate 3D" disabled={!canGenerate} title={canGenerate ? '' : 'Mark a closed shape as Room first'} onClick={startCreate}><Home /><span>Generate 3D</span></button>
      <div className="rf-menu-wrap">
        <button type="button" className="rf-icon" aria-label="More" aria-expanded={menu} onClick={() => setMenu(m => !m)}><MoreHorizontal /></button>
        {menu && <div className="rf-menu" role="menu" onClick={() => setMenu(false)}>
          <select className="rf-pick show-m" aria-label="Saved sketches (menu)" value={active} onClick={e => e.stopPropagation()} onChange={e => switchTo(+e.target.value)}>{docs.map((d, i) => <option key={d.id} value={i}>{d.name}</option>)}</select>
          <div className="rf-seg show-s" role="radiogroup" aria-label="Units (menu)" onClick={e => e.stopPropagation()}>{(['mm', 'cm', 'm'] as Unit[]).map(u => <button type="button" role="radio" aria-checked={u === unit} className={u === unit ? 'on' : ''} key={u} onClick={() => setPrefs({ ...prefs, unit: u })}>{u}</button>)}</div>
          <button role="menuitem" onClick={() => setPanel('types')}>New sketch…</button>
          <button role="menuitem" onClick={async () => { const v = await dialogs.prompt({ title: 'Rename sketch', label: 'Name', initial: doc.name }); if (v?.trim()) replace({ ...doc, name: v.trim().slice(0, 55) }) }}>Rename</button>
          <button role="menuitem" onClick={duplicateSketch}>Duplicate</button>
          <button role="menuitem" onClick={() => void removeSketch()}>Delete…</button>
          <hr />
          <button role="menuitem" onClick={quickMeasure}><Ruler /> Quick Measure walls</button>
          <button role="menuitem" onClick={startGuided}><ListChecks /> Guided measurement</button>
          <button role="menuitem" onClick={() => setPanel('history')}>Measurement history</button>
          <button role="menuitem" onClick={() => setPanel('summary')}>Areas and totals</button>
          <button role="menuitem" onClick={() => commit(addWardrobeAt(doc, 0, 0), 'Wardrobe added (estimated sizes)')}>Add wardrobe</button>
          {wardrobe && <button role="menuitem" onClick={() => setPanel('wardrobe')}>Wardrobe views</button>}
          <hr />
          <button role="menuitem" className="show-s" onClick={() => setPanel('export')}>Export…</button>
          <label role="menuitem" className="rf-file" onClick={e => e.stopPropagation()}>Import JSON<input type="file" accept="application/json,.json" onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; setMenu(false) }} /></label>
          <button role="menuitem" onClick={() => setPanel('export')}>Print / PDF…</button>
          <button role="menuitem" onClick={() => setPanel('settings')}>Settings</button>
          <button role="menuitem" className="show-m" onClick={fullscreen}>{full ? 'Exit fullscreen' : 'Fullscreen'}</button>
        </div>}
      </div>
      <button type="button" className="rf-icon hide-m" aria-label={full ? 'Exit fullscreen' : 'Fullscreen'} onClick={fullscreen}>{full ? <Minimize2 /> : <Maximize2 />}</button>
    </header>

    <div className="rf-stage" data-keypad={session ? '' : undefined} data-survey={qm && session ? '' : undefined}>
      <div className="rf-display"><select aria-label="Dimension visibility" value={prefs.dimMode} onChange={e => setPrefs({ ...prefs, dimMode: e.target.value as Prefs['dimMode'] })}>
        <option value="hidden">Clean</option><option value="minimal">Essential</option><option value="selected">Selected</option><option value="all">All</option>
      </select><button type="button" aria-pressed={prefs.grid} aria-label="Show grid" onClick={() => setPrefs({ ...prefs, grid: !prefs.grid })}>Grid</button>
      <button type="button" aria-pressed={prefs.snapEnabled !== false} aria-label="Enable snapping" onClick={() => setPrefs({ ...prefs, snapEnabled: prefs.snapEnabled === false })}>Snap</button></div>
      <Canvas ref={api} doc={doc} selection={selection} tool={tool} prefs={prefs} unit={unit} multi={multi} handles={resizeMode}
        highlight={highlight} editingKey={session?.key || null} polyOpen={polyOpen} activeRoom={qm?.roomId} onRenameRoom={r => void renameRoom(r)}
        onSelect={setSelection} onCommit={commit} onLive={() => undefined} onEdit={t => setTimeout(() => { const d = docNow.current; if (qm && t.kind === 'polyEdge' && t.id === qm.roomId) openWall(d, t.id, t.index); else { setQm(null); openFor(d, t, false) } }, 30)} onNotice={(m, tone) => say(m, tone ?? 'error')} onTool={setTool}
        dimType={dimType} onAngle={async id => {
          const item=doc.angles?.find(a=>a.id===id);if(!item)return
          const current=edgeAngle(doc,item.a,item.b)
          const value=await dialogs.prompt({title:'Edit angle',label:'Degrees',initial:current?.toFixed(1),validate:s=>s.trim()&&Number(s)>=0&&Number(s)<=180?null:'Enter an angle from 0 to 180°.'})
          if(value!==null){const r=constrain(doc,'parallel',item.a,item.b,Number(value));run(r)}
        }} onText={askText} onTextEdit={setAnnotation} onLabelOff={(k, off) => replace({ ...doc, labelOff: { ...(doc.labelOff ?? {}), [k]: off } })} onPolyOpen={setPolyOpen} onPick={onPick} />

      {flyout && <div className="rf-scrim" onPointerDown={() => setFlyout('')} />}
      <nav className="rf-palette" aria-label="Tools">
        {PRIMARY.map(t => t === 'shapes' ? <Fly key={t} id="shapes" label="Shapes" name="Shapes" active={SHAPES.includes(tool)} icon={SHAPES.includes(tool) ? ICON[tool] : ShapesIcon} />
          : t === 'more' ? <Fly key={t} id="more" label="More" name="More tools" active={inMore} icon={MoreHorizontal} />
            : <Tb key={t} t={t} />)}
        {flyout === 'shapes' && <div className="rf-more rf-shapes" role="group" aria-label="Shapes">{SHAPES.map(t => <Tb key={t} t={t} />)}</div>}
        {flyout === 'more' && <div className="rf-more" role="group" aria-label="More tools">{MORE_GROUPS.map(([label, list]) => <section key={label}><h3>{label}</h3><div>{list.map(t => <Tb key={t} t={t} />)}</div></section>)}</div>}
      </nav>

      {tool === 'smart' && !session && <div className="rf-smart">
        <button type="button" className="rf-btn" aria-expanded={smartOptions} onClick={() => setSmartOptions(v => !v)}><SlidersHorizontal /> Smart Draw options</button>
        {smartOptions && <div className="rf-smart-panel">
          {([['Shape recognition', smart.recognize, (v: boolean) => setSmart({ recognize: v })], ['Smart snapping', smart.snap, (v: boolean) => setSmart({ snap: v })], ['Right-angle snapping', smart.angle, (v: boolean) => setSmart({ angle: v })], ['45° snapping', smart.angle45, (v: boolean) => setSmart({ angle45: v })], ['Free-angle drawing', smart.free, (v: boolean) => setSmart({ free: v })], ['Pencil only', prefs.inputMode === 'pencil', (v: boolean) => setPrefs({ ...prefs, inputMode: v ? 'pencil' : 'auto' })]] as [string, boolean, (v: boolean) => void][]).map(([label, on, set]) => <label className="rf-toggle" key={label}>{label}<input type="checkbox" checked={on} onChange={e => set(e.target.checked)} /><i /></label>)}
          <label className="rf-toggle">Recognition detail<select aria-label="Recognition sensitivity" value={smart.sensitivity} onChange={e => setSmart({ sensitivity: +e.target.value as 1 | 2 | 3 })}><option value={1}>Low</option><option value={2}>Normal</option><option value={3}>High</option></select></label>
        </div>}
      </div>}

      {hasRoom && !qm && !guided && !session && (!selection.length || roomOfSelection(rooms, selection)) && (tool === 'select' || tool === 'smart') && <button type="button" className="rf-apply rf-quick" onClick={quickMeasure}><Ruler /> Quick Measure</button>}

      {qm && qmPoly && <div className="rf-guided rf-survey" role="region" aria-label="Quick Measure">
        <div><small>Quick Measure · {rooms.find(r => r.entity === qm.roomId)?.name ?? qmPoly.name} · {qmDone} of {qmPoly.pts.length} walls known</small></div>
        {rooms.length > 1 && <select className="rf-select" aria-label="Measured room" value={qm.roomId} onChange={e => { const room = rooms.find(r => r.entity === e.target.value); if (room) measureRoom(doc, room) }}>{rooms.map(r => <option key={r.entity} value={r.entity}>{r.name}</option>)}</select>}
        <div className="rf-walls">{qmPoly.pts.map((_, i) => { const state = qmPoly.me[i] ? 'confirmed' : qmDerived!.has(i) ? 'derived' : 'estimated'; return <button type="button" key={i} className={`${state} ${i === qm.i ? 'on' : ''}`} aria-current={i === qm.i} aria-label={`Wall ${i + 1}, ${state}`} onClick={() => openWall(doc, qm.roomId, i)}>{i + 1}</button> })}</div>
        <div className="rf-row">
          <button type="button" className="rf-soft" onClick={() => openWall(doc, qm.roomId, (qm.i + qmPoly.pts.length - 1) % qmPoly.pts.length)}><ChevronLeft /> Previous</button>
          <button type="button" className="rf-soft" onClick={() => openWall(doc, qm.roomId, (qm.i + 1) % qmPoly.pts.length)}>Next <ChevronRight /></button>
          <button type="button" className="rf-soft" onClick={() => openWall(doc, qm.roomId, nextWall(qmPoly, qm.i) ?? (qm.i + 1) % qmPoly.pts.length)}>Skip</button>
          {Math.abs(Math.sin(qmEdge * Math.PI / 90)) > .002 && <button type="button" className="rf-soft" onClick={() => void setWallAngle()}>Angle…</button>}
          <button type="button" className="rf-soft" onClick={() => { setQm(null); setSession(null) }}><Check /> Finish</button>
        </div>
      </div>}

      {(tool==='dimension'||tool==='constraint')&&<div className="rf-cad-controls">
        {tool==='dimension'?<select aria-label="Dimension type" value={dimType} onChange={e=>setDimType(e.target.value as typeof dimType)}><option value="dist">Aligned</option><option value="h">Horizontal</option><option value="v">Vertical</option><option value="circR">Radius</option><option value="circD">Diameter</option></select>
          :<select aria-label="Geometric constraint" value={rule} onChange={e=>{setRule(e.target.value as Rule);setCadEdge(null)}}>{(['horizontal','vertical','parallel','perpendicular','equal','coincident'] as Rule[]).map(v=><option key={v} value={v}>{v[0].toUpperCase()+v.slice(1)}</option>)}</select>}
        {tool==='constraint'&&!!doc.constraints?.length&&<button type="button" onClick={()=>commit({...doc,constraints:doc.constraints?.slice(0,-1)},'Removed last constraint')}>Remove last</button>}
      </div>}
      {polyOpen && <div className="rf-poly"><button type="button" className="rf-soft" onClick={() => window.dispatchEvent(new CustomEvent('draft-poly', { detail: 'undo' }))}>Undo point</button><button type="button" className="rf-soft" onClick={() => window.dispatchEvent(new CustomEvent('draft-poly', { detail: 'finish' }))}>Finish line</button><button type="button" className="rf-apply" onClick={() => window.dispatchEvent(new CustomEvent('draft-poly', { detail: 'close' }))}>Close shape</button></div>}

      {ents.length > 0 && tool === 'select' && !session && <div className="rf-ctx" role="toolbar" aria-label="Selected object">
        <button type="button" className="rf-chip rf-wide-only" onClick={() => void renameSel()} title="Rename">{ents.length > 1 ? `${ents.length} selected` : one!.name}</button>
        {one && one.kind!=='door' && one.kind!=='window' && <select className="rf-pick rf-wide-only" aria-label="Role" value={one.role} onChange={e => commit({ ...doc, updated: Date.now(), entities: doc.entities.map(x => x.id === one.id ? { ...x, role: e.target.value as Role } : x) })}>{ROLES.map(r => <option key={r} value={r}>{r === 'room' ? 'Room boundary' : r[0].toUpperCase() + r.slice(1)}</option>)}</select>}
        <div className="rf-seg" role="radiogroup" aria-label="Edit mode"><button type="button" role="radio" aria-checked={!resizeMode} className={!resizeMode ? 'on' : ''} onClick={() => setResizeMode(false)}><Move /> <span className="rf-lbl">Move</span></button><button type="button" role="radio" aria-checked={resizeMode} className={resizeMode ? 'on' : ''} onClick={() => setResizeMode(true)}><MoveDiagonal /> <span className="rf-lbl">Resize</span></button></div>
        <button type="button" className="rf-icon" aria-label="Rotate 90°" title="Rotate 90°" disabled={lockedSel || !one} onClick={() => one && run(rotateEntity(doc, one.id, 90))}><RotateCw /></button>
        <button type="button" className="rf-icon" aria-label="Duplicate" title="Duplicate" onClick={dup}><Copy /></button>
        <button type="button" className="rf-icon danger" aria-label="Delete" title="Delete" onClick={() => void removeSel()}><Trash2 /></button>
        <div className="rf-menu-wrap"><button type="button" className="rf-icon" aria-label="More actions" aria-expanded={ctxMore} onClick={() => setCtxMore(m => !m)}><MoreHorizontal /></button>
          {ctxMore && <div className="rf-menu" role="menu" onClick={() => setCtxMore(false)}>
            <button role="menuitem" className="rf-narrow-only" onClick={() => void renameSel()}>Rename “{one?.name ?? 'selection'}”</button>
            {one && one.kind!=='door' && one.kind!=='window' && <label className="rf-narrow-only rf-role" onClick={e => e.stopPropagation()}>Role <select aria-label="Role (menu)" value={one.role} onChange={e => commit({ ...doc, updated: Date.now(), entities: doc.entities.map(x => x.id === one.id ? { ...x, role: e.target.value as Role } : x) })}>{ROLES.map(r => <option key={r} value={r}>{r === 'room' ? 'Room boundary' : r[0].toUpperCase() + r.slice(1)}</option>)}</select></label>}
            {one&&(one.kind==='rect'||one.kind==='poly'||one.kind==='circle')&&one.role!=='room'&&<label className="rf-role" onClick={e=>e.stopPropagation()}>Identify object<select aria-label="Identify object" value="" onChange={e=>{const type=e.target.value;if(!type)return;const count=doc.entities.filter(x=>x.name===type||x.name.startsWith(type+' ')).length;commit({...doc,entities:doc.entities.map(x=>x.id===one.id?{...x,role:'furniture',name:count?type+' '+(count+1):type}:x)})}}><option value="">Choose type</option>{['Bed','Wardrobe','Desk','Table','Side table','Chair','Column','Sofa','Countertop'].map(name=><option key={name}>{name}</option>)}</select></label>}
            <button role="menuitem" aria-pressed={multi} onClick={() => setMulti(m => !m)}>{multi ? 'Stop selecting several' : 'Select several'}</button>
            <button role="menuitem" disabled={lockedSel || !one} onClick={() => void rotateExact()}>Rotate by exact angle…</button>
            <button role="menuitem" disabled={lockedSel || !one} onClick={() => one && run(mirrorEntity(doc, one.id, 'h'))}>Mirror (left–right)</button>
            <button role="menuitem" onClick={() => commit(setLocked(doc, selection, !lockedSel))}>{lockedSel ? 'Unlock' : 'Lock'}</button>
            {ents.length > 1 && <button role="menuitem" onClick={() => commit(groupEntities(doc, selection, !ents.every(e => e.group)))}>{ents.every(e => e.group) ? 'Ungroup' : 'Group'}</button>}
            {one?.kind === 'rect' && <button role="menuitem" onClick={() => run(convertToPoly(doc, one.id))}>Edit outline (convert to polyline)</button>}
            {one?.kind === 'rect' && one.role !== 'room' && <button role="menuitem" onClick={() => run(addCutout(doc, one.id, 'rect'))}>Add rectangular cutout</button>}
            {one?.kind === 'rect' && one.role !== 'room' && <button role="menuitem" onClick={() => run(addCutout(doc, one.id, 'circle'))}>Add round cutout</button>}
            {one && (one.kind === 'door' || one.kind === 'window') && <button role="menuitem" onClick={() => commit({ ...doc, entities: doc.entities.map(x => x.id === one.id && (x.kind === 'door' || x.kind === 'window') ? { ...x, swing: x.swing === 'in' ? 'out' : 'in' } : x) })}>Flip swing</button>}
            {one?.kind === 'door' && <button role="menuitem" onClick={() => commit({ ...doc, entities: doc.entities.map(x => x.id === one.id && x.kind === 'door' ? { ...x, hinge: x.hinge === 'start' ? 'end' : 'start' } : x) })}>Hinge on the other side</button>}
            {one?.kind === 'wardrobe' && <button role="menuitem" onClick={() => setPanel('wardrobe')}>Wardrobe views</button>}
          </div>}</div>
      </div>}

      {one && (one.kind==='door'||one.kind==='window') && !session && tool==='select' && <div className="rf-opening-info"><b>{one.name} · {one.width} × {one.height} cm</b><span>Start {Math.round(one.offset*10)/10} cm · end {Math.round(openingRemain(doc,one)*10)/10} cm</span><button type="button" onClick={() => openFor(doc,{kind:'opWidth',id:one.id},false)}>Width</button><button type="button" onClick={() => openFor(doc,{kind:'opOffset',id:one.id},false)}>Offset</button><button type="button" onClick={() => openFor(doc,{kind:'opHeight',id:one.id},false)}>Height</button>{one.kind==='window'&&<button type="button" onClick={() => openFor(doc,{kind:'opSill',id:one.id},false)}>Sill</button>}<button type="button" onClick={() => void renameSel()}>Rename</button>{one.kind==='door'&&<><button type="button" onClick={() => commit({ ...doc, entities: doc.entities.map(x => x.id === one.id && x.kind === 'door' ? { ...x, hinge: x.hinge === 'start' ? 'end' : 'start' } : x) })}>Hinge side</button><button type="button" onClick={() => commit({ ...doc, entities: doc.entities.map(x => x.id === one.id && x.kind === 'door' ? { ...x, swing: x.swing === 'in' ? 'out' : 'in' } : x) })}>Opens {one.swing === 'in' ? 'inward' : 'outward'}</button></>}</div>}
      {guided && <div className="rf-guided" role="status">
        <div><small>Guided measurement · {guided.i + 1} of {guided.keys.length}</small><b>{guidedLabel}</b></div>
        <div className="rf-guided-bar"><i style={{ width: `${(guided.i / guided.keys.length) * 100}%` }} /></div>
        <div className="rf-row"><button type="button" className="rf-icon" aria-label="Previous" disabled={guided.i === 0} onClick={() => stepTo(-1)}><ChevronLeft /></button><button type="button" className="rf-soft" onClick={() => guided.i + 1 >= guided.keys.length ? setGuided(null) : stepTo(1)}>Skip</button><button type="button" className="rf-icon" aria-label="Next" disabled={guided.i + 1 >= guided.keys.length} onClick={() => stepTo(1)}><ChevronRight /></button><button type="button" className="rf-soft" onClick={() => { setGuided(null); setSession(null) }}><Check /> Finish</button></div>
      </div>}

      <div className="rf-zoom"><button type="button" className="rf-icon" aria-label="Zoom in" onClick={() => api.current?.zoom(1.3)}><Plus /></button><button type="button" className="rf-icon" aria-label="Zoom out" onClick={() => api.current?.zoom(1 / 1.3)}><Minus /></button><button type="button" className="rf-icon" aria-label="Fit drawing" title="Fit drawing" onClick={() => api.current?.fit()}><Maximize2 /></button>{selection.length > 0 && <button type="button" className="rf-icon" aria-label="Fit selection" title="Fit selection" onClick={() => api.current?.fitSelection()}><ScanLine /></button>}</div>
      <div className="rf-status" role="status">{saveError ? 'Unable to save sketches on this device' : pickA || cadEdge ? 'Tap the second line' : TOOL_HINT[tool]}</div>

      {session && <Keypad key={session.title + session.status + (prefill?.n ?? 0)} title={session.title} subtitle={session.subtitle} status={session.status} currentMm={session.currentMm} unit={unit} onUnit={u => setPrefs({ ...prefs, unit: u })}
        error={kpError?.message ?? ''} onClearError={() => setKpError(null)} initial={prefill?.text}
        allowZero={session.allowZero} onKeepReading={session.keep} canNext={!!session.guided} onApply={applyKeypad} onCancel={() => { setSession(null); setKpError(null); setPrefill(null); setQm(null) }}
        onUnlockApply={kpError?.unlock && session.unlock ? { label: session.unlock.label, run: (mm, u) => { const r = session.unlock!.run(mm, u); if (!r.ok) setKpError(r); else { commit(r.doc, r.note); setSession(null);setPrefill(null); if (qm) openWall(r.doc, qm.roomId, qm.i) } } } : null} />}

      {panel === 'settings' && <Settings prefs={prefs} set={setPrefs} doc={doc} setType={t => commit({ ...doc, type: t })} onClose={() => setPanel('')} />}
      {panel === 'summary' && <Summary doc={doc} unit={unit} onClose={() => setPanel('')} />}
      {panel === 'history' && <History doc={doc} unit={unit} onClose={() => setPanel('')} onReuse={text => { setPrefill({ text, n: (prefill?.n ?? 0) + 1 }); say('Tap a dimension. The value is pre-filled.'); setPanel('') }} />}
      {panel === 'types' && <TypePicker onPick={newSketch} onClose={() => setPanel('')} />}
      {panel === 'wardrobe' && wardrobe?.kind === 'wardrobe' && <WardrobeViews w={wardrobe} unit={unit} onConfigure={w=>commit({...doc,entities:doc.entities.map(e=>e.id===w.id?w:e)})} onClose={() => setPanel('')} onEdit={f => { setPanel(''); openFor(doc, { kind: f, id: wardrobe.id }, false) }} />}
      {panel === 'export' && <ExportPanel doc={doc} docs={docs} unit={unit} onClose={() => setPanel('')} onNotice={m => say(m)} />}
    </div>

    {annotation && <TextEditor initial={annotation} onClose={() => setAnnotation(null)} onSave={t => { commit({...doc, updated:Date.now(), entities:byId(doc,t.id)?doc.entities.map(e => e.id===t.id?t:e):[...doc.entities,t]});setSelection([t.id]);setTool('select');setAnnotation(null) }} />}
    {creating && <GenerateRoomDialog doc={doc} selectedId={roomOfSelection(rooms, selection)?.entity} tolerance={prefs.tolerance} onClose={() => setCreating(false)} onAdjust={next => commit(next, 'Applied reviewed closure correction')} onGenerate={onCreate} />}
    {notice && <Toast message={notice.text} tone={notice.tone === 'error' ? 'error' : 'info'} onClose={() => setNotice(null)} />}
    {dialogs.element}
  </div>
}
