/** Inspector sections for wall finishes, the ceiling, fans, lights and modular cabinet parts. */
import { ChevronRight, Eye, Fan as FanIcon, Group, Lightbulb, Power, Trash2, Ungroup } from 'lucide-react'
import { activeLayout, catalog, type Furniture, type Layout, type Project, type WallName } from './model'
import { FAN_KINDS, fixtureDefaults, isFanKind, isLightKind, kelvinToHex, PART_ORDER, defaultCeiling, type CeilingMaterial, type FixtureInfo, type PartRole, type WallFinish, type WallFinishKind } from './fixtures'
import { NumberField, Segmented } from './ui'

type Upd = (fn: (d: Project) => void) => void
const WALLS: WallName[] = ['top', 'right', 'bottom', 'left']

const FINISHES: { kind: WallFinishKind; label: string; hint: string }[] = [
  { kind: 'paint', label: 'Solid', hint: 'Plain painted wall' },
  { kind: 'stripes', label: 'Stripes', hint: 'Vertical stripes' },
  { kind: 'wallpaper', label: 'Wallpaper', hint: 'Patterned paper' },
  { kind: 'wood', label: 'Wood', hint: 'Honey-wood boards' },
  { kind: 'panels', label: 'Panels', hint: 'Wall panelling' },
]
const WALL_PRESETS: { name: string; color: string; finish?: WallFinish }[] = [
  { name: 'Dark slate navy', color: '#3d5873' },
  { name: 'Navy & cream stripes', color: '#41607f', finish: { kind: 'stripes', color2: '#efe9dc', stripe: 20, sheen: 'matt' } },
  { name: 'Honey wood', color: '#b87a3a', finish: { kind: 'wood', sheen: 'satin' } },
  { name: 'White', color: '#f4f2ec' },
]

/** Per-wall solid colour / finish. `target` 'all' writes to every wall. */
export function FinishPanel({ layout, target, update }: { layout: Layout; target: 'all' | WallName; update: Upd }) {
  const key: WallName = target === 'all' ? 'top' : target
  const fin = layout.appearance.finish?.[key]
  const kind = fin?.kind ?? 'paint'
  const color = layout.appearance.walls[target]
  const write = (color: string | null, finish: WallFinish | null | undefined) => update(d => {
    const a = activeLayout(d).appearance
    const targets = target === 'all' ? WALLS : [target]
    for (const w of targets) {
      if (color) a.walls[w] = color
      if (finish !== undefined) { a.finish = { ...(a.finish ?? {}) }; if (finish && finish.kind !== 'paint') a.finish[w] = { ...finish }; else delete a.finish[w] }
    }
    if (target === 'all' && color) a.walls.all = color
  })
  const setKind = (k: WallFinishKind) => write(null, k === 'paint' ? null : { sheen: 'matt', ...(fin ?? {}), kind: k, color2: fin?.color2 ?? (k === 'wood' ? '#8a5a2b' : '#efe9dc'), stripe: fin?.stripe ?? 20 })
  const patch = (p: Partial<WallFinish>) => write(null, { ...(fin ?? { kind: 'stripes' }), ...p } as WallFinish)
  return <div className="field-group finish-panel">
    <h3>Finish <small>{target === 'all' ? 'all walls' : `${target} wall`}</small></h3>
    <div className="finish-cards" role="radiogroup" aria-label="Wall finish">
      {FINISHES.map(f => <button key={f.kind} role="radio" aria-checked={kind === f.kind} className={kind === f.kind ? 'active' : ''} title={f.hint} onClick={() => setKind(f.kind)}>
        <span className={`finish-swatch fs-${f.kind}`} style={{ ['--c1' as string]: color, ['--c2' as string]: fin?.color2 ?? '#efe9dc' }} />{f.label}</button>)}
    </div>
    {kind !== 'paint' && <>
      <label className="color-field"><span>{kind === 'stripes' ? 'Stripe colour' : kind === 'wood' ? 'Wood grain colour' : 'Pattern colour'}</span><input type="color" aria-label="Second finish colour" value={fin?.color2 ?? '#efe9dc'} onChange={e => patch({ color2: e.target.value })} /></label>
      {kind === 'stripes' && <NumberField label="Stripe width" value={fin?.stripe ?? 20} min={4} max={80} onChange={v => patch({ stripe: v })} />}
      <span className="mini-label">Sheen</span>
      <Segmented value={fin?.sheen ?? 'matt'} options={[{ value: 'matt', label: 'Matt' }, { value: 'satin', label: 'Satin' }, { value: 'gloss', label: 'Gloss' }]} onChange={v => patch({ sheen: v })} />
    </>}
    <span className="mini-label">Looks from the photos</span>
    <div className="wall-presets">{WALL_PRESETS.map(p => <button key={p.name} title={p.name} onClick={() => write(p.color, p.finish ?? null)}><span style={{ background: p.finish?.kind === 'stripes' ? `repeating-linear-gradient(90deg,${p.color} 0 8px,${p.finish.color2} 8px 14px)` : p.color }} />{p.name}</button>)}</div>
  </div>
}

