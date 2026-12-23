/** Inspector for a whole apartment: the room list, the selected room, and apartment-wide settings. */
import { activeLayout, floorPresets, ROOM_LIMITS, wallPresets, type FloorMaterial, type Project } from '../model'
import { SURFACES, type Surface } from '../surfaces'
import { NumberField, Segmented } from '../ui'
import { spaceArea, spaceLook, thicknessOf } from './rooms'
import { isStructural } from './structure'
import { SPACE_TYPES, type Space, type SpaceType } from './types'

type Update = (fn: (p: Project) => void) => void
const SURFACE_NAMES: Record<Surface, string> = { brick: 'Red brick', block: 'Concrete block', cement: 'Cement plaster', paint: 'Painted', finished: 'Finished' }

/** Changes one room's ceiling. Columns and internal walls that reached the old ceiling follow it. */
export function setSpaceCeiling(p: Project, id: string, ceiling: number) {
  const space = p.room.spaces?.find(s => s.id === id)
  if (!space) return
  const before = space.ceiling
  for (const layout of p.layouts) for (const f of layout.furniture)
    if (isStructural(f, before) && Math.abs(f.height - before) < .5 && inRoom(space, f)) f.height = ceiling
  p.room.spaces = p.room.spaces!.map(s => s.id === id ? { ...s, ceiling } : s)
  p.room.ceiling = Math.max(...p.room.spaces.map(s => s.ceiling))
}
const inRoom = (s: Space, at: { x: number; y: number }) => s.pts.reduce((inside, a, i) => {
  const b = s.pts[(i + 1) % s.pts.length]
  return (a.y > at.y) !== (b.y > at.y) && at.x < a.x + (b.x - a.x) * (at.y - a.y) / (b.y - a.y) ? !inside : inside
}, false)

export default function ApartmentPanel({ project, activeSpaceId, onSelectSpace, update, onStructural }:
  { project: Project; activeSpaceId: string; onSelectSpace: (id: string) => void; update: Update; onStructural: Update }) {
  const spaces = project.room.spaces!, space = spaces.find(s => s.id === activeSpaceId) ?? spaces[0]
  const appearance = activeLayout(project).appearance, look = spaceLook(appearance, space.id)
  const setRoom = (patch: Partial<Space>) => update(d => { d.room.spaces = d.room.spaces!.map(s => s.id === space.id ? { ...s, ...patch } : s) })
  const setLook = (patch: NonNullable<typeof appearance.spaces>[string]) => update(d => {
    const a = activeLayout(d).appearance
    a.spaces = { ...a.spaces, [space.id]: { ...a.spaces?.[space.id], ...patch } }
  })
  const surfaceSelect = (value: Surface, onChange: (s: Surface) => void, label: string) =>
    <label className="modal-text-field"><span>{label}</span><select value={value} onChange={e => onChange(e.target.value as Surface)}>{SURFACES.map(s => <option key={s} value={s}>{SURFACE_NAMES[s]}</option>)}</select></label>
  const setFloor = (material: FloorMaterial) => setLook({ floor: { material, baseColor: floorPresets[material].color, direction: look.floor.direction } })
  return <div className="apartment-panel">
    <div className="field-group"><h3>Rooms <small>{spaces.length}</small></h3>
      <div className="space-list">{spaces.map(s => <button key={s.id} type="button" className={s.id === space.id ? 'active' : ''} aria-pressed={s.id === space.id} onClick={() => onSelectSpace(s.id)}>
        <span style={{ background: spaceLook(appearance, s.id).walls }} /><strong>{s.name}</strong><small>{SPACE_TYPES[s.type]} · {(spaceArea(s) / 10000).toFixed(1)} m²</small>
      </button>)}</div>
    </div>
    <div className="field-group"><h3>{space.name} <small>this room</small></h3>
      <label className="text-field"><span>Room name</span><input value={space.name} onChange={e => setRoom({ name: e.target.value })} /></label>
      <label className="modal-text-field"><span>Type</span><select value={space.type} onChange={e => setRoom({ type: e.target.value as SpaceType })}>{Object.entries(SPACE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <div className="field-grid"><NumberField key={space.id} label="Ceiling" value={space.ceiling} min={ROOM_LIMITS.ceilingMin} max={ROOM_LIMITS.ceilingMax} onChange={v => { if (v !== space.ceiling) onStructural(p => setSpaceCeiling(p, space.id, v)) }} /></div>
      <div className="wall-presets">{Object.entries(wallPresets).map(([name, color]) => <button key={name} type="button" title={name} className={look.walls.toLowerCase() === color ? 'active' : ''} onClick={() => setLook({ walls: color })}><span style={{ background: color }} />{name}</button>)}</div>
      <label className="color-field"><span>Wall colour</span><input type="color" value={look.walls} onChange={e => setLook({ walls: e.target.value })} /></label>
      <label className="modal-text-field"><span>Floor</span><select value={look.floor.material} onChange={e => setFloor(e.target.value as FloorMaterial)}>{Object.entries(floorPresets).map(([v, f]) => <option key={v} value={v}>{f.name}</option>)}</select></label>
      {floorPresets[look.floor.material].kind === 'wood' && <Segmented value={look.floor.direction} options={[{ value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' }]} onChange={direction => setLook({ floor: { ...look.floor, direction } })} />}
      {floorPresets[look.floor.material].kind === 'plain' && <label className="color-field"><span>Floor colour</span><input type="color" value={look.floor.baseColor} onChange={e => setLook({ floor: { ...look.floor, baseColor: e.target.value } })} /></label>}
      {surfaceSelect(look.surface, surface => setLook({ surface }), 'Construction surface')}
    </div>
    <div className="field-group"><h3>Whole apartment</h3>
      <div className="field-grid"><NumberField label="Wall thickness" value={thicknessOf(project)} min={2} max={60} step={.5} onChange={t => onStructural(p => { p.room.wallThickness = t })} /></div>
      {surfaceSelect(appearance.surface ?? 'finished', surface => update(d => {
        const a = activeLayout(d).appearance
        if (surface === 'finished') delete a.surface; else a.surface = surface
        for (const own of Object.values(a.spaces ?? {})) delete own.surface
      }), 'Surface for every room')}
      <button type="button" className="ghost-button apply-all" onClick={() => update(d => {
        const a = activeLayout(d).appearance
        a.walls = { all: look.walls, top: look.walls, right: look.walls, bottom: look.walls, left: look.walls }
        a.floor = { ...look.floor }
        if (look.surface === 'finished') delete a.surface; else a.surface = look.surface
        delete a.spaces
      })}>Apply {space.name}’s finishes to all rooms</button>
    </div>
  </div>
}
