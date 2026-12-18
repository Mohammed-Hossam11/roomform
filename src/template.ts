/**
 * "My Actual Bedroom — Original": a recreation of one real bedroom from
 * photographs and a measured floor plan.
 *
 * CONFIRMED (floor plan): 520 × 320 cm; entry door on the top wall, 368 cm from
 * the left corner, 90 cm wide, opening inwards; a glazed opening and the AC on
 * the left wall.
 * PROVISIONAL (estimated from the photos, all editable): ceiling height, the
 * opening's sill/height/arch, AC height and size, and every furniture size.
 */
import { clone } from './compat'
import { mountOnWall } from './geometry'
import { fixtureDefaults, type PartRole } from './fixtures'
import { defaultAppearance, defaultOutdoor, defaultWalls, newDoor, newFurniture, uid, type Furniture, type Layout, type Project, type WallName } from './model'

export const ACTUAL_BEDROOM_ID = 'actual-bedroom-original'
export const RENOVATION_ID = 'actual-bedroom-renovation'
export const RENOVATION_NAME = 'My Actual Bedroom — Renovation'
export const ACTUAL_BEDROOM_NAME = 'My Actual Bedroom — Original'
export const ACTUAL_DESIGN_NAME = 'Original Room — Photo Recreation'

const NAVY = '#244b6b', HONEY = '#a8662b', DARK = '#2a1d14', TRIM = '#2c5278'
const WALL = '#3d5873', STRIPE_NAVY = '#41607f', CREAM = '#efe9dc'