const CEILING_MATERIALS: { v: CeilingMaterial; label: string }[] = [{ v: 'matt', label: 'Matt' }, { v: 'satin', label: 'Satin' }, { v: 'textured', label: 'Textured' }, { v: 'wood', label: 'Wood' }, { v: 'panels', label: 'Panels' }]
const CEILING_COLORS: [string, string][] = [['White', '#f5f3ef'], ['Warm grey', '#cfc9c0'], ['Grey-taupe', '#a9a29a'], ['Charcoal', '#4a4d52']]
export function CeilingPanel({ layout, update, height, onHeight }: { layout: Layout; update: Upd; height: number; onHeight: (cm: number) => void }) {
  const c = layout.appearance.ceiling ?? defaultCeiling()
  const set = (p: Partial<typeof c>) => update(d => { const a = activeLayout(d).appearance; a.ceiling = { ...(a.ceiling ?? defaultCeiling()), ...p } })
  return <div className="field-group ceiling-panel">
    <h3>Ceiling <small>this design</small></h3>
    <div className="wall-presets">{CEILING_COLORS.map(([n, col]) => <button key={n} className={c.color.toLowerCase() === col ? 'active' : ''} onClick={() => set({ color: col })}><span style={{ background: col }} />{n}</button>)}</div>
    <label className="color-field"><span>Ceiling colour</span><input type="color" aria-label="Ceiling colour" value={c.color} onChange={e => set({ color: e.target.value })} /></label>
    <span className="mini-label">Material</span>
    <div className="finish-cards" role="radiogroup" aria-label="Ceiling material">{CEILING_MATERIALS.map(o => <button key={o.v} role="radio" aria-checked={c.material === o.v} className={c.material === o.v ? 'active' : ''} onClick={() => set({ material: o.v })}><span className={`finish-swatch cs-${o.v}`} style={{ ['--c1' as string]: c.color }} />{o.label}</button>)}</div>
    <span className="mini-label">Crown molding</span>
    <Segmented value={c.crown ? 'on' : 'off'} options={[{ value: 'on', label: 'Visible' }, { value: 'off', label: 'Hidden' }]} onChange={v => set({ crown: v === 'on' })} />
    {c.crown && <><label className="color-field"><span>Molding colour</span><input type="color" aria-label="Crown molding colour" value={c.crownColor} onChange={e => set({ crownColor: e.target.value })} /></label>
      <NumberField label="Molding size" value={c.crownSize} min={3} max={25} onChange={v => set({ crownSize: v })} /></>}
    <NumberField label="Ceiling height" value={height} min={200} max={500} onChange={onHeight} />
    <small className="field-note">Ceiling height applies to the whole room (every design).</small>
  </div>
}

