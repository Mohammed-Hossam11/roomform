import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactElement } from 'react'
import { bboxOf, byId, cmToMm, corners, entityPoints, newCircle, newPoly, newRect, PROJECT_TYPES, tidy, tidyPt, uid, type Anchor, type Dim, type Doc, type Entity, type Opening, type Point, type Poly, type Rect, type Role, type Unit, type Wardrobe } from './model'
import { closestOnSegment, dist, extendSegment, hitTest, isSimplePolygon, snapPoint, trimSegment, type SnapResult } from './geom'
import { deleteEntities, family, moveEntities, newOpening, openingGeometry, rotateEntity, validateOpening, wallHit, type Target } from './ops'
import { dimItems, layoutDims, type Placed } from './dimsLayout'
import Shapes from './Shapes'
import { arcThrough, edge, edgeAngle } from './cad'
import ObjectLabels from './ObjectLabels'
import { applyStroke, recognize } from './smart'
import { detectRooms, type DetectedRoom } from '../apartment/detect'
import { isNewRoom, nextRoomName, openingClash, roomOfSelection } from './rooms'
import { labelRooms, RoomFills, RoomNames, type Box } from './RoomLayer'
import { pointInPolygon } from './geom'
import type { InputMode, Prefs } from './store'
import { PICK_TOOLS, TOOL_HINT, type Tool } from './tools'

export type CanvasApi = { fit(): void; fitSelection(): void; zoom(ratio: number): void; reveal(p: Point, overlay: DOMRect, bottomDock: boolean): void; frame(pts: Point[], area: { left: number; top: number; right: number; bottom: number }): void }
export type CanvasProps = {
  doc: Doc; selection: string[]; tool: Tool; prefs: Prefs; unit: Unit; multi: boolean; handles: boolean
  highlight: string | null; editingKey: string | null; polyOpen: boolean
  /** Room being measured, tinted like a selection. */
  activeRoom?: string | null
  onRenameRoom(room: DetectedRoom): void
  onSelect(ids: string[]): void
  onCommit(doc: Doc, label?: string): void
  onLive(doc: Doc): void
  onEdit(t: Target, anchor: Point | null): void
  onNotice(msg: string, tone?: 'info' | 'error'): void
  onTool(t: Tool): void
  dimType: 'dist'|'h'|'v'|'circR'|'circD'
  onText(at: Point): void
  onTextEdit(item: import('./model').Text): void
  onAngle(id: string): void
  onLabelOff(key: string, off: number): void
  onPolyOpen(open: boolean): void
  onPick(tool: Tool, hit: { id: string; part: 'vertex' | 'edge' | 'body'; index: number }, at: Point, screen: Point): void
}
type View = { x: number; y: number; z: number }
type Entry = { pointer: Point; type: string }
type G =
  | { k: 'pan'; down: Point; moved: number; type: string }
  | { k: 'tap'; down: Point; moved: number; type: string }
  | { k: 'draw'; down: Point; moved: number; type: string; start: Point }
  | { k: 'move'; down: Point; moved: number; type: string; startW: Point; ids: string[]; base: Doc; primary: string; anchors: Point[] }
  | { k: 'vertex' | 'corner' | 'radius'; down: Point; moved: number; type: string; base: Doc; id: string; idx: number }
  | { k: 'rotate'; down: Point; moved: number; type: string; base: Doc; id: string; pivot: Point; angle: number }
  | { k: 'opening'; down: Point; moved: number; type: string; base: Doc; item: Opening; start: Point }
  | InkDrag<'free'> | InkDrag<'smart'>
type InkDrag<K> = { k: K; down: Point; moved: number; type: string; pts: Point[]; shown: number }
const clampZoom = (v: number) => Math.max(.02, Math.min(60, v))
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const rad = (d: number) => d * Math.PI / 180
const niceStep = (cm: number) => { const p = 10 ** Math.floor(Math.log10(cm)), m = cm / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p }

