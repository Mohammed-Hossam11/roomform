import { useMemo, useState } from 'react'
import { Modal } from '../ui'
import { roomTypes, type Project, type RoomType } from '../model'
import { detectRooms } from '../apartment/detect'
import { SPACE_TYPES, type SpaceType } from '../apartment/types'
import { bboxOf, byId, outlineOf, type Doc, type Point } from './model'
import { openingGeometry } from './ops'
import { keepRoomsConnected } from './survey'
import { defaultHeight, furnitureCandidates, mappingFor, type ConversionOptions, type Mapping, type RoomPlan } from './convert'
import { interiorPoint } from '../apartment/walls'
import { buildPlan, handoffOf, type Scope } from './rooms'

export type GeneratedContent = Pick<RoomPlan, 'doors' | 'windows' | 'furniture' | 'annotations'>
export type GenerateRoom = (name: string, type: RoomType, room: Project['room'], content: GeneratedContent) => string | null
const mappings: [Mapping, string][] = [
  ['bed','Bed'], ['desk','Desk'], ['wardrobe','Wardrobe'], ['sofa','Sofa'], ['rattan-table','Table'], ['chair','Chair'],
  ['bedside','Side table'], ['column','Column'], ['countertop','Countertop'], ['wall','Internal wall'],
  ['custom','Custom 3D block'], ['opening','Opening (place in Draft)'], ['ignore','Ignore'],
]
const points = (list: Point[]) => list.map(p => `${p.x},${p.y}`).join(' ')