const swatch = (c: string) => <span style={{ background: c }} />
/** Fan and light controls. `patch` merges into `fx`; `change` replaces other fields. */
export function FixturePanel({ item, update }: { item: Furniture; update: Upd }) {
  const fan = isFanKind(item.kind), fx: FixtureInfo = { ...fixtureDefaults(item.kind), ...item.fx }
  const edit = (fn: (f: Furniture) => void) => update(d => { const f = activeLayout(d).furniture.find(f => f.id === item.id); if (f) fn(f) })
  const patch = (p: Partial<FixtureInfo>) => edit(f => { f.fx = { ...fixtureDefaults(f.kind), ...f.fx, ...p } })
  const diameter = (v: number) => edit(f => { f.width = v; f.depth = v })
  const swapKind = (kind: Furniture['kind']) => edit(f => {
    const c = catalog.find(x => x.kind === kind); if (!c) return
    const keep = { on: fx.on, spin: fx.spin, speed: fx.speed, temp: fx.temp, intensity: fx.intensity }
    f.kind = kind; f.name = c.name; f.width = c.width; f.depth = c.depth; f.height = c.height; f.color = c.color
    f.fx = { ...fixtureDefaults(kind), ...keep }
  })
  const k = fx.temp ?? 3000
  return <div className="field-group fixture-panel">
    <h3>{fan ? <><FanIcon size={14} /> Ceiling fan</> : <><Lightbulb size={14} /> Light</>}</h3>
    {fan && <>
      <span className="mini-label">Fan model</span>
      <div className="fan-cards" role="radiogroup" aria-label="Fan model">{FAN_KINDS.map(fk => { const c = catalog.find(x => x.kind === fk)!; return <button key={fk} role="radio" aria-checked={item.kind === fk} className={item.kind === fk ? 'active' : ''} onClick={() => swapKind(fk)}><FanIcon size={16} /><span>{c.name}</span></button> })}</div>
      <div className="field-grid"><NumberField label="Diameter" value={Math.round(item.width)} min={60} max={200} onChange={diameter} /><NumberField label="Drop from ceiling" value={item.height} min={10} max={120} onChange={v => edit(f => { f.height = v })} /></div>
      <NumberField label="Blades" value={fx.blades ?? 4} min={2} max={8} suffix="" onChange={v => patch({ blades: Math.round(v) })} />
      <span className="mini-label">Rotation</span>
      <div className="segmented"><button className={fx.spin ? 'active' : ''} onClick={() => patch({ spin: !fx.spin })}><Power size={12} /> {fx.spin ? 'Spinning' : 'Stopped'}</button></div>
      <label className="range-field"><span>Speed <b>{fx.speed ?? 40}%</b></span><input type="range" min={5} max={100} value={fx.speed ?? 40} onChange={e => patch({ speed: Number(e.target.value) })} /></label>
      <label className="color-field"><span>Blade colour</span><input type="color" value={fx.bladeColor ?? '#2f2420'} onChange={e => patch({ bladeColor: e.target.value })} /></label>
      <span className="mini-label">Blade material</span>
      <Segmented value={fx.bladeMaterial ?? 'wood'} options={[{ value: 'wood', label: 'Wood' }, { value: 'metal', label: 'Metal' }, { value: 'plastic', label: 'Plastic' }]} onChange={v => patch({ bladeMaterial: v })} />
      <label className="color-field"><span>Motor / housing colour</span><input type="color" value={fx.finish ?? '#b08d3f'} onChange={e => patch({ finish: e.target.value })} /></label>
      <span className="mini-label">Light kit</span>
      <div className="segmented"><button className={fx.lights ? 'active' : ''} onClick={() => patch({ lights: !fx.lights })}><Lightbulb size={12} /> {fx.lights ? 'Light on kit: yes' : 'No light kit'}</button></div>
    </>}
    {(isLightKind(item.kind) || (fan && fx.lights)) && <>
      <span className="mini-label">Lighting</span>
      <div className="segmented"><button className={fx.on !== false ? 'active' : ''} aria-pressed={fx.on !== false} onClick={() => patch({ on: fx.on === false })}><Power size={12} /> {fx.on !== false ? 'On' : 'Off'}</button></div>
      <label className="range-field"><span>Brightness <b>{fx.intensity ?? 70}%</b></span><input type="range" min={0} max={100} value={fx.intensity ?? 70} onChange={e => patch({ intensity: Number(e.target.value) })} /></label>
      <span className="mini-label">Colour temperature</span>
      <div className="segmented"><button className={k <= 3300 ? 'active' : ''} onClick={() => patch({ temp: 2700 })}>Warm</button><button className={k > 3300 && k < 5000 ? 'active' : ''} onClick={() => patch({ temp: 4000 })}>Neutral</button><button className={k >= 5000 ? 'active' : ''} onClick={() => patch({ temp: 6000 })}>Cool</button></div>
      <label className="range-field"><span>Temperature <b>{k} K</b> <i className="kdot" style={{ background: kelvinToHex(k) }} /></span><input type="range" min={2700} max={6500} step={100} value={k} onChange={e => patch({ temp: Number(e.target.value) })} /></label>
    </>}
    {!fan && <>
      {item.kind !== 'light-strip' && item.kind !== 'light-downlight' && item.kind !== 'light-pendant' && <>
        <label className="range-field"><span>Beam angle <b>{fx.beam ?? 40}°</b></span><input type="range" min={10} max={120} value={fx.beam ?? 40} onChange={e => patch({ beam: Number(e.target.value) })} /></label>
        <label className="range-field"><span>Tilt <b>{fx.tilt ?? 0}°</b></span><input type="range" min={0} max={70} value={fx.tilt ?? 0} onChange={e => patch({ tilt: Number(e.target.value) })} /></label>
        <label className="range-field"><span>Aim direction <b>{fx.pan ?? 0}°</b></span><input type="range" min={0} max={359} value={fx.pan ?? 0} onChange={e => patch({ pan: Number(e.target.value) })} /></label></>}
      {item.kind === 'light-track' && <NumberField label="Spot heads" value={fx.heads ?? 3} min={1} max={6} suffix="" onChange={v => patch({ heads: Math.round(v) })} />}
      <label className="color-field"><span>Fixture colour</span><input type="color" value={fx.finish ?? '#d8d4cc'} onChange={e => patch({ finish: e.target.value })} /></label>
    </>}
    <small className="field-note">Position and rotation are in the Position section above; drag the fixture in 2D or 3D to move it.</small>
  </div>
}