export function buildActualBedroom(): Project {
  const items: Furniture[] = []
  const project: Project = {
    version: 3, id: uid(), name: ACTUAL_BEDROOM_NAME, roomType: 'bedroom', updatedAt: Date.now(),
    room: { width: 520, depth: 320, ceiling: 280 },
    walls: defaultWalls(),
    doors: [newDoor({ wall: 'top', start: 368, width: 90, hinge: 'end', swing: 'in', color: '#e9dcb5' })],
    windows: [{ id: uid(), wall: 'left', start: 141, width: 117, sill: 0, height: 205, arch: 35, grille: true, glassDoor: true, frameColor: '#e9dfc4' }],
    ac: { wall: 'left', start: 167.5, width: 63, height: 28, mount: 215 },
    outdoor: defaultOutdoor(), layouts: [], activeLayoutId: '',
    templateId: ACTUAL_BEDROOM_ID,
    notes: 'Confirmed from your floor plan: 520 × 320 cm room, entry door 368 cm from the left corner (90 cm wide, opens inwards). Provisional (estimated from photos — please measure): ceiling height 280 cm, the arched opening (sill 0, 205 cm tall, 117 cm wide), AC height and size, and all furniture sizes. Shown as two single beds — check against the real room.',
  }
  const group = (): { gid: string; add: (f: Furniture) => Furniture } => { const gid = uid(); return { gid, add: f => { const g = { ...f, groupId: gid, grouped: true, order: items.length }; items.push(g); return g } } }
  type PO = { section: string; name: string; role: PartRole; x: number; y: number; w: number; d: number; h: number; lift?: number; color?: string; side?: 'l' | 'r'; accent?: string; rotation?: number }
  const part = (g: ReturnType<typeof group> | null, o: PO) => {
    const f: Furniture = { ...newFurniture('part', o.x, o.y), name: `${o.section} · ${o.name}`, width: o.w, depth: o.d, height: o.h, lift: o.lift ?? 0, rotation: o.rotation ?? 0,
      color: o.color ?? HONEY, accent: o.accent ?? HONEY, material: 'walnut', part: { role: o.role, section: o.section, handle: o.role === 'door' ? 'arc' : undefined, side: o.side } }
    return g ? g.add(f) : (items.push(f), f)
  }

  // ------------------------------------------------------------------ wardrobe (top wall)
  {
    const g = group(), Dw = 60, yb = 4.5, yc = yb + Dw / 2, yDoor = yb + Dw - 1.25, lowerH = 190, upLift = 192, upH = 68
    const cab = (section: string, x: number, w: number, doors: { n: number; handle: ('l' | 'r')[] }) => {
      part(g, { section, name: 'Cabinet', role: 'carcass', x, y: yb + (Dw - 2.5) / 2, w, d: Dw - 2.5, h: lowerH })
      for (let i = 0; i < doors.n; i++) { const dw = w / doors.n; part(g, { section, name: `Door ${i + 1}`, role: 'door', x: x - w / 2 + dw * (i + .5), y: yDoor, w: dw - .6, d: 2.5, h: lowerH - 1.5, lift: .5, color: NAVY, side: doors.handle[i] }) }
    }
    cab('Left Cabinet', 36.5, 64, { n: 2, handle: ['r', 'l'] })
    const hx = 148.5
    part(g, { section: 'Hanging Section', name: 'Back Panel', role: 'panel', x: hx, y: yb + 1, w: 160, d: 2, h: lowerH, color: DARK })
    part(g, { section: 'Hanging Section', name: 'Top Shelf', role: 'shelf', x: hx, y: yc, w: 160, d: Dw, h: 2, lift: lowerH })
    part(g, { section: 'Hanging Section', name: 'Hanging Rod', role: 'rod', x: hx, y: yb + 28, w: 158, d: 2, h: 2, lift: 166, color: '#9a9ca1' })
    part(g, { section: 'Hanging Section', name: 'Hanging Clothes', role: 'clothes', x: hx, y: yb + 28, w: 150, d: 40, h: 76, lift: 90 })
    part(g, { section: 'Hanging Section', name: 'Lower Shelf', role: 'shelf', x: hx, y: yc - 1, w: 160, d: Dw - 2, h: 2, lift: 28 })
    part(g, { section: 'Hanging Section', name: 'Floor Storage', role: 'clutter', x: hx + 6, y: yb + 30, w: 130, d: 40, h: 26 })
    cab('Right Cabinet 1', 261, 65, { n: 1, handle: ['r'] })
    cab('Right Cabinet 2', 326, 65, { n: 1, handle: ['l'] })
    const uw = 354 / 7
    for (let i = 0; i < 7; i++) {
      const x = 4.5 + uw * (i + .5), s = `Upper Compartment ${i + 1}`
      part(g, { section: s, name: 'Cabinet', role: 'carcass', x, y: yb + (Dw - 2.5) / 2, w: uw, d: Dw - 2.5, h: upH, lift: upLift })
      part(g, { section: s, name: 'Door', role: 'door', x, y: yDoor, w: uw - .6, d: 2.5, h: upH - 1.5, lift: upLift + .5, color: NAVY, side: i % 2 ? 'l' : 'r' })
    }
    part(g, { section: 'Top Trim', name: 'Trim', role: 'trim', x: 181.5, y: yb + 31, w: 354, d: 62, h: 3, lift: upLift + upH, color: TRIM })
  }

  // ---------------------------------------------- bottom wall: shelving towers, beds, desk
  const yWall = 315.5
  const tower = (name: string, x0: number, x1: number, doors: number) => {
    const g = group(), w = x1 - x0, cx = (x0 + x1) / 2, Dt = 55, yc = yWall - Dt / 2
    part(g, { section: name, name: 'Back Panel', role: 'panel', x: cx, y: yWall - 1, w, d: 2, h: 170, lift: 66, color: DARK })
    part(g, { section: name, name: 'Left End Panel', role: 'carcass', x: x0 + 1, y: yc, w: 2, d: Dt, h: 172, lift: 66 })
    part(g, { section: name, name: 'Right End Panel', role: 'carcass', x: x1 - 1, y: yc, w: 2, d: Dt, h: 172, lift: 66 })
    for (const [i, lift] of [80, 118].entries()) {
      part(g, { section: name, name: `Open Shelf ${i + 1}`, role: 'shelf', x: cx, y: yWall - 20, w: w - 4, d: 40, h: 2, lift })
      part(g, { section: name, name: `Shelf ${i + 1} Items`, role: 'clutter', x: cx, y: yWall - 16, w: Math.min(w - 20, 150), d: 24, h: 22, lift: lift + 2 })
    }
    part(g, { section: name, name: 'Upper Cabinet', role: 'carcass', x: cx, y: yWall - 24, w: w - 4, d: 46, h: 68, lift: 170 })
    const dw = (w - 4) / doors
    for (let i = 0; i < doors; i++) part(g, { section: name, name: `Upper Door ${i + 1}`, role: 'door', x: x0 + 2 + dw * (i + .5), y: yWall - 47.5, w: dw - .6, d: 2.5, h: 66.5, lift: 170.5, color: NAVY, side: i % 2 ? 'l' : 'r' })
    part(g, { section: name, name: 'Top Items', role: 'clutter', x: cx, y: yWall - 24, w: Math.min(w - 20, 150), d: 30, h: 14, lift: 238 })
  }
  // Along the bottom wall, left to right: DESK -> BED -> DESK -> BED (widths 152 + 100 + 152 + 100 = 504 of 511 cm).
  const DW = 152, BW = 100, X = { d1: 4.5, b1: 4.5 + DW, d2: 4.5 + DW + BW, b2: 4.5 + 2 * DW + BW }
  const mid = (x0: number, w: number) => x0 + w / 2
  tower('West Shelving Unit', X.b1, X.b1 + BW, 2)
  tower('East Shelving Unit', X.b2, X.b2 + BW, 2)
  const bridge = (S: string, x0: number) => {
    // cupboards over the desk join the shelving towers into one continuous unit, as in the photos
    const g = group(), cx = mid(x0, DW)
    part(g, { section: S, name: 'Cabinet', role: 'carcass', x: cx, y: yWall - 24, w: DW, d: 46, h: 68, lift: 170 })
    part(g, { section: S, name: 'Centre Door', role: 'door', x: cx, y: yWall - 47.5, w: 70, d: 2.5, h: 66.5, lift: 170.5, color: NAVY, side: 'r' })
    part(g, { section: S, name: 'Cubby Items Left', role: 'clutter', x: cx - 52, y: yWall - 24, w: 36, d: 30, h: 22, lift: 172 })
    part(g, { section: S, name: 'Cubby Items Right', role: 'clutter', x: cx + 52, y: yWall - 24, w: 36, d: 30, h: 22, lift: 172 })
    part(g, { section: S, name: 'Top Items', role: 'clutter', x: cx, y: yWall - 24, w: 120, d: 30, h: 14, lift: 238 })
  }
  bridge('Desk 1 Overhead Unit', X.d1); bridge('Desk 2 Overhead Unit', X.d2)
  const bed = (name: string, x0: number, bedding: NonNullable<Furniture['bedding']>) => {
    items.push({ ...newFurniture('bed', mid(x0, BW), yWall - 90), name, width: BW, depth: 180, height: 50, rotation: 180, color: '#a9743a', material: 'walnut', bedding })
  }
  bed('Bed 1 (left)', X.b1, { sheet: '#1e3150', blanket: '#b3252f', pillow: '#f1eee6' })
  bed('Bed 2 (right)', X.b2, { sheet: '#1e3a6e', blanket: '#2c4f8f', pillow: '#c8323a', throw: '#7ed3c9' })
  const deskUnit = (name: string, x0: number) => {
    const cx = mid(x0, DW)
    const desk = { ...newFurniture('desk', cx, yWall - 30), name, width: DW, depth: 60, height: 75, rotation: 180, color: '#8a5a2b', material: 'walnut' as const }
    items.push(desk)
    part(null, { section: name, name: 'Glass Top', role: 'glass-top', x: cx, y: yWall - 30, w: DW, d: 60, h: 1.2, lift: 75, color: '#27425c', rotation: 180 })
    return { desk, cx }
  }
  const d1 = deskUnit('Desk 1 (left)', X.d1), d2 = deskUnit('Desk 2', X.d2)
  items.push({ ...newFurniture('monitor', d1.cx - 20, yWall - 38), name: 'Monitor', width: 50, depth: 18, height: 40, rotation: 180, supportId: d1.desk.id })
  items.push({ ...newFurniture('gaming', d1.cx, 222), name: 'Desk Chair', width: 62, depth: 62, height: 110, rotation: 0, color: '#25272c', accent: '#3d4046' })
  items.push({ ...newFurniture('chair', d2.cx, 232), name: 'Desk 2 Chair', width: 46, depth: 46, height: 85, rotation: 0, color: '#25272c', material: 'black' })
  {
    const g = group()
    for (let i = 0; i < 4; i++) part(g, { section: 'Plastic Drawers', name: `Drawer ${i + 1}`, role: 'drawer', x: d2.cx + 45, y: yWall - 20, w: 52, d: 36, h: 17, lift: 77 + i * 18, color: '#e9e1c9' })
  }

  // ------------------------------------------------------------------ other belongings
  part(null, { section: 'Garment Steamer', name: 'Steamer', role: 'steamer', x: 47, y: 100, w: 45, d: 25, h: 150, rotation: 0 })
  items.push({ ...newFurniture('shoe', 503, 82), name: 'Shoe Racks', width: 80, depth: 25, height: 95, rotation: 90, color: '#e8e6e0' })

  // ------------------------------------------------------------------- walls & decorations
  const art = (kind: 'art-pitch' | 'art-jersey' | 'art-dartboard', wall: WallName, along: number, extra: Partial<Furniture>) => {
    const f = { ...newFurniture(kind, 0, 0), ...extra }
    const placed = mountOnWall(f, project, wall, along)
    items.push(placed ?? f)
  }
  art('art-pitch', 'right', 160, { name: 'Football Pitch Wall Graphic', width: 78, height: 190, elevation: 62, color: '#2f7d3c' })
  art('art-jersey', 'right', 60, { name: 'Jersey · MOHAMED 9', caption: 'MOHAMED|9', width: 70, height: 80, elevation: 125 })
  art('art-jersey', 'right', 260, { name: 'Jersey · FARES 10', caption: 'FARES|10', width: 70, height: 80, elevation: 125 })
  art('art-dartboard', 'bottom', 148, { name: 'Dartboard', width: 48, height: 48, elevation: 150 })

  // ---------------------------------------------------------------- ceiling fixtures
  const fx = (kind: Parameters<typeof newFurniture>[0], name: string, x: number, y: number, extra: Partial<Furniture> = {}) => {
    const f = newFurniture(kind, x, y); items.push({ ...f, name, ...extra, fx: { ...fixtureDefaults(kind), ...f.fx, ...extra.fx } })
  }
  fx('fan-classic', 'Classic Ceiling Fan', 260, 160)
  fx('light-track', 'Track Lighting', 125, 150, { rotation: 90 })
  fx('light-spot', 'Spotlight · East 1', 405, 95, { fx: { tilt: 25, pan: 270 } })
  fx('light-spot', 'Spotlight · East 2', 435, 205, { fx: { tilt: 25, pan: 270 } })
  fx('light-surface', 'Ceiling Spot', 330, 245)

  const appearance = defaultAppearance()
  appearance.walls = { all: WALL, top: WALL, right: WALL, bottom: STRIPE_NAVY, left: WALL }
  appearance.floor = { material: 'walnut', baseColor: '#6a432b', direction: 'horizontal' }
  appearance.finish = { bottom: { kind: 'stripes', color2: CREAM, stripe: 20, sheen: 'matt' } }
  appearance.ceiling = { color: '#a9a29a', material: 'matt', crown: true, crownColor: '#f4f2ec', crownSize: 12 }
  const layout: Layout = { id: uid(), name: ACTUAL_DESIGN_NAME, furniture: items, appearance }
  project.layouts = [layout]; project.activeLayoutId = layout.id
  return clone(project)
}