const Canvas = forwardRef<CanvasApi, CanvasProps>(function Canvas(p, ref) {
  const { doc, tool, prefs } = p
  const el = useRef<SVGSVGElement>(null), host = useRef<HTMLDivElement>(null)
  const [view, setViewState] = useState<View>({ x: 0, y: 0, z: 1 })
  const viewRef = useRef(view)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [live, setLive] = useState<Doc | null>(null)
  const [draft, setDraft] = useState<{ tool: Tool; pts: Point[]; cursor: Point | null; snap: SnapResult | null } | null>(null)
  // Ink is drawn straight into the DOM: re-rendering React for every Pencil sample would add latency.
  const ink = useRef<SVGPolylineElement>(null), guess = useRef<SVGPathElement>(null), snapDot = useRef<SVGCircleElement>(null), guessAt = useRef(0)
  const clearInk = () => { host.current?.classList.remove('inking'); ink.current?.setAttribute('points', ''); guess.current?.setAttribute('d', ''); snapDot.current?.setAttribute('r', '0') }
  const [pending, setPending] = useState<{ anchor: Anchor; point: Point; id: string } | null>(null)
  const [pen, setPen] = useState(false)
  const pointers = useRef(new Map<number, Entry>()).current
  const g = useRef<G | null>(null)
  const textTap = useRef({ id:'', at:0 }), edgeTap=useRef({key:'',at:0})
  /** Selection as it was before this press, which may itself select something. */
  const selAtDown = useRef<string[]>([])
  const penDown = useRef(false), penSeen = useRef(false), alt = useRef(false), moved = useRef(false)
  const docRef = useRef(doc); docRef.current = doc
  const shown = live ?? doc
  const pRef = useRef(p); pRef.current = p
  const fine = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches

  const setView = (v: View) => { viewRef.current = v; setViewState(v) }
  const toScreen = (q: Point, v = viewRef.current) => ({ x: q.x * v.z + v.x, y: q.y * v.z + v.y })
  const toWorld = (q: Point, v = viewRef.current) => ({ x: (q.x - v.x) / v.z, y: (q.y - v.y) / v.z })
  const zoomAt = (ratio: number, from: Point, to = from) => {
    const v = viewRef.current, w = toWorld(from), z = clampZoom(v.z * ratio)
    moved.current = true
    setView({ x: to.x - w.x * z, y: to.y - w.y * z, z })
  }
  const fitPoints = (pts: Point[]) => {
    const e = el.current; if (!e || !e.clientWidth) return
    if (!pts.length) return setView({ x: e.clientWidth / 2 - 250, y: e.clientHeight / 2 - 160, z: Math.min(1, e.clientWidth / 560) })
    const x0 = Math.min(...pts.map(q => q.x)), x1 = Math.max(...pts.map(q => q.x)), y0 = Math.min(...pts.map(q => q.y)), y1 = Math.max(...pts.map(q => q.y))
    const gx = e.clientWidth < 600 ? 90 : 190, gy = e.clientWidth < 600 ? 190 : 230
    const z = clampZoom(Math.min((e.clientWidth - gx) / Math.max(1, x1 - x0), (e.clientHeight - gy) / Math.max(1, y1 - y0), 12))
    setView({ z, x: e.clientWidth / 2 - (x0 + x1) / 2 * z, y: e.clientHeight / 2 + 22 - (y0 + y1) / 2 * z })
  }
  const allPts = (d: Doc) => d.entities.flatMap(e => e.kind === 'door' || e.kind === 'window' ? [] : entityPoints(e))
  useImperativeHandle(ref, () => ({
    fit: () => { moved.current = false; fitPoints(allPts(docRef.current)) },
    fitSelection: () => { const ids = new Set(pRef.current.selection); const pts = docRef.current.entities.filter(e => ids.has(e.id)).flatMap(entityPoints); fitPoints(pts.length ? pts : allPts(docRef.current)) },
    zoom: (r: number) => { const e = el.current!; zoomAt(r, { x: e.clientWidth / 2, y: e.clientHeight / 2 }) },
    // Fit a room into the part of the screen that panels leave free.
    frame: (pts, area) => {
      const c = el.current?.getBoundingClientRect(); if (!c || !pts.length) return
      const x0 = Math.min(...pts.map(q => q.x)), x1 = Math.max(...pts.map(q => q.x)), y0 = Math.min(...pts.map(q => q.y)), y1 = Math.max(...pts.map(q => q.y))
      const pad = 56, width = Math.max(120, area.right - area.left - pad * 2), height = Math.max(100, area.bottom - area.top - pad * 2)
      const z = clampZoom(Math.min(width / Math.max(1, x1 - x0), height / Math.max(1, y1 - y0), 12))
      moved.current = true
      setView({ z, x: (area.left + area.right) / 2 - c.left - (x0 + x1) / 2 * z, y: (area.top + area.bottom) / 2 - c.top - (y0 + y1) / 2 * z })
    },
    reveal: (point, overlay, bottomDock) => {
      const canvas = el.current?.getBoundingClientRect()
      if (!canvas?.width || !canvas.height) return
      const s = toScreen(point), margin = 32
      let x = Math.max(margin, Math.min(canvas.width - margin, s.x))
      let y = Math.max(margin, Math.min(canvas.height - margin, s.y))
      const left = overlay.left - canvas.left - margin, right = overlay.right - canvas.left + margin
      const top = overlay.top - canvas.top - margin, bottom = overlay.bottom - canvas.top + margin
      // Keep the measured point just clear of the keypad without recentering the drawing.
      if (x > left && x < right && y > top && y < bottom) {
        if (bottomDock) y = Math.max(margin, top)
        else if (left >= margin) x = left
        else if (right <= canvas.width - margin) x = right
      }
      if (x !== s.x || y !== s.y) {
        const v = viewRef.current
        moved.current = true
        setView({ ...v, x: v.x + x - s.x, y: v.y + y - s.y })
      }
    },
  }))

  /* ---------- sizing: frame once, keep the user's view afterwards ---------- */
  useEffect(() => {
    const node = el.current!; let last = { w: 0, h: 0 }
    const ro = new ResizeObserver(() => {
      const w = node.clientWidth, h = node.clientHeight
      if (!w || !h) return
      setSize({ w, h })
      if (!last.w || !moved.current) { fitPoints(allPts(docRef.current)) }
      else {
        const v = viewRef.current
        setView({ ...v, x: v.x + (w - last.w) / 2, y: v.y + (h - last.h) / 2 })
        if ((w > h) !== (last.w > last.h)) {
          const pts = allPts(docRef.current); if (pts.length) {
            const a = toScreen({ x: Math.min(...pts.map(q => q.x)), y: Math.min(...pts.map(q => q.y)) }), b = toScreen({ x: Math.max(...pts.map(q => q.x)), y: Math.max(...pts.map(q => q.y)) })
            if (a.x < 20 || a.y < 20 || b.x > w - 20 || b.y > h - 20) { moved.current = false; fitPoints(pts) }
          }
        }
      }
      last = { w, h }
    })
    ro.observe(node)
    return () => ro.disconnect()
  }, [])
  const docId = doc.id
  useEffect(() => { moved.current = false; fitPoints(allPts(docRef.current)) }, [docId])
  useEffect(() => { setDraft(null); setPending(null); setLive(null); clearInk(); g.current = null }, [tool, docId])
  useEffect(() => {
    const node = el.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = node.getBoundingClientRect(), at = { x: e.clientX - r.left, y: e.clientY - r.top }
      const trackpad = !e.ctrlKey && !e.metaKey && e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY))
      if (trackpad) { const v = viewRef.current; moved.current = true; setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }) }
      else zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .002)), at)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    const prevent = (e: Event) => e.preventDefault()
    node.addEventListener('gesturestart', prevent); node.addEventListener('gesturechange', prevent)
    return () => { node.removeEventListener('wheel', wheel); node.removeEventListener('gesturestart', prevent); node.removeEventListener('gesturechange', prevent) }
  }, [])
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.key === 'Alt') alt.current = true }
    const ku = (e: KeyboardEvent) => { if (e.key === 'Alt') alt.current = false }
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku)
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,[role=dialog]')) return
      if (e.key === 'Escape') { g.current = null; pointers.clear(); setLive(null); setDraft(null); setPending(null); clearInk(); p.onPolyOpen(false) }
      else if (e.key === 'Enter' && draft?.tool === 'poly') finishPoly(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  /* ---------- helpers ---------- */
  const local = (e: RPE) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const draws = (type: string) => { const m: InputMode = prefs.inputMode; return m === 'auto' ? type !== 'touch' || !penSeen.current : m === 'pencil' ? type !== 'touch' : m === 'mouse' ? type !== 'touch' : true }
  const slop = (type: string) => type === 'touch' ? 10 : 6
  const tolPx = (type: string) => type === 'touch' ? 20 : 10
  const roleFor = (d: Doc): Role => { const base = PROJECT_TYPES[d.type].defaultRole; return base === 'room' && d.entities.some(e => e.role === 'room') ? 'furniture' : base }
  const nameFor = (d: Doc, role: Role, what: string) => role === 'room' ? 'Room' : d.type === 'countertop'&&what==='Object' ? 'Countertop' : `${what==='Object'?'Furniture':what} ${d.entities.filter(e => e.kind !== 'door' && e.kind !== 'window').length + 1}`
  function snap(w: Point, type: string, from?: Point, exclude: string[] = []): SnapResult {
    if (alt.current || prefs.snapEnabled === false) return { point: { x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10 }, kind: 'none', guides: [] }
    const s = prefs.snap, z = viewRef.current.z
    const r = snapPoint(docRef.current, w, { tol: tolPx(type) * (type === 'touch' ? 1.2 : 1) / z, exclude, from, endpoint: s.endpoint, midpoint: s.midpoint, intersection: s.intersection, center: s.center, perpendicular: s.perpendicular && !!from, align: s.align, angle: s.angle && !!from, angleStep: s.angleStep, edge: true, grid: s.grid, gridSize: prefs.gridSize })
    return r.kind === 'none' ? { ...r, point: { x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10 } } : r
  }
  /** Doors and windows have no area of their own: hit them by distance to their opening line. */
  function openingAt(d: Doc, w: Point, tol: number): string | null {
    let best: { id: string; dd: number } | null = null
    for (const e of d.entities) {
      if (e.kind !== 'door' && e.kind !== 'window') continue
      const o = openingGeometry(d, e); if (!o) continue
      const dd = closestOnSegment(w, o.a, o.b).d
      if (dd < tol && (!best || dd < best.dd)) best = { id: e.id, dd }
    }
    return best?.id ?? null
  }
  const asPoly = (e: Entity): Poly | null => e.kind === 'poly' ? e : e.kind === 'rect' ? { kind: 'poly', id: e.id, name: e.name, role: e.role, parent: e.parent, group: e.group, locked: e.locked, notes: e.notes, pts: corners(e), closed: true, me: [e.mw ?? null, e.md ?? null, e.mw ?? null, e.md ?? null], h: e.h } : null

  /* ---------- creating shapes ---------- */
  function add(e: Entity, what = 'Added') {
    const d = docRef.current
    void what; p.onCommit({ ...d, updated: Date.now(), entities: [...d.entities, e] })
    p.onSelect([e.id])
  }
  function finishDraw(t: Tool, a: Point, b: Point) {
    const d = docRef.current, role = roleFor(d)
    if (t === 'rect') {
      const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y)
      if (w < 1 || h < 1) return p.onNotice('That rectangle is too small.')
      let r = newRect(Math.min(a.x, b.x), Math.min(a.y, b.y), w, h, role, nameFor(d, role, 'Object'))
      if (role !== 'room' && isNewRoom(d, corners(r))) r = { ...r, role: 'room', name: nextRoomName(d) }
      if (r.role === 'room') r.h = 280
      add(r); p.onTool('select')
    } else if (t === 'line') {
      if (dist(a, b) < 1) return p.onNotice('That line is too short.')
      add(newPoly([a, b], false, 'custom', `Line ${d.entities.length + 1}`))
    } else if (t === 'circle') {
      const r = dist(a, b); if (r < 1) return p.onNotice('That circle is too small.')
      add(newCircle(a, r, role === 'room' ? 'furniture' : role, nameFor(d, role, 'Circle'))); p.onTool('select')
    }
  }
  function finishPoly(close: boolean) {
    if (!draft || draft.tool !== 'poly') return
    const pts = draft.pts
    if (pts.length < 2) { setDraft(null); p.onPolyOpen(false); return }
    const d = docRef.current, role = close ? roleFor(d) : 'custom'
    if (close && (pts.length < 3 || !isSimplePolygon(pts))) { p.onNotice(pts.length < 3 ? 'A closed shape needs at least 3 points.' : 'The outline crosses itself. Move a point or finish it open.'); return }
    let e = newPoly(pts, close, role, close ? nameFor(d, role, 'Shape') : `Polyline ${d.entities.length + 1}`)
    if (close && role !== 'room' && isNewRoom(d, pts)) e = { ...e, role: 'room', name: nextRoomName(d) }
    if (close && e.role === 'room') e.h = 280
    setDraft(null); p.onPolyOpen(false); add(e)
  }
  useEffect(() => { const h = (ev: Event) => { const t = (ev as CustomEvent).detail; if (t === 'close') finishPoly(true); else if (t === 'finish') finishPoly(false); else if (t === 'undo') { setDraft(d => d && d.pts.length > 1 ? { ...d, pts: d.pts.slice(0, -1) } : null) } }; window.addEventListener('draft-poly', h); return () => window.removeEventListener('draft-poly', h) })
  useEffect(() => { p.onPolyOpen(!!draft && draft.tool === 'poly') }, [draft?.tool, draft?.pts.length])

  /* ---------- tap actions ---------- */
  function anchorFor(d: Doc, w: Point, tol: number): { anchor: Anchor; point: Point; id: string; edge: boolean } | null {
    const o = openingAt(d, w, tol); if (o) return null
    const h = hitTest(d, w, tol); if (!h) return null
    const e = byId(d, h.id)!
    if (e.kind === 'circle' || e.kind === 'arc') return { anchor: { id: e.id, at: 'center' }, point: e.c, id: e.id, edge: false }
    const pts = e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' ? e.pts : null
    if (!pts) return null
    if (h.part === 'edge') { const a = pts[h.index], b = pts[(h.index + 1) % pts.length]; return { anchor: { id: e.id, at: { edge: h.index } }, point: mid(a, b), id: e.id, edge: true } }
    if (h.part === 'vertex') return { anchor: { id: e.id, at: e.kind === 'poly' ? { vertex: h.index } : (`v${h.index}` as Anchor['at']) }, point: pts[h.index], id: e.id, edge: false }
    return { anchor: { id: e.id, at: 'center' }, point: tidyPt({ x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length }), id: e.id, edge: false }
  }
  function tapAt(w: Point, type: string, screen: Point) {
    const d = docRef.current, z = viewRef.current.z, tol = tolPx(type) / z, t = pRef.current.tool
    if (t === 'select') {
      const oid = openingAt(d, w, tol), h = oid ? null : hitTest(d, w, tol)
      let id = oid ?? h?.id
      // A tap on a room's name, or inside a room made of separate wall lines, picks that room.
      const list = detectRooms(d).rooms
      const label = !oid && !pRef.current.multi ? names.find(n => Math.abs(n.x - screen.x) < n.w / 2 && Math.abs(n.y - screen.y) < n.h / 2) : undefined
      if (label && (!h || h.part === 'body')) {
        const room = list.find(r => r.entity === label.id)
        if (room && (!h || h.id === room.entity)) {
          if (roomOfSelection(list, selAtDown.current)?.entity === room.entity) return p.onRenameRoom(room)
          return p.onSelect(room.lines ?? [room.entity])
        }
      }
      if (!id) {
        const room = list.find(r => r.lines && pointInPolygon(w, r.pts))
        return p.onSelect(room?.lines ?? [])
      }
      const ent = byId(d,id)
      if (ent?.kind === 'text') {
        const now = performance.now()
        if (textTap.current.id === id && now-textTap.current.at < 430) { p.onTextEdit(ent); textTap.current = {id:'',at:0}; return }
        textTap.current = {id,at:now}
      }
      if(h?.part==='edge'&&ent&&prefs.dimMode==='hidden'){
        const key=id+':'+h.index, now=performance.now()
        if(edgeTap.current.key===key&&now-edgeTap.current.at<430){
          const type=h.index%2===0?'W':'D'
          const target:Target|null=ent.kind==='poly'?{kind:'polyEdge',id,index:h.index}:ent.kind==='rect'?{kind:`rect${type}`,id}:ent.kind==='wardrobe'?{kind:`ward${type}`,id}:ent.kind==='circle'||ent.kind==='arc'?{kind:'circR',id}:null
          if(target){p.onEdit(target,screen);edgeTap.current={key:'',at:0};return}
        }
        edgeTap.current={key,at:now}
      }
      const sel = pRef.current.selection
      if (pRef.current.multi) p.onSelect(sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id]); else p.onSelect([id])
    } else if (t === 'eraser') {
      const oid = openingAt(d, w, tol), id = oid ?? hitTest(d, w, tol)?.id
      if (!id) return
      const e = byId(d, id)!
      if (e.locked) return p.onNotice(`${e.name} is locked. Unlock it to delete it.`)
      p.onCommit(deleteEntities(d, [id]), `Deleted ${e.name}`); p.onSelect([])
    } else if (t === 'door' || t === 'window') {
      const h = hitTest(d, w, tol * 1.4), e = h && byId(d, h.id)
      if (!h || !e || h.part !== 'edge' || (e.kind !== 'rect' && e.kind !== 'poly' && e.kind !== 'wardrobe')) return p.onNotice('Tap a wall (an edge of the room) to place it.')
      const wh = wallHit(d, e.id, h.index, w); if (!wh) return p.onNotice('That edge cannot hold a door or window.')
      const n = d.entities.filter(x => x.kind === t).length
      const op = newOpening(t, e.id, wh.side, wh.offset, wh.length, 'h' in e && e.h ? e.h : 280, n)
      const bad = validateOpening(d, op) ?? openingClash(d, op)
      if (bad) return p.onNotice(bad)
      add(op, 'Placed'); p.onTool('select')
    } else if (t === 'text') p.onText(w)
    else if (t === 'rotate') { const h=hitTest(d,w,tol);p.onSelect(h?[h.id]:[]) }
    else if (t === 'arc') {
      const a = snap(w,type), pts=draft?.tool==='arc'?draft.pts:[]
      if(pts.length<2){setDraft({tool:'arc',pts:[...pts,a.point],cursor:a.point,snap:a});return}
      const arc=arcThrough(pts[0],pts[1],a.point)
      if(!arc){p.onNotice('Choose three distinct points that do not lie on one line.');return}
      setDraft(null);add(arc);p.onTool('select')
    }
    else if (t === 'measure' || t === 'dimension') {
      if(t==='dimension'&&(p.dimType==='circR'||p.dimType==='circD')){
        const h=hitTest(d,w,tol),item=h&&byId(d,h.id)
        if(!item||(item.kind!=='arc'&&item.kind!=='circle')){p.onNotice('Tap a circle or arc.');return}
        p.onSelect([item.id]);p.onEdit({kind:p.dimType,id:item.id},screen);return
      }
      const a = anchorFor(d, w, tol); if (!a) { setPending(null); return p.onNotice('Tap an object, wall or corner to measure from.') }
      if (!pending) return setPending({ anchor: a.anchor, point: a.point, id: a.id })
      if (pending.id === a.id && t !== 'dimension') { setPending(null); return p.onNotice('Pick a different object for the second point. Tap an edge label to change one object’s own size.') }
      const ea = byId(d, pending.id)!, eb = byId(d, a.id)!
      const bothEdges = typeof pending.anchor.at === 'object' && 'edge' in pending.anchor.at && typeof a.anchor.at === 'object' && 'edge' in a.anchor.at
      const moves: 'a' | 'b' = ea.role === 'room' && eb.role !== 'room' ? 'b' : 'a'
      const dim: Dim = { id: uid(), a: pending.anchor, b: a.anchor, mode: t === 'dimension' ? p.dimType === 'h' || p.dimType === 'v' ? p.dimType : 'dist' : bothEdges ? 'perp' : 'dist', moves, label: `${ea.name} to ${eb.name}` }
      setPending(null)
      const key=(a:Anchor,b:Anchor)=>[JSON.stringify(a),JSON.stringify(b)].sort().join('|')
      const existing=d.dims.find(x=>x.mode===dim.mode&&key(x.a,x.b)===key(dim.a,dim.b))
      if(existing){p.onEdit({kind:'dim',id:existing.id},screen);return}
      p.onCommit({ ...d, updated: Date.now(), dims: [...d.dims, dim] }, 'Added distance')
      if(t==='measure')p.onEdit({ kind: 'dim', id: dim.id }, screen)
      else p.onSelect([a.id])
    } else if (t === 'trim' || t === 'extend') editLine(t, w, tol)
    else if (PICK_TOOLS.includes(t)) { const h = hitTest(d, w, tol * 1.4); if (!h) return p.onNotice('Tap an object or line.'); p.onPick(t, h, w, screen) }
  }
  function editLine(t: 'trim' | 'extend', w: Point, tol: number) {
    const d = docRef.current, h = hitTest(d, w, tol * 1.4), e = h && byId(d, h.id)
    if (!h || !e || (e.kind !== 'poly' && e.kind !== 'rect')) return p.onNotice(t === 'trim' ? 'Tap a line or outline edge.' : 'Tap near the end of a line.')
    const poly = asPoly(e)!
    const others = d.entities.filter(x => x.id !== e.id && x.kind !== 'door' && x.kind !== 'window').map(x => (x.kind === 'poly' ? { pts: x.pts, closed: x.closed } : x.kind === 'rect' ? { pts: corners(x), closed: true } : null)).filter(Boolean) as { pts: Point[]; closed: boolean }[]
    const cutters = others.map(o => o.closed ? [...o.pts, o.pts[0]] : o.pts)
    if (!cutters.length) return p.onNotice('There is no other line to ' + t + ' to.')
    if (t === 'trim') {
      if (h.part === 'vertex') return p.onNotice('Tap along the line, not on a corner.')
      const pieces = trimSegment(poly.pts, poly.closed, h.index, w, cutters)
      if (!pieces) return p.onNotice('Nothing to trim here: this line crosses no other line.')
      const made = pieces.map((pts, i) => ({ ...newPoly(pts, false, poly.role, i ? poly.name + ' ' + (i + 1) : poly.name), id: i ? uid() : poly.id, parent: poly.parent }))
      p.onCommit({ ...d, updated: Date.now(), entities: [...d.entities.filter(x => x.id !== e.id), ...made] }, e.kind === 'rect' ? 'Trimmed (converted to outline)' : 'Trimmed')
      p.onSelect(made.map(m => m.id))
    } else {
      if (poly.closed || poly.pts.length !== 2) return p.onNotice('Extend works on a single line. Use Edit outline for shapes.')
      const [a, b] = poly.pts, end: 'a' | 'b' = dist(w, a) < dist(w, b) ? 'a' : 'b'
      const np = extendSegment(a, b, end, cutters)
      if (!np) return p.onNotice('Nothing ahead to extend to.')
      p.onCommit({ ...d, updated: Date.now(), entities: d.entities.map(x => x.id === e.id ? { ...poly, pts: end === 'a' ? [np, b] : [a, np], me: [null] } : x) }, 'Extended')
    }
  }

  /* ---------- pointer input ---------- */
  function handlesOf(d: Doc): { kind: 'vertex' | 'corner' | 'radius'; id: string; idx: number; at: Point }[] {
    const sel = pRef.current.selection
    if (sel.length !== 1 || pRef.current.tool !== 'select' || !(pRef.current.handles || fine)) return []
    const e = byId(d, sel[0]); if (!e || e.locked) return []
    if (e.kind === 'rect' || e.kind === 'wardrobe') return corners(e).map((at, idx) => ({ kind: 'corner' as const, id: e.id, idx, at }))
    if (e.kind === 'poly') return e.pts.map((at, idx) => ({ kind: 'vertex' as const, id: e.id, idx, at }))
    if (e.kind === 'circle') return [{ kind: 'radius' as const, id: e.id, idx: 0, at: { x: e.c.x + e.r, y: e.c.y } }]
    return []
  }
  function rotationHandle(d: Doc) {
    const e=pRef.current.selection.length===1&&byId(d,pRef.current.selection[0])
    if(!e||e.locked||e.kind==='door'||e.kind==='window'||pRef.current.tool!=='rotate')return null
    const pts=entityPoints(e)
    if(!pts.length)return null
    const b=bboxOf(pts), pivot={x:b.x+b.w/2,y:b.y+b.d/2}
    return {id:e.id,pivot,at:{x:pivot.x,y:b.y-25/viewRef.current.z}}
  }

  function down(e: RPE<SVGSVGElement>) {
    if (e.button > 1) return
    if (e.pointerType === 'pen') penSeen.current = true
    if (e.pointerType === 'touch' && penDown.current) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
    if (e.pointerType === 'pen') { for (const [id, h] of pointers) if (h.type === 'touch') pointers.delete(id); g.current = null; penDown.current = true; setPen(true) }
    const sp = local(e)
    pointers.set(e.pointerId, { pointer: sp, type: e.pointerType })
    if (pointers.size !== 1) { g.current = null; clearInk(); setLive(null); setDraft(d => d && d.tool === 'poly' ? d : null); return }
    const t = pRef.current.tool, d = docRef.current, w = toWorld(sp), type = e.pointerType, z = viewRef.current.z
    selAtDown.current = pRef.current.selection
    const base = { down: sp, moved: 0, type }
    if (e.button === 1 || t === 'pan') { g.current = { k: 'pan', ...base }; return }
    const rotation=rotationHandle(d)
    if(rotation&&draws(type)&&dist(toScreen(rotation.at),sp)<23){g.current={k:'rotate',...base,id:rotation.id,pivot:rotation.pivot,base:d,angle:Math.atan2(w.y-rotation.pivot.y,w.x-rotation.pivot.x)};return}
    if (!draws(type) && t !== 'select' && !(t === 'measure'||t==='arc'||t==='rotate'||t==='dimension' || t === 'door' || t === 'window' || t === 'eraser' || t === 'text' || t === 'trim' || t === 'extend' || PICK_TOOLS.includes(t))) { g.current = { k: 'pan', ...base }; return }
    if (t === 'select') {
      const canEdit = draws(type)
      if (canEdit) {
        for (const h of handlesOf(d)) if (dist(toScreen(h.at), sp) < (type === 'touch' ? 24 : 13)) { g.current = { k: h.kind, ...base, base: d, id: h.id, idx: h.idx }; return }
      }
      const tol = tolPx(type) / z, oid = openingAt(d, w, tol), hit = oid ? null : hitTest(d, w, tol), id = oid ?? hit?.id
      if(oid&&canEdit){const item=byId(d,oid) as Opening;if(!item.locked&&!item.mo&&!pRef.current.multi){p.onSelect([oid]);g.current={k:'opening',...base,base:d,item,start:w};return}}
      if (id && canEdit && !oid) {
        const ent = byId(d, id)!, sel = pRef.current.selection
        const ids = sel.includes(id) ? sel : [id]
        if (!sel.includes(id) && !pRef.current.multi) p.onSelect([id])
        if (ent.locked || ids.some(i => byId(d, i)?.locked)) { g.current = { k: 'tap', ...base }; return }
        const movers = ids.flatMap(i => family(d, i)).filter((x, i, a) => a.findIndex(y => y.id === x.id) === i)
        g.current = { k: 'move', ...base, startW: w, ids, base: d, primary: id, anchors: movers.flatMap(x => x.kind === 'door' || x.kind === 'window' ? [] : entityPoints(x)).slice(0, 12) }
        return
      }
      g.current = { k: 'tap', ...base }; return
    }
    if (t === 'free' || t === 'smart') { clearInk(); host.current?.classList.add('inking'); g.current = { k: t as 'free', ...base, pts: [w], shown: 0 }; return }
    if (t === 'line' || t === 'rect' || t === 'circle') {
      const start = draft && draft.tool === t && draft.pts.length === 1 ? draft.pts[0] : snap(w, type).point
      g.current = { k: 'draw', ...base, start }; return
    }
    g.current = { k: 'tap', ...base }
  }
  function drawCursor(t: Tool, start: Point | null, w: Point, type: string) {
    const s = snap(w, type, t === 'line' || t === 'poly' ? start ?? undefined : undefined)
    return s
  }
  function motion(e: RPE<SVGSVGElement>) {
    const sp = local(e), entry = pointers.get(e.pointerId)
    const t = pRef.current.tool
    if (!entry) {
      // hover (mouse / pen hover): show snap preview for drawing tools
      if (e.pointerType !== 'touch' && ['line', 'rect', 'circle', 'poly', 'door', 'window','arc'].includes(t)) {
        const start = draft?.pts.length ? draft.pts[draft.pts.length - 1] : null
        const s = drawCursor(t, start, toWorld(sp), e.pointerType)
        setDraft(d => d && d.tool === t ? { ...d, cursor: s.point, snap: s } : { tool: t, pts: [], cursor: s.point, snap: s })
      }
      return
    }
    pointers.set(e.pointerId, { ...entry, pointer: sp })
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)![1].pointer
      zoomAt(dist(other, sp) / Math.max(1, dist(other, entry.pointer)), mid(other, entry.pointer), mid(other, sp)); return
    }
    const cur = g.current; if (!cur) return
    cur.moved = Math.max(cur.moved, dist(sp, cur.down))
    const w = toWorld(sp)
    switch (cur.k) {
      case 'pan': zoomAt(1, entry.pointer, sp); break
      case 'tap': if (cur.moved >= slop(cur.type)) zoomAt(1, entry.pointer, sp); break
      case 'free': case 'smart': {
        const box = e.currentTarget.getBoundingClientRect()
        const samples = e.nativeEvent.getCoalescedEvents?.() ?? []
        for (const sample of samples.length ? samples : [e.nativeEvent]) {
          const at = { x: sample.clientX - box.left, y: sample.clientY - box.top }
          if (dist(toScreen(cur.pts[cur.pts.length - 1]), at) > 2) cur.pts.push(toWorld(at))
        }
        if (cur.pts.length !== cur.shown) { cur.shown = cur.pts.length; ink.current?.setAttribute('points', cur.pts.map(q => { const s = toScreen(q); return `${s.x.toFixed(1)},${s.y.toFixed(1)}` }).join(' ')) }
        if (cur.k === 'smart') previewStroke(cur.pts)
        break
      }
      case 'draw': {
        if (cur.moved < slop(cur.type)) break
        const s = snap(w, cur.type, pRef.current.tool === 'line' ? cur.start : undefined)
        setDraft({ tool: pRef.current.tool, pts: [cur.start], cursor: s.point, snap: s }); break
      }
      case 'move': {
        if (cur.moved < slop(cur.type)) break
        let dx = w.x - cur.startW.x, dy = w.y - cur.startW.y, sn: SnapResult | null = null
        let bestD = Infinity
        for (const a of cur.anchors) {
          const s = snap({ x: a.x + dx, y: a.y + dy }, cur.type, undefined, cur.ids.flatMap(i => family(cur.base, i).map(x => x.id)))
          if (s.kind !== 'none') { const dd = dist(s.point, { x: a.x + dx, y: a.y + dy }); if (dd < bestD) { bestD = dd; sn = s; dx = s.point.x - a.x; dy = s.point.y - a.y } }
        }
        if (!sn) { dx = Math.round(dx * 10) / 10; dy = Math.round(dy * 10) / 10 }
        const next = moveEntities(cur.base, cur.ids, tidy(dx), tidy(dy)); setLive(next)
        setDraft({ tool: 'select', pts: [cur.startW], cursor: w, snap: sn }); break
      }
      case 'opening': {
        if(cur.moved<slop(cur.type))break
        const geometry=openingGeometry(cur.base,cur.item)
        if(!geometry)break
        const offset=tidy(Math.max(0,cur.item.offset+(w.x-cur.start.x)*geometry.dir.x+(w.y-cur.start.y)*geometry.dir.y))
        const item={...cur.item,offset}
        if(!validateOpening(cur.base,item)&&!openingClash(cur.base,item))setLive({...cur.base,entities:cur.base.entities.map(e=>e.id===item.id?item:e)})
        break
      }
      case 'rotate': {
        if(cur.moved<slop(cur.type))break
        const raw=(Math.atan2(w.y-cur.pivot.y,w.x-cur.pivot.x)-cur.angle)*180/Math.PI
        const step=prefs.snapEnabled!==false&&prefs.snap.angle?prefs.snap.angleStep:1
        const angle=Math.round(raw/step)*step
        const r=rotateEntity(cur.base,cur.id,angle,cur.pivot)
        if(r.ok)setLive(r.doc)
        setDraft({tool:'rotate',pts:[cur.pivot,{x:angle,y:0}],cursor:w,snap:null})
        break
      }
      case 'vertex': case 'corner': case 'radius': {
        if (cur.moved < slop(cur.type)) break
        const ent = byId(cur.base, cur.id)!, s = snap(w, cur.type, undefined, [cur.id]), q = s.point
        let next: Entity = ent
        if (cur.k === 'vertex' && ent.kind === 'poly') {
          if(ent.me[cur.idx]||ent.me[(cur.idx-1+ent.pts.length)%ent.pts.length]){p.onNotice('Clear the confirmed reading before moving this corner.');break}
          next={...ent,pts:ent.pts.map((v,i)=>i===cur.idx?q:v),fillets:undefined}
        }
        else if (cur.k === 'radius' && ent.kind === 'circle') next = { ...ent, r: Math.max(1, tidy(dist(ent.c, q))), mr: null }
        else if (cur.k === 'corner' && (ent.kind === 'rect' || ent.kind === 'wardrobe')) {
          const resized=resizeBox(ent,cur.idx,q)
          if(ent.mw&&cmToMm(resized.w)!==ent.mw.mm||ent.md&&cmToMm(resized.d)!==ent.md.mm){p.onNotice('Use the dimension label to change a confirmed size.');break}
          next={...resized,mw:ent.mw,md:ent.md}
        }
        setLive({ ...cur.base, entities: cur.base.entities.map(x => x.id === ent.id ? next : x) })
        setDraft({ tool: 'select', pts: [], cursor: q, snap: s }); break
      }
    }
  }
  function resizeBox<T extends Rect | Wardrobe>(e: T, i: number, q: Point): T {
    const c = Math.cos(rad(e.rot)), s = Math.sin(rad(e.rot))
    const loc = (pt: Point) => ({ u: (pt.x - e.x) * c + (pt.y - e.y) * s, v: -(pt.x - e.x) * s + (pt.y - e.y) * c })
    const opp = [[0, 0], [e.w, 0], [e.w, e.d], [0, e.d]][(i + 2) % 4], l = loc(q)
    const u0 = Math.min(opp[0], l.u), u1 = Math.max(opp[0], l.u), v0 = Math.min(opp[1], l.v), v1 = Math.max(opp[1], l.v)
    const w = Math.max(1, tidy(u1 - u0)), d = Math.max(1, tidy(v1 - v0))
    return { ...e, x: tidy(e.x + c * u0 - s * v0), y: tidy(e.y + s * u0 + c * v0), w, d, mw: Math.abs(w - e.w) < 1e-6 ? e.mw : null, md: Math.abs(d - e.d) < 1e-6 ? e.md : null }
  }
  function release(id: number) { const en = pointers.get(id); pointers.delete(id); if (en?.type === 'pen') { penDown.current = false; setPen(false) } return en }
  function up(e: RPE<SVGSVGElement>) {
    if (!release(e.pointerId)) return
    const cur = g.current; g.current = null
    clearInk()
    if (!cur) { setLive(null); return }
    const sp = local(e), w = toWorld(sp), isTap = cur.moved < slop(cur.type)
    const t = pRef.current.tool
    if (cur.k === 'pan' || cur.k === 'tap') { if (isTap && cur.k === 'tap') tapAt(w, cur.type, sp); return }
    if (cur.k === 'smart' || cur.k === 'free') {
      if (cur.k === 'smart') {
      setDraft(null)
      if (isTap) return
      const d = docRef.current, smart = prefs.smart
      const r = applyStroke(d, [...cur.pts, w], 1 / viewRef.current.z, { ...smart, snap: smart.snap && prefs.snapEnabled !== false && !alt.current }, prefs.snap.grid ? prefs.gridSize : 0)
      if (!r) return
      p.onCommit(r.doc); p.onNotice(r.note, 'info'); p.onSelect([])
      return
      }
      setDraft(null)
      if (cur.pts.length > 2 && !isTap) {
        const d = docRef.current
        add({ kind: 'free', id: uid(), name: `Sketch ${d.entities.length + 1}`, role: 'annotation', pts: cur.pts.map(tidyPt), width: 2 }, 'Drew')
      }
      return
    }
    if (cur.k === 'draw') {
      if (!isTap) { const b = snap(w, cur.type, t === 'line' ? cur.start : undefined).point; setDraft(null); finishDraw(t, cur.start, b); return }
      // tap: first tap fixes the start point, second tap finishes
      if (draft && draft.tool === t && draft.pts.length === 1) { const b = snap(w, cur.type, t === 'line' ? draft.pts[0] : undefined).point; setDraft(null); finishDraw(t, draft.pts[0], b) }
      else setDraft({ tool: t, pts: [cur.start], cursor: cur.start, snap: null })
      return
    }
    // move / handle drags
    setDraft(null)
    const result = live; setLive(null)
    if (isTap || !result) { if ((cur.k === 'move' || cur.k==='opening') && isTap) tapAt(w, cur.type, sp); return }
    const d = cur.base
    // validate: closed outlines must stay simple, openings must still fit
    const bad = result.entities.find(x => (x.kind === 'poly' && x.closed && !isSimplePolygon(x.pts)))
    if (bad) { p.onNotice('That would make the outline cross itself, so it was not changed.'); return }
    const broken = result.entities.find(x => (x.kind === 'door' || x.kind === 'window') && validateOpening(result, x))
    if (broken && !d.entities.some(x => x.id === broken.id && validateOpening(d, x as Opening))) { p.onNotice(`${broken.name} would no longer fit in its wall, so nothing was changed.`); return }
    p.onCommit(result, cur.k === 'move' || cur.k==='opening' ? 'Moved' : cur.k==='rotate'?'Rotated':'Resized')
  }
  function cancel(e: RPE<SVGSVGElement>) { release(e.pointerId); if (!pointers.size) { g.current = null; setLive(null); setDraft(d => d && d.tool === 'poly' ? d : null) } clearInk() }

  /** Live Smart Draw preview: the shape that lifting the Pencil now would create. */
  function previewStroke(pts: Point[]) {
    const now = performance.now()
    if (now - guessAt.current < 90) return
    guessAt.current = now
    const smart = prefs.smart, z = viewRef.current.z
    const shape = smart.recognize ? recognize(pts, 1 / z, { ...smart, snap: smart.snap && prefs.snapEnabled !== false }) : null
    guess.current?.setAttribute('d', shape?.certain ? shape.pts.map((q, i) => { const s = toScreen(q); return `${i ? 'L' : 'M'}${s.x.toFixed(1)} ${s.y.toFixed(1)}` }).join('') + (shape.closed ? 'Z' : '') : '')
    // Show where the stroke will join: its own start, or the end of an earlier open line.
    const tip = pts[pts.length - 1]
    const ends = docRef.current.entities.flatMap(e => e.kind === 'poly' && !e.closed ? [e.pts[0], e.pts[e.pts.length - 1]] : [])
    const hit = smart.snap && [...(pts.length > 12 ? [pts[0]] : []), ...ends].find(q => dist(q, tip) * z < 30)
    if (hit) { const s = toScreen(hit); snapDot.current?.setAttribute('cx', String(s.x)); snapDot.current?.setAttribute('cy', String(s.y)) }
    snapDot.current?.setAttribute('r', hit ? '9' : '0')
  }

  // polyline: each click adds a point (separate from the drag state machine so taps are never lost)
  function polyTap(e: RPE<SVGSVGElement>) {
    if (pRef.current.tool !== 'poly' || e.button > 1) return
    const cur = g.current; if (cur && cur.moved >= slop(cur.type)) return
    if (!draws(e.pointerType)) return
    const w = toWorld(local(e)), pts = draft?.tool === 'poly' ? draft.pts : []
    const s = snap(w, e.pointerType, pts[pts.length - 1])
    if (pts.length >= 3 && dist(toScreen(pts[0]), toScreen(s.point)) < (e.pointerType === 'touch' ? 22 : 12)) { finishPoly(true); return }
    if (pts.length && dist(pts[pts.length - 1], s.point) < .5) return
    setDraft({ tool: 'poly', pts: [...pts, s.point], cursor: s.point, snap: s })
  }

  /* ---------- scene ---------- */
  const z = view.z
  const tx = (q: Point) => ({ x: q.x * z + view.x, y: q.y * z + view.y })
  const items = useMemo(() => dimItems(shown, prefs.dimMode, p.selection, p.unit, p.editingKey ?? '', prefs.tolerance), [shown, prefs.dimMode, p.selection, p.unit, p.editingKey, prefs.tolerance])
  const placed = useMemo(() => layoutDims(items, q => ({ x: q.x * view.z + view.x, y: q.y * view.z + view.y }), size, shown.labelOff ?? {}, p.editingKey ?? ''), [items, view, size, shown.labelOff, p.editingKey])
  const bad = useMemo(() => {
    const ids: string[] = []
    for (const d of shown.dims) if (d.meas) { const it = items.find(i => i.key === 'dim:' + d.id); if (it && it.status === 'conflict') ids.push(d.a.id, d.b.id) }
    return ids
  }, [shown, items])
  const selected = new Set(p.selection)
  const rooms = useMemo(() => detectRooms(shown).rooms, [shown])
  const picked = roomOfSelection(rooms, p.activeRoom ? [p.activeRoom] : p.selection)?.entity ?? null
  // Room names step aside from the menus and panels that float over the canvas.
  const [panels, setPanels] = useState<Box[]>([])
  useLayoutEffect(() => {
    const canvas = el.current?.getBoundingClientRect(), stage = host.current?.parentElement
    if (!canvas || !stage) return
    const found = [...stage.querySelectorAll('.rf-ctx,.rf-opening-info,.rf-survey,.rf-guided,.rf-quick,.rf-keypad,.rf-poly,.rf-zoom,.rf-display,.rf-palette,.rf-cad-controls,.rf-smart>.rf-btn')].map(node => {
      const b = node.getBoundingClientRect()
      return { x: Math.round(b.left - canvas.left + b.width / 2), y: Math.round(b.top - canvas.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height) }
    })
    if (JSON.stringify(found) !== JSON.stringify(panels)) setPanels(found)
  })
  const names = labelRooms(rooms, tx, size, placed, panels)
  // Room outlines that are still "custom" shapes get the room label only, not an object label as well.
  const objectDoc = useMemo(() => {
    const ids = new Set(rooms.map(r => r.entity))
    return { ...shown, entities: shown.entities.map(e => ids.has(e.id) && e.role !== 'room' ? { ...e, role: 'room' as const } : e) }
  }, [shown, rooms])
  // Doors and windows are drawn last so a neighbouring room's wall never paints over them.
  const ordered = useMemo(() => ({ ...shown, entities: [...shown.entities].sort((a, b) => Number(a.kind === 'door' || a.kind === 'window') - Number(b.kind === 'door' || b.kind === 'window')) }), [shown])
  const hs = handlesOf(shown), rotation=rotationHandle(doc)

  // grid
  const nextStep = (v: number) => { const pw = 10 ** Math.floor(Math.log10(v)), m = Math.round(v / pw); return m < 2 ? 2 * pw : m < 5 ? 5 * pw : 10 * pw }
  let gridStep = prefs.gridSize; while (gridStep * z < 14) gridStep = nextStep(gridStep)
  const mant = Math.round(gridStep / 10 ** Math.floor(Math.log10(gridStep)))
  const major = gridStep * (mant === 2 ? 5 : mant === 5 ? 2 : 10)
  const px = gridStep * z, mpx = major * z
  const scaleCm = niceStep(110 / z), scalePx = scaleCm * z

  const bodyLabel = (it: Placed) => {
    const sel = selected.has(it.owner)
    return <button key={it.key} type="button" data-dim={it.key} data-status={it.status} data-sel={sel ? 1 : 0} data-hl={p.highlight === it.key || p.editingKey === it.key ? 1 : 0}
      className={`rf-dimlbl ${it.status} ${sel ? 'sel' : ''} ${p.highlight === it.key || p.editingKey === it.key ? 'hl' : ''} ${it.target ? '' : 'ro'}`}
      style={{ left: it.x, top: it.y, transform: `translate(-50%,-50%) rotate(${it.rot}deg)` }}
      aria-label={`${it.text}, ${it.status}${it.target ? ', tap to edit' : ''}`}
      onPointerDown={ev => labelDown(ev, it)} onPointerMove={labelMove} onPointerUp={ev => labelUp(ev, it)} onPointerCancel={() => { lbl.current = null }}><span aria-hidden="true">{({confirmed:'✓ ',estimated:'≈ ',derived:'= ',conflict:'! '})[it.status]}</span>{it.text}</button>
  }
  const lbl = useRef<{ x: number; y: number; moved: boolean; off: number; id: number } | null>(null)
  function labelDown(ev: RPE<HTMLButtonElement>, it: Placed) { ev.stopPropagation(); try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch { /* ok */ } lbl.current = { x: ev.clientX, y: ev.clientY, moved: false, off: it.off, id: ev.pointerId } }
  function labelMove(ev: RPE<HTMLButtonElement>) {
    const l = lbl.current; if (!l || l.id !== ev.pointerId) return
    if (Math.hypot(ev.clientX - l.x, ev.clientY - l.y) > 8) l.moved = true
  }
  function labelUp(ev: RPE<HTMLButtonElement>, it: Placed) {
    const l = lbl.current; lbl.current = null; if (!l) return
    if (l.moved) { const off = (ev.clientX - l.x) * it.nx + (ev.clientY - l.y) * it.ny + l.off; p.onLabelOff(it.key, Math.max(10, Math.min(220, off))); return }
    if (it.target) p.onEdit(it.target, { x: it.x, y: it.y })
  }

  const cursor = tool === 'pan' ? 'grab' : tool === 'select' ? 'default' : 'crosshair'
  const sn = draft?.snap
  const preview = draft && draft.cursor ? draft : null
  const prevShape = (() => {
    if (!preview) return null
    const [a] = preview.pts, c = preview.cursor!
    if(preview.tool==='arc'&&preview.pts.length===2){const r=arcThrough(preview.pts[0],preview.pts[1],c);if(r){const at=(angle:number)=>tx({x:r.c.x+r.r*Math.cos(rad(angle)),y:r.c.y+r.r*Math.sin(rad(angle))});const A=at(r.a0),B=at(r.a1);return <path className="rf-ghost" d={`M${A.x} ${A.y} A${r.r*z} ${r.r*z} 0 ${(r.a1-r.a0+360)%360>180?1:0} 1 ${B.x} ${B.y}`}/>}}
    if (preview.tool === 'rect' && a) { const A = tx(a), C = tx(c); return <rect x={Math.min(A.x, C.x)} y={Math.min(A.y, C.y)} width={Math.abs(C.x - A.x)} height={Math.abs(C.y - A.y)} className="rf-ghost" /> }
    if (preview.tool === 'line' && a) { const A = tx(a), C = tx(c); return <line x1={A.x} y1={A.y} x2={C.x} y2={C.y} className="rf-ghost" /> }
    if (preview.tool === 'circle' && a) { const A = tx(a); return <circle cx={A.x} cy={A.y} r={dist(a, c) * z} className="rf-ghost" /> }
    if (preview.tool === 'poly' && preview.pts.length) return <polyline className="rf-ghost" points={[...preview.pts, c].map(q => { const s = tx(q); return `${s.x},${s.y}` }).join(' ')} />
    return null
  })()
  const liveLen = (() => {
    if (!preview || !preview.pts.length) return null
    const a = preview.pts[preview.pts.length - 1], c = preview.cursor!
    if (preview.tool==='select'&&g.current?.k==='move') return (Math.round(dist(a,c)*10)/10)+' cm moved'
    if (preview.tool==='rotate') return preview.pts[1].x+'°'
    if (preview.tool === 'rect') return `${Math.round(Math.abs(c.x - a.x) * 10) / 10} × ${Math.round(Math.abs(c.y - a.y) * 10) / 10} cm`
    if (preview.tool === 'line' || preview.tool === 'poly') return `${Math.round(dist(a, c) * 10) / 10} cm`
    if (preview.tool === 'circle') return `r ${Math.round(dist(a, c) * 10) / 10} cm`
    return null
  })()

  return <div className="rf-sheet" ref={host} data-tool={tool}>
    <svg ref={el} className="rf-svg" style={{ cursor }} onPointerDown={ev => { down(ev) }} onPointerMove={motion} onPointerUp={ev => { polyTap(ev); up(ev) }} onPointerCancel={cancel} onPointerLeave={ev => { if (ev.pointerType !== 'touch' && !pointers.size) setDraft(d => d && d.pts.length === 0 ? null : d) }} onContextMenu={ev => ev.preventDefault()} data-view={`${view.x.toFixed(1)},${view.y.toFixed(1)},${view.z.toFixed(4)}`}>
      <defs>
        <pattern id="rf-g1" width={px} height={px} patternUnits="userSpaceOnUse" x={view.x % px} y={view.y % px}><circle cx={0} cy={0} r={1.1} fill="#5C7490" opacity=".32" /></pattern>
        <pattern id="rf-g2" width={mpx} height={mpx} patternUnits="userSpaceOnUse" x={view.x % mpx} y={view.y % mpx}><path d={`M0 0H${mpx}M0 0V${mpx}`} stroke="#5C7490" strokeWidth=".6" opacity=".18" fill="none" /></pattern>
      </defs>
      {prefs.grid && <><rect width="100%" height="100%" fill="url(#rf-g1)" />{prefs.majorGrid && <rect width="100%" height="100%" fill="url(#rf-g2)" />}</>}
      {prefs.rulers && <Rulers view={view} size={size} />}
      <RoomFills rooms={rooms} picked={picked} tx={tx} />
      <Shapes doc={ordered} selection={p.selection} bad={bad} tx={tx} z={z} />
      <ObjectLabels doc={objectDoc} selected={selected} tx={tx} size={size} dims={[...placed, ...names.map(n => ({ ...placed[0], x: n.x, y: n.y, w: n.w, rot: 0 }))]} />
      {placed.map(it => <DimLines key={it.key} it={it} hl={p.highlight === it.key || p.editingKey === it.key} sel={selected.has(it.owner)} />)}
      {sn && sn.guides.map((gd, i) => { const a = tx(gd.a), b = tx(gd.b); return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="rf-guide" /> })}
      {sn && sn.kind !== 'none' && sn.kind !== 'grid' && (() => { const s = tx(sn.point); return <g className="rf-snap"><circle cx={s.x} cy={s.y} r={7} /><text x={s.x + 11} y={s.y - 9}>{sn.kind}</text></g> })()}
      <RoomNames names={names} picked={picked} />
      {prevShape}
      <path ref={guess} className="rf-ghost rf-guess" />
      <polyline ref={ink} className="rf-ink" />
      <circle ref={snapDot} className="rf-pend" r={0} />
      {pending && (() => { const s = tx(pending.point); return <circle cx={s.x} cy={s.y} r={9} className="rf-pend" /> })()}
      {rotation&&(()=>{const a=tx(rotation.at),b=tx(rotation.pivot);return <g className="rf-rotate-handle"><line x1={a.x} y1={a.y} x2={b.x} y2={b.y}/><circle cx={a.x} cy={a.y} r={10}/><circle cx={b.x} cy={b.y} r={3}/></g>})()}
      {hs.map(h => { const s = tx(h.at); return <rect key={h.kind + h.idx} x={s.x - 6} y={s.y - 6} width={12} height={12} rx={3} className="rf-handle" data-handle={h.kind} /> })}
      {liveLen && preview?.cursor && (() => { const s = tx(preview.cursor); return <text x={s.x + 14} y={s.y + 22} className="rf-live">{liveLen}</text> })()}
    </svg>
    <div className="rf-labels" aria-live="off">{placed.map(bodyLabel)}{prefs.dimMode!=='hidden'&&shown.angles?.map(item=>{
      if(prefs.dimMode!=='all'&&!selected.has(item.a.id)&&!selected.has(item.b.id))return null
      const a=edge(shown,item.a),b=edgeAngle(shown,item.a,item.b)
      if(!a||b===null)return null
      const pt=tx(mid(...a));return <button key={item.id} className="rf-dimlbl derived" style={{left:pt.x,top:pt.y-21,transform:'translate(-50%,-50%)'}} onClick={()=>p.onAngle(item.id)}>{b.toFixed(1)}°</button>
    })}</div>
    {pen && <div className="rf-pen"><span />Pencil active · fingers pan and zoom</div>}
    {!doc.entities.length && !draft && <div className="rf-empty"><b>Start your sketch</b>{tool === 'smart' ? 'Draw the rough shape of the room. It snaps into straight walls.' : 'Pick Smart Draw to sketch a room, or a tool from the toolbar.'}<small>{TOOL_HINT[tool]}</small></div>}
    <div className="rf-scalebar" aria-hidden="true"><i style={{ width: scalePx }} /><span>{scaleCm >= 100 ? `${scaleCm / 100} m` : `${scaleCm} cm`}</span></div>
  </div>
})
export default Canvas

