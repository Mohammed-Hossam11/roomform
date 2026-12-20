import { useMemo, useState } from 'react'
import { Modal } from '../ui'
import { roomTypes, type Project, type RoomType } from '../model'
import { bboxOf, outlineOf, type Doc } from './model'
import { defaultHeight, furnitureCandidates, mappingFor, planRoom, roomCandidates, type ConversionOptions, type Mapping, type RoomPlan } from './convert'

export type GeneratedContent = Pick<RoomPlan, 'doors' | 'windows' | 'furniture' | 'annotations'>
export type GenerateRoom = (name: string, type: RoomType, room: Project['room'], content: GeneratedContent) => string | null
const mappings: [Mapping, string][] = [
  ['bed','Bed'], ['desk','Desk'], ['wardrobe','Wardrobe'], ['sofa','Sofa'], ['rattan-table','Table'], ['chair','Chair'],
  ['bedside','Side table'], ['column','Column'], ['countertop','Countertop'], ['wall','Internal wall'],
  ['custom','Custom 3D block'], ['opening','Opening (place in Draft)'], ['ignore','Ignore'],
]
export default function GenerateRoomDialog({ doc, selectedId, onClose, onGenerate, onAdjust }: {
  doc: Doc; selectedId?: string; onClose: () => void; onGenerate: GenerateRoom; onAdjust: (doc: Doc) => void
}) {
  const rooms = roomCandidates(doc)
  const [roomId, setRoomId] = useState(() => rooms.find(r => r.id === selectedId)?.id ?? (rooms.length === 1 ? rooms[0].id : ''))
  const room = rooms.find(r => r.id === roomId)
  const roomName = !room?.name || room.name === 'Room' ? doc.name : room.name
  const [name, setName] = useState('')
  const [type, setType] = useState<RoomType>('custom')
  const [options, setOptions] = useState<ConversionOptions>({})
  const [error, setError] = useState('')
  const [ack, setAck] = useState(false)
  const result = useMemo(() => roomId ? planRoom(doc, roomId, options) : null, [doc, roomId, options])
  const plan = result?.ok ? result.plan : null
  const closure = result && !result.ok ? result.closure : undefined
  const proposal = closure?.proposal
  const points = room && outlineOf(room)
  const bounds = points && bboxOf(points)
  const pad = bounds ? Math.max(bounds.w, bounds.d) * .09 : 0
  const update = (patch: ConversionOptions) => { setOptions(o => ({ ...o, ...patch })); setAck(false); setError('') }
  return <Modal title={closure ? 'Measurement conflict' : 'Generate 3D'} onClose={onClose} className="rf-convert">
    <form className="modal-body" onSubmit={e => {
      e.preventDefault()
      if (!plan || (plan.skipped.length || plan.warnings.length) && !ack) return
      const message = onGenerate(name.trim() || roomName, type, { width: plan.width, depth: plan.depth, ceiling: plan.ceiling, boundary: plan.boundary }, plan)
      if (message) setError(message)
    }}>
      {rooms.length > 1 && <label className="modal-text-field"><span>Room boundary</span><select value={roomId} onChange={e => { setRoomId(e.target.value); setName(''); setAck(false) }}>
        <option value="">Choose a boundary</option>{rooms.map((r, i) => <option key={r.id} value={r.id}>{r.name} · {i + 1}</option>)}
      </select></label>}
      {points && bounds && bounds.w > 0 && bounds.d > 0 && <svg className="rf-convert-preview" viewBox={`${bounds.x-pad} ${bounds.y-pad} ${bounds.w+2*pad} ${bounds.d+2*pad}`} role="img" aria-label="Room boundary preview">
        <polygon points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="#173d4b" stroke="#64e7fa" vectorEffect="non-scaling-stroke" />
        {closure?.conflicts.map(i => { const a = points[i], b = points[(i+1)%points.length]; return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ff6565" strokeWidth={4} vectorEffect="non-scaling-stroke" /> })}
      </svg>}
      {result && !result.ok && <p className="modal-error" role="alert">{result.reason}</p>}
      {proposal && <div>
        <p>Proposed estimated lengths for {proposal.edges.map(e => `wall ${e.index + 1} · ${e.cm.toFixed(1)} cm`).join(', ')}. Confirmed laser readings are preserved.</p>
        <button type="button" className="ghost-button" onClick={() => { onAdjust(proposal.doc); setAck(false) }}>Apply proposed correction</button>
      </div>}
      {!rooms.length && <p>Mark a closed rectangle or polyline as a Room boundary.</p>}
      {room && !closure && <>
        <div className="modal-fields">
          <label className="modal-text-field"><span>Room name</span><input maxLength={80} placeholder={roomName} value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="modal-text-field"><span>Room type</span><select value={type} onChange={e => setType(e.target.value as RoomType)}>{Object.entries(roomTypes).map(([id, value]) => <option key={id} value={id}>{value.name}</option>)}</select></label>
          <label className="number-field"><span>Ceiling height</span><div><input type="number" inputMode="decimal" min={200} max={800} step=".1" value={options.ceiling ?? room.h ?? 280} onChange={e => update({ ceiling: +e.target.value })} /><small>cm</small></div></label>
          <label className="number-field"><span>Wall thickness</span><div><input type="number" inputMode="decimal" min={2} max={60} step=".1" value={options.thickness ?? (room.kind === 'poly' ? room.thickness : undefined) ?? 9} onChange={e => update({ thickness: +e.target.value })} /><small>cm</small></div></label>
        </div>
        <div className="check-grid rf-convert-checks">{([['furniture','Furniture'], ['doors','Doors'], ['windows','Windows'], ['columns','Columns'], ['other','Walls and floor cutouts']] as const).map(([key, label]) =>
          <label className="check-row" key={key}><input type="checkbox" checked={options[key] !== false} onChange={e => update({ [key]: e.target.checked })} />{label}</label>)}</div>
        {!!furnitureCandidates(doc).length && <details className="rf-object-map"><summary>Object mapping and heights</summary>{furnitureCandidates(doc).map(item => {
          if(item.id===roomId)return null
          const kind = options.mapping?.[item.id] ?? mappingFor(item)
          const initial = defaultHeight(item, kind, options.ceiling ?? room.h ?? 280)
          return <div key={item.id}><b>{item.name}</b>
            <select aria-label={`Map ${item.name}`} value={kind} onChange={e => update({ mapping: { ...options.mapping, [item.id]: e.target.value as Mapping } })}>
              {!mappings.some(([k]) => k === kind) && <option value={kind}>{kind}</option>}
              {mappings.map(([k, label]) => <option value={k} key={k}>{label}</option>)}
            </select>
            <label><input aria-label={`${item.name} height`} type="number" inputMode="decimal" min={1} max={800} value={options.heights?.[item.id] ?? initial} onChange={e => update({ heights: { ...options.heights, [item.id]: +e.target.value } })} /> cm {options.heights?.[item.id] === undefined && !('h' in item && item.h) ? 'estimated' : ''}</label>
          </div>
        })}</details>}
      </>}
      {plan && <>
        <p className="rf-convert-stats">{plan.boundary.wallIds.length} walls · {(plan.area / 10000).toFixed(2)} m² floor · {(plan.perimeter / 100).toFixed(2)} m perimeter<br />{plan.doors.length} doors · {plan.windows.length} windows · {plan.furniture.length} objects</p>
        <p>{plan.confirmed} confirmed measurements · {plan.estimated} estimated measurements</p>
        {plan.estimated > 0 && <details><summary>Review boundary measurements</summary><ol>{plan.boundary.vertices.map((a, i) => { const b = plan.boundary.vertices[(i+1)%plan.boundary.vertices.length]; const m = plan.room.kind === 'poly' ? plan.room.me[i] : i % 2 ? plan.room.md : plan.room.mw; return <li key={a.id}>{Math.round(Math.hypot(b.x-a.x,b.y-a.y)*10)/10} cm · {m ? 'Confirmed' : 'Estimated'}</li> })}</ol></details>}
        {(plan.skipped.length > 0 || plan.warnings.length > 0) && <div className="modal-error"><ul>
          {plan.skipped.map((s, i) => <li key={i}>{s} stays in Draft.</li>)}
          {plan.warnings.map((s, i) => <li key={i}>{s}</li>)}
        </ul><label className="check-row"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> I reviewed these items</label></div>}
      </>}
      {error && <p className="modal-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>Back to Draft</button><button className="primary-button" disabled={!plan || (!!(plan.skipped.length || plan.warnings.length) && !ack)}>Generate new room</button></div>
    </form>
  </Modal>
}