// ---------------------------------------------------------------------------
// Upgrade path for rooms saved BEFORE the Desk -> Bed -> Desk -> Bed correction.
// The old furniture (Bed / Desk / Bed with towers) is swapped for the corrected
// assembly; everything else in the design is left exactly as it is. A backup
// copy of every affected design is added first.
const OLD_NAMES = new Set(['West Single Bed', 'East Single Bed', 'Study Desk', 'Monitor', 'Desk Chair'])
const OLD_SECTIONS = new Set(['West Shelving Unit', 'East Shelving Unit', 'Plastic Drawers', 'Desk Overhead Unit', 'Study Desk'])
const NEW_SECTIONS = new Set(['West Shelving Unit', 'East Shelving Unit', 'Plastic Drawers', 'Desk 1 Overhead Unit', 'Desk 2 Overhead Unit', 'Desk 1 (left)', 'Desk 2'])
const isOldAssembly = (f: Furniture) => OLD_NAMES.has(f.name) || (!!f.part?.section && OLD_SECTIONS.has(f.part.section))
const isNewAssembly = (f: Furniture) => f.kind === 'bed' || f.kind === 'desk' || f.kind === 'monitor' || f.name === 'Desk Chair' || f.name === 'Desk 2 Chair' || (!!f.part?.section && NEW_SECTIONS.has(f.part.section))
/** Old arrangement present: both original beds and the single study desk. */
const isBackup = (l: Layout) => l.name.startsWith('Backup ')
const isOldLayout = (l: Layout) => !isBackup(l) && ['West Single Bed', 'East Single Bed', 'Study Desk'].every(n => l.furniture.some(f => f.name === n))
export const hasOldBedroomLayout = (p: Project) => p.layouts.some(isOldLayout)