export default function GenerateRoomDialog({ doc, selectedId, tolerance, onClose, onGenerate, onAdjust }: {
  doc: Doc; selectedId?: string; tolerance: number; onClose: () => void; onGenerate: GenerateRoom; onAdjust: (doc: Doc) => void
}) {
  const found = useMemo(() => detectRooms(doc), [doc])
  const rooms = found.rooms
  // A second outline that cannot be used yet still counts: the floor plan must not quietly shrink to one room.
  const several = rooms.length + found.issues.filter(i => i.blocking && !rooms.some(r => r.entity === i.id)).length > 1
  const [picked, setScope] = useState<Scope | null>(null)
  const scope: Scope = picked ?? (several ? 'all' : 'selected')
  const [roomId, setRoomId] = useState(() => rooms.find(r => r.entity === selectedId)?.entity ?? (rooms.length === 1 ? rooms[0].entity : ''))
  const [excluded, setExcluded] = useState<string[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [types, setTypes] = useState<Record<string, SpaceType>>({})
  const [name, setName] = useState('')
  const [type, setType] = useState<RoomType>('custom')
  const [options, setOptions] = useState<ConversionOptions>({})
  const [error, setError] = useState('')
  const [ack, setAck] = useState(false)
  const build = useMemo(() => buildPlan(doc, found, scope, roomId, {
    ...options, tolerance, exclude: excluded, types,
    names: Object.fromEntries(Object.entries(names).flatMap(([id, v]) => v.trim() ? [[id, v.trim()]] : [])),
  }), [doc, found, scope, roomId, options, tolerance, excluded, types, names])
  const { single, apartment, closures } = build
  const plan = single ?? apartment
  const room = scope === 'selected' ? rooms.find(r => r.entity === roomId) : undefined
  const shown = scope === 'all' ? rooms.filter(r => !excluded.includes(r.entity)) : room ? [room] : []
  const source = shown.length === 1 ? byId(doc, shown[0].entity) : undefined
  const roomName = single ? names[single.room.id]?.trim() || (single.name === 'Room' ? doc.name : single.name) : doc.name
  const reset = () => { setAck(false); setError('') }
  const update = (patch: ConversionOptions) => { setOptions(o => ({ ...o, ...patch })); reset() }
  const toggle = (id: string, out: boolean) => { setExcluded(list => out ? [...list, id] : list.filter(x => x !== id)); reset() }
  // In "Selected room" the other drawings' problems are listed for information only.
  // A reading conflict has its own panel below, with the proposed correction.
  const issues = [...new Map([...build.issues, ...(scope === 'selected' ? found.issues.map(i => ({ ...i, blocking: false })) : [])].map(i => [i.reason, i])).values()]
    .filter(i => !closures.some(c => c.id === i.id && i.reason.includes('Wall readings disagree')))
  const nameOf = (id: string) => names[id]?.trim() || rooms.find(r => r.entity === id)?.name || byId(doc, id)?.name || 'Outline'
  const skipped = plan?.skipped ?? [], warnings = plan?.warnings ?? []
  const review = !!plan && (skipped.length > 0 || warnings.length > 0 || issues.length > 0 || excluded.length > 0 && scope === 'all')

  /* ---------- preview of the whole drawing ---------- */
  const conflictEdges = closures.flatMap(c => { const r = rooms.find(x => x.entity === c.id)!; return c.closure.conflicts.map(i => ({ key: c.id + i, a: r.pts[i], b: r.pts[(i + 1) % r.pts.length] })) })
  // Outlines that have a problem but are not rooms are drawn too, so nothing disappears.
  const broken = found.issues.flatMap(i => {
    const e = i.id && !rooms.some(r => r.entity === i.id) ? byId(doc, i.id) : null
    const pts = e ? outlineOf(e) ?? (e.kind === 'poly' || e.kind === 'free' ? e.pts : null) : null
    return pts?.length ? [{ id: i.id!, pts, blocking: i.blocking }] : []
  })
  const all = [...rooms.flatMap(r => r.pts), ...broken.flatMap(b => b.pts)]
  const box = all.length ? bboxOf(all) : null
  const pad = box ? Math.max(box.w, box.d) * .06 + 5 : 0
  const size = box ? Math.max(box.w, box.d) / 26 : 0

  return <Modal title={closures.length ? 'Measurement conflict' : 'Generate 3D'} onClose={onClose} className="rf-convert">
    <form className="modal-body" onSubmit={e => {
      e.preventDefault()
      const handoff = handoffOf(build)
      if (!handoff || review && !ack) return
      const message = onGenerate(name.trim() || roomName, type, handoff.room, handoff.content)
      if (message) setError(message)
    }}>
      {several && <div className="rf-scope" role="radiogroup" aria-label="What to generate">{([['all', 'Entire floor plan'], ['selected', 'Selected room']] as const).map(([v, label]) =>
        <button type="button" role="radio" aria-checked={scope === v} className={scope === v ? 'on' : ''} key={v} onClick={() => { setScope(v); setName(''); reset() }}>{label}</button>)}</div>}
      {scope === 'selected' && rooms.length > 1 && <label className="modal-text-field"><span>Room boundary</span><select value={roomId} onChange={e => { setRoomId(e.target.value); setName(''); reset() }}>
        <option value="">Choose a boundary</option>{rooms.map((r, i) => <option key={r.entity} value={r.entity}>{nameOf(r.entity)} · {i + 1}</option>)}
      </select></label>}

      {box && box.w > 0 && box.d > 0 && <svg className="rf-convert-preview" viewBox={`${box.x - pad} ${box.y - pad} ${box.w + 2 * pad} ${box.d + 2 * pad}`} role="img" aria-label="Floor plan preview">
        {rooms.map(r => { const on = shown.some(s => s.entity === r.entity), c = interiorPoint(r.pts); return <g key={r.entity} data-preview-room={r.entity} data-included={on ? 1 : 0} opacity={on ? 1 : .4}>
          <polygon points={points(r.pts)} fill="#173d4b" stroke="#64e7fa" strokeDasharray={on ? undefined : '5 4'} vectorEffect="non-scaling-stroke" />
          <text x={c.x} y={c.y} textAnchor="middle" dominantBaseline="middle" fill="#edf6ff" fontSize={size}>{nameOf(r.entity)}</text>
        </g> })}
        {broken.map(b => <polyline key={b.id} points={points(b.pts)} fill="none" stroke={b.blocking ? '#ff6565' : '#ffbd6f'} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />)}
        {doc.entities.map(e => { if (e.kind !== 'door' && e.kind !== 'window') return null; const g = openingGeometry(doc, e); return g && <line key={e.id} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} stroke={e.kind === 'door' ? '#ffbd6f' : '#c9b6ff'} strokeWidth={4} vectorEffect="non-scaling-stroke" /> })}
        {conflictEdges.map(c => <line key={c.key} x1={c.a.x} y1={c.a.y} x2={c.b.x} y2={c.b.y} stroke="#ff6565" strokeWidth={4} vectorEffect="non-scaling-stroke" />)}
      </svg>}

      {apartment && <p className="rf-convert-stats">{apartment.spaces.length} rooms · {apartment.walls} walls ({apartment.internalWalls} shared) · {apartment.doors.length} {apartment.doors.length === 1 ? 'door' : 'doors'} · {apartment.windows.length} {apartment.windows.length === 1 ? 'window' : 'windows'} · {(apartment.area / 10000).toFixed(2)} m² total floor</p>}
      {single && <p className="rf-convert-stats">{single.boundary.wallIds.length} walls · {(single.area / 10000).toFixed(2)} m² floor · {(single.perimeter / 100).toFixed(2)} m perimeter<br />{single.doors.length} {single.doors.length === 1 ? 'door' : 'doors'} · {single.windows.length} {single.windows.length === 1 ? 'window' : 'windows'} · {single.furniture.length} objects</p>}
      {(several || apartment) && <p className="modal-text">A wall shared by two rooms is centred on the drawn line, so each of those rooms loses half a wall thickness of clear space; external walls are added outward.</p>}

      {!build.ok && !closures.length && !issues.some(i => i.blocking && build.reason.includes(i.reason)) && <p className="modal-error" role="alert">{build.reason}</p>}
      {issues.length > 0 && <ul className="rf-issues" aria-label="Issues">{issues.map(i => <li key={i.reason} className={i.blocking ? 'blocking' : ''} role={i.blocking ? 'alert' : undefined}>
        <span>{i.reason}</span>
        {scope === 'all' && i.blocking && [i.id, i.overlaps].map(id => id && <button type="button" className="ghost-button" key={id} onClick={() => toggle(id, true)}>Exclude {nameOf(id)}</button>)}
      </li>)}</ul>}
      {scope === 'all' && excluded.map(id => <p className="rf-excluded" key={id}><span>{nameOf(id)} is excluded and stays in Draft.</span><button type="button" className="ghost-button" onClick={() => toggle(id, false)}>Include {nameOf(id)}</button></p>)}

      {closures.map(({ id, name: label, closure }) => <div className="rf-closure" key={id}>
        <p className="modal-error" role="alert">{rooms.length > 1 ? label + ': ' : ''}Wall readings disagree with the outline. Horizontal closure discrepancy {Math.abs(closure.dx).toFixed(1)} cm, vertical {Math.abs(closure.dy).toFixed(1)} cm. Recheck walls {closure.conflicts.map(i => i + 1).join(', ')} and their headings.</p>
        {closure.proposal && <div>
          <p className="modal-text">Proposed estimated lengths for {closure.proposal.edges.map(e => `wall ${e.index + 1} · ${e.cm.toFixed(1)} cm`).join(', ')}. Confirmed laser readings are preserved.</p>
          <button type="button" className="ghost-button" onClick={() => {
            const moved = keepRoomsConnected(doc, closure.proposal!.doc, id)
            if (!moved.ok) return setError(moved.message)
            onAdjust(moved.doc); reset()
          }}>Apply proposed correction</button>
        </div>}
      </div>)}

      {scope === 'all' && several && rooms.length > 0 && <div className="rf-rooms" aria-label="Rooms">{rooms.map((r, i) => { const on = !excluded.includes(r.entity), space = apartment?.spaces.find(s => s.id === r.entity); return <div key={r.entity}>
        <label className="check-row"><input type="checkbox" aria-label={`Include ${nameOf(r.entity)}`} checked={on} onChange={e => toggle(r.entity, !e.target.checked)} />{i + 1}</label>
        <input aria-label={`Name of room ${i + 1}`} maxLength={40} value={names[r.entity] ?? r.name} disabled={!on} onChange={e => { setNames(n => ({ ...n, [r.entity]: e.target.value })); setError('') }} />
        <select aria-label={`Type of room ${i + 1}`} value={types[r.entity] ?? space?.type ?? 'other'} disabled={!on} onChange={e => { setTypes(t => ({ ...t, [r.entity]: e.target.value as SpaceType })); setError('') }}>{Object.entries(SPACE_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      </div> })}</div>}

      {(plan || shown.length > 0) && <>
        <div className="modal-fields">
          <label className="modal-text-field"><span>{apartment ? 'Project name' : 'Room name'}</span><input maxLength={80} placeholder={roomName} value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="modal-text-field"><span>{apartment ? 'Project type' : 'Room type'}</span><select value={type} onChange={e => setType(e.target.value as RoomType)}>{Object.entries(roomTypes).map(([id, value]) => <option key={id} value={id}>{value.name}</option>)}</select></label>
          <label className="number-field"><span>Ceiling height</span><div><input type="number" inputMode="decimal" min={200} max={800} step=".1" placeholder="per room" value={options.ceiling ?? (shown.length === 1 ? shown[0].ceiling ?? 280 : '')} onChange={e => update({ ceiling: e.target.value === '' ? undefined : +e.target.value })} /><small>cm</small></div></label>
          <label className="number-field"><span>Wall thickness</span><div><input type="number" inputMode="decimal" min={2} max={60} step=".1" value={options.thickness ?? (source?.kind === 'poly' ? source.thickness : undefined) ?? apartment?.thickness ?? 9} onChange={e => update({ thickness: +e.target.value })} /><small>cm</small></div></label>
        </div>
        <div className="check-grid rf-convert-checks">{([['furniture','Furniture'], ['doors','Doors'], ['windows','Windows'], ['columns','Columns'], ['other','Walls and floor cutouts']] as const).map(([key, label]) =>
          <label className="check-row" key={key}><input type="checkbox" checked={options[key] !== false} onChange={e => update({ [key]: e.target.checked })} />{label}</label>)}</div>
        {!!furnitureCandidates(doc).length && <details className="rf-object-map"><summary>Object mapping and heights</summary>{furnitureCandidates(doc).map(item => {
          if (rooms.some(r => r.entity === item.id) || found.consumed.includes(item.id)) return null
          const kind = options.mapping?.[item.id] ?? mappingFor(item)
          const initial = defaultHeight(item, kind, options.ceiling ?? shown[0]?.ceiling ?? 280)
          return <div key={item.id}><b>{item.name}</b>
            <select aria-label={`Map ${item.name}`} value={kind} onChange={e => update({ mapping: { ...options.mapping, [item.id]: e.target.value as Mapping } })}>
              {!mappings.some(([k]) => k === kind) && <option value={kind}>{kind}</option>}
              {mappings.map(([k, label]) => <option value={k} key={k}>{label}</option>)}
            </select>
            <label><input aria-label={`${item.name} height`} type="number" inputMode="decimal" min={1} max={800} value={options.heights?.[item.id] ?? initial} onChange={e => update({ heights: { ...options.heights, [item.id]: +e.target.value } })} /> cm {options.heights?.[item.id] === undefined && !('h' in item && item.h) ? 'estimated' : ''}</label>
          </div>
        })}</details>}
      </>}
      {!rooms.length && <p>Mark a closed rectangle or polyline as a Room boundary.</p>}
      {plan && <>
        <p>{plan.confirmed} confirmed measurements · {plan.estimated} estimated measurements</p>
        {single && single.estimated > 0 && <details><summary>Review boundary measurements</summary><ol>{single.boundary.vertices.map((a, i) => { const b = single.boundary.vertices[(i+1)%single.boundary.vertices.length]; const m = single.room.kind === 'poly' ? single.room.me[i] : i % 2 ? single.room.md : single.room.mw; return <li key={a.id}>{Math.round(Math.hypot(b.x-a.x,b.y-a.y)*10)/10} cm · {m ? 'Confirmed' : 'Estimated'}</li> })}</ol></details>}
        {review && <div className="modal-error"><ul>
          {skipped.map((s, i) => <li key={'s' + i}>{s} stays in Draft.</li>)}
          {warnings.map((s, i) => <li key={'w' + i}>{s}</li>)}
        </ul><label className="check-row"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> I reviewed these items</label></div>}
      </>}
      {error && <p className="modal-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>Back to Draft</button><button className="primary-button" disabled={!plan || review && !ack}>{apartment ? 'Generate apartment' : 'Generate new room'}</button></div>
    </form>
  </Modal>
}