const ROLE_LABEL: Record<PartRole, string> = { carcass: 'Cabinet body', door: 'Door', shelf: 'Shelf', rod: 'Hanging rod', clothes: 'Clothes', panel: 'Back panel', drawer: 'Drawer', trim: 'Trim', clutter: 'Storage items', steamer: 'Steamer', 'glass-top': 'Glass top' }
/** Hierarchy of a multi-part furniture group (e.g. the blue wardrobe): select, recolour, hide-free delete. */
export function PartsPanel({ members, selectedId, grouped, onSelect, onToggleGroup, onDeletePart, onColor }: {
  members: Furniture[]; selectedId: string; grouped: boolean; onSelect: (id: string) => void; onToggleGroup: () => void; onDeletePart: (id: string) => void
  onColor: (ids: string[], patch: Partial<Pick<Furniture, 'color' | 'accent'>>) => void
}) {
  const parts = members.filter(f => f.part)
  const sel = members.find(f => f.id === selectedId)
  const bySection = new Map<string, Furniture[]>()
  for (const f of parts) { const s = f.part?.section ?? 'Parts'; bySection.set(s, [...(bySection.get(s) ?? []), f]) }
  const sections = [...bySection.entries()]
  const roleGroup = (role: PartRole) => parts.filter(f => f.part?.role === role)
  return <div className="field-group parts-panel">
    <h3>Wardrobe parts <small>{parts.length} parts · {grouped ? 'grouped' : 'editing parts'}</small></h3>
    <button className={`parts-toggle ${grouped ? '' : 'active'}`} onClick={onToggleGroup} aria-pressed={!grouped}>{grouped ? <><Ungroup size={16} /> Edit Parts / Ungroup</> : <><Group size={16} /> Done — Regroup</>}</button>
    <small className="field-note">{grouped ? 'Grouped: the whole wardrobe moves together. Ungroup to move, resize, recolour or delete single cabinets, doors and shelves.' : 'Each part now moves, resizes and recolours on its own. Regrouping keeps every part exactly as you left it.'}</small>
    <div className="parts-tree" role="tree" aria-label="Wardrobe components">
      {sections.map(([name, list]) => <details key={name} open={list.some(f => f.id === selectedId)}>
        <summary><ChevronRight size={13} />{name}<small>{list.length}</small></summary>
        {[...list].sort((a, b) => PART_ORDER[a.part!.role] - PART_ORDER[b.part!.role]).map(f => <button key={f.id} role="treeitem" aria-selected={f.id === selectedId} className={f.id === selectedId ? 'active' : ''} onClick={() => onSelect(f.id)}><Eye size={12} />{ROLE_LABEL[f.part!.role]}{f.name.includes('Door ') ? ` ${f.name.split('Door ')[1]}` : ''}<i style={{ background: f.color }} /></button>)}
      </details>)}
    </div>
    {sel?.part && <div className="part-edit">
      <strong>{sel.name}</strong>
      <label className="color-field"><span>Colour</span><input type="color" value={sel.color} onChange={e => onColor([sel.id], { color: e.target.value })} /></label>
      {sel.part.role === 'door' && <label className="color-field"><span>Frame colour</span><input type="color" value={sel.accent ?? '#a8662b'} onChange={e => onColor([sel.id], { accent: e.target.value })} /></label>}
      <div className="part-bulk"><span className="mini-label">All {ROLE_LABEL[sel.part.role].toLowerCase()}s</span>{swatch(sel.color)}<button onClick={() => onColor(roleGroup(sel.part!.role).map(f => f.id), { color: sel.color, ...(sel.part!.role === 'door' ? { accent: sel.accent } : {}) })}>Apply this colour to all</button></div>
      <button className="danger" onClick={() => onDeletePart(sel.id)}><Trash2 size={14} /> Delete this part only</button>
    </div>}
  </div>
}