export function upgradeBedroomLayout(project: Project, stamp = new Date()): { project: Project; designs: number; removed: number; added: number } | null {
  if (!hasOldBedroomLayout(project)) return null
  const next = clone(project), fresh = buildActualBedroom().layouts[0].furniture.filter(isNewAssembly)
  const day = stamp.toISOString().slice(0, 10)
  let designs = 0, removed = 0, added = 0
  const backups: Layout[] = []
  for (const l of next.layouts) {
    if (!isOldLayout(l)) continue
    const copyIds = new Map(l.furniture.map(f => [f.id, uid()])), copyGroups = new Map<string, string>()
    backups.push({ id: uid(), name: `Backup ${day} — ${l.name} (before corrected layout)`, appearance: clone(l.appearance),
      furniture: l.furniture.map(f => ({ ...clone(f), id: copyIds.get(f.id)!, supportId: f.supportId ? copyIds.get(f.supportId) : undefined, groupId: f.groupId ? (copyGroups.get(f.groupId) ?? (copyGroups.set(f.groupId, uid()), copyGroups.get(f.groupId)!)) : undefined })) })
    const keep = l.furniture.filter(f => !isOldAssembly(f))
    removed += l.furniture.length - keep.length
    const gid = new Map<string, string>(), ids = new Map<string, string>()
    const add = fresh.map(f => { const id = uid(); ids.set(f.id, id); return { ...clone(f), id } }).map(f => ({ ...f, supportId: f.supportId ? ids.get(f.supportId) : undefined, groupId: f.groupId ? (gid.get(f.groupId) ?? (gid.set(f.groupId, uid()), gid.get(f.groupId)!)) : undefined }))
    added += add.length; designs++
    l.furniture = [...keep, ...add]
  }
  next.layouts.push(...backups)
  return { project: next, designs, removed, added }
}