function DimLines({ it, hl, sel }: { it: Placed; hl: boolean; sel: boolean }) {
  const { pa, pb, nx, ny, off, x, y, w, rot } = it
  const A = { x: pa.x + nx * off, y: pa.y + ny * off }, B = { x: pb.x + nx * off, y: pb.y + ny * off }
  const ux = it.len ? (pb.x - pa.x) / it.len : 1, uy = it.len ? (pb.y - pa.y) / it.len : 0
  const along = ((x - A.x) * ux + (y - A.y) * uy), half = w / 2 + 3
  const segs: [Point, Point][] = []
  const lenA = ((B.x - A.x) * ux + (B.y - A.y) * uy)
  if (lenA > w + 14) { segs.push([A, { x: A.x + ux * (along - half), y: A.y + uy * (along - half) }], [{ x: A.x + ux * (along + half), y: A.y + uy * (along + half) }, B]) } else segs.push([A, B])
  const cls = `rf-dl ${it.status} ${hl ? 'hl' : ''} ${sel ? 'sel' : ''}`
  void rot
  const ext = (q: Point, base: Point) => <line x1={q.x + nx * 3} y1={q.y + ny * 3} x2={base.x + nx * 5} y2={base.y + ny * 5} />
  const tick = (q: Point) => <line x1={q.x - ux * 4 - nx * 4} y1={q.y - uy * 4 - ny * 4} x2={q.x + ux * 4 + nx * 4} y2={q.y + uy * 4 + ny * 4} />
  return <g className={cls}>{(sel || hl) && <>{ext(pa, A)}{ext(pb, B)}</>}{segs.map((s, i) => <line key={i} x1={s[0].x} y1={s[0].y} x2={s[1].x} y2={s[1].y} />)}{tick(A)}{tick(B)}</g>
}
function Rulers({ view, size }: { view: View; size: { w: number; h: number } }) {
  const step = niceStep(60 / view.z), out: ReactElement[] = []
  const x0 = Math.ceil(-view.x / view.z / step) * step, y0 = Math.ceil(-view.y / view.z / step) * step
  for (let v = x0; v * view.z + view.x < size.w; v += step) { const sx = v * view.z + view.x; out.push(<g key={'x' + v}><line x1={sx} y1={0} x2={sx} y2={9} /><text x={sx + 3} y={20}>{v}</text></g>) }
  for (let v = y0; v * view.z + view.y < size.h; v += step) { const sy = v * view.z + view.y; out.push(<g key={'y' + v}><line x1={0} y1={sy} x2={9} y2={sy} /><text x={12} y={sy + 4}>{v}</text></g>) }
  return <g className="rf-ruler">{out}</g>
}
// referenced only for types
export type { Rect }
