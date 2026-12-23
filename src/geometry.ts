import { isArtKind, isCeilingKind, isFanKind } from './fixtures.ts'
import type { Door, Furniture, FurnitureKind, Project, WallName } from './model'
import { containsFootprint, frames, outerBoundary, polygonsOverlap, type WallFrame } from './roomBoundary'
import { clone } from './compat'
import { closestOnSegment, pointInPolygon, segIntersect } from './draft/geom'
import { isApartment, MAX_GAP } from './apartment/walls'
import { findEdge, roomAt, slabAt, slabPolygon, spaceBox, spaceFrames, thicknessOf, wallsOf } from './apartment/rooms'
import type { Space } from './apartment/types'
import { isStructural } from './apartment/structure'

export type Point = { x: number; y: number }
// Walls are centered on the nominal room outline (default 9 cm thick), in the
// SVG plan and in 3D alike, so the usable floor starts half a wall inside it.
// Open sides have no wall, so the floor runs to the outline there.
// Every placement check (drag, rotate, resize, duplicate, generate, import,
// room resize) goes through `bounds` / `inside` / `clampInside` below.
export const WALL_THICKNESS = 9
export const WALL_INSET = WALL_THICKNESS / 2
export type RoomLike = Pick<Project,'room'> & Partial<Pick<Project,'walls'|'outdoor'>>
const OUTDOOR: FurnitureKind[] = ['outdoor-sofa', 'garden-chair', 'outdoor-table', 'lounger', 'planter']
export const isOutdoorItem = (f: Pick<Furniture,'kind'>) => OUTDOOR.includes(f.kind)
export function wallThickness(project: RoomLike, wall: WallName) { const s = project.walls?.[wall]; return s ? (s.type === 'open' ? 0 : s.thickness) : WALL_THICKNESS }
export function wallInset(project: RoomLike, wall: WallName) { return wallThickness(project, wall) / 2 }
export function interior(project: RoomLike) { if(project.room.boundary||isApartment(project))return {left:0,top:0,right:project.room.width,bottom:project.room.depth};return { left: wallInset(project,'left'), top: wallInset(project,'top'), right: project.room.width-wallInset(project,'right'), bottom: project.room.depth-wallInset(project,'bottom') } }
/** The outdoor ground rectangle around the room (room outline + extents), or null. */
export function exterior(project: RoomLike) {
  const o = project.outdoor
  if (!o || !o.visible || o.ground === 'none') return null
  return { left: -o.extend.left, top: -o.extend.top, right: project.room.width + o.extend.right, bottom: project.room.depth + o.extend.bottom }
}
/** Where an item may stand: outdoor furniture may use the whole outdoor area. */
export function areaFor(f: Pick<Furniture,'kind'>, project: RoomLike) { return (isOutdoorItem(f) && exterior(project)) || interior(project) }

/** Coordinate frame of a wall: origin at its first corner, `a` runs along it,
 *  `n` points into the room. */
export function wallFrame(wall: WallName, project: RoomLike) {
  const W=project.room.width, D=project.room.depth
  switch (wall) {
    case 'top': return { ox:0, oy:0, ax:1, ay:0, nx:0, ny:1, length:W }
    case 'bottom': return { ox:0, oy:D, ax:1, ay:0, nx:0, ny:-1, length:W }
    case 'left': return { ox:0, oy:0, ax:0, ay:1, nx:1, ny:0, length:D }
    case 'right': return { ox:W, oy:0, ax:0, ay:1, nx:-1, ny:0, length:D }
  }
}
export function openingFrame(project: RoomLike, opening: { wall: WallName; edge?: string }): WallFrame {
  if (isApartment(project)) { const hit = findEdge(project.room.spaces, opening.edge); if (hit) return hit.frame }
  const b = project.room.boundary
  const i = b?.wallIds.indexOf(opening.edge ?? '') ?? -1
  return b && i >= 0 ? frames(b)[i] : wallFrame(opening.wall, project)
}
export function openingThickness(project: RoomLike, opening: { wall: WallName; edge?: string }) {
  return isApartment(project) ? thicknessOf(project) : project.room.boundary?.thickness ?? wallThickness(project, opening.wall)
}
export function openingPoint(project: RoomLike, opening: { wall: WallName; edge?: string }, along: number, inward = 0): Point {
  const f=openingFrame(project,opening); return { x: f.ox+f.ax*along+f.nx*inward, y: f.oy+f.ay*along+f.ny*inward }
}
export function wallPoint(wall: WallName, project: RoomLike, along: number, inward = 0): Point {
  const f=wallFrame(wall,project); return { x: f.ox+f.ax*along+f.nx*inward, y: f.oy+f.ay*along+f.ny*inward }
}
function toWall(wall: WallName, project: RoomLike, p: Point, edge?: string) {
  const f=openingFrame(project,{wall,edge}); const dx=p.x-f.ox, dy=p.y-f.oy
  return { along: dx*f.ax+dy*f.ay, inward: dx*f.nx+dy*f.ny }
}

/** L-shaped corner wardrobes. Local frame: back = -y, left = -x; the corner
 *  sits at the back-left, the open notch at the front-right. */
export const isLShape = (f: Pick<Furniture,'kind'>) => f.kind === 'wardrobe-l' || f.kind === 'wardrobe-l-mirror'
export function lArm(f: Pick<Furniture,'width'|'depth'|'armDepth'>) { return Math.max(1, Math.min(f.armDepth ?? 60, Math.min(f.width, f.depth) - 10)) }
/** The solid parts of an item's footprint as rotated rectangles in room cm:
 *  two plain arms for an L, otherwise the item itself. Used for collisions
 *  and door-swing checks so the empty corner of the L stays usable. */
/** The luxury wardrobe's mirrored corner unit: solid along its back and left,
 *  open in front of the 45° mirror face. */
export const isLuxCornerItem = (f: Furniture) => f.kind === 'wardrobe-lux' && f.lux?.part === 'corner'
export const hasLFootprint = (f: Furniture) => isLShape(f) || isLuxCornerItem(f)
export function footprintParts(f: Furniture): Furniture[] {
  if (!hasLFootprint(f)) return [f]
  const lux = isLuxCornerItem(f)
  const tA = lux ? Math.min(f.lux?.depthA ?? 60, f.depth - 10) : lArm(f), tB = lux ? Math.min(f.lux?.depthB ?? 60, f.width - 10) : lArm(f)
  const a = f.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const at = (lx: number, ly: number) => ({ x: f.x + lx * c - ly * s, y: f.y + lx * s + ly * c })
  return [
    { ...f, kind: 'custom', lux: undefined, ...at(0, -f.depth / 2 + tA / 2), width: f.width, depth: tA },                                 // back arm (Side A)
    { ...f, kind: 'custom', lux: undefined, ...at(-f.width / 2 + tB / 2, tA / 2), width: tB, depth: Math.max(1, f.depth - tA) },          // side arm (Side B)
  ]
}
/** The true outline in the item's local frame, for hit areas. */
export function footprintOutline(f: Furniture): Point[] | null {
  if (f.outline) return f.outline
  if (isLShape(f)) return lOutline(f)
  if (!isLuxCornerItem(f)) return null
  const h = f.width / 2, tA = Math.min(f.lux?.depthA ?? 60, f.depth - 10), tB = Math.min(f.lux?.depthB ?? 60, f.width - 10)
  return [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: -h + tA }, { x: -h + tB, y: h }, { x: -h, y: h }]
}
/** Outline of the true footprint in the item's local frame (cm). */
export function lOutline(f: Pick<Furniture,'width'|'depth'|'armDepth'>): Point[] {
  const w = f.width / 2, d = f.depth / 2, t = lArm(f)
  return [{ x: -w, y: -d }, { x: w, y: -d }, { x: w, y: -d + t }, { x: -w + t, y: -d + t }, { x: -w + t, y: d }, { x: -w, y: d }]
}

export function corners(f: Furniture): Point[] {
  const angle = f.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle)
  return [[-f.width/2,-f.depth/2],[f.width/2,-f.depth/2],[f.width/2,f.depth/2],[-f.width/2,f.depth/2]].map(([dx,dy]) => ({ x: f.x + dx*c - dy*s, y: f.y + dx*s + dy*c }))
}
/** A local outline (column, irregular wall, L shape) placed in room coordinates. */
const placed = (f: Furniture, local: Point[]): Point[] => {
  const a = f.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return local.map(p => ({ x: f.x + p.x*c - p.y*s, y: f.y + p.x*s + p.y*c }))
}
/** The solid footprint polygon of one item (not split into L arms). */
export function footprintPolygon(f: Furniture): Point[] {
  if (f.outline) return placed(f, f.outline)
  if (isCircular(f)) return Array.from({ length: 64 }, (_, i) => ({ x: f.x + f.width / 2 * Math.cos(i * Math.PI / 32), y: f.y + f.depth / 2 * Math.sin(i * Math.PI / 32) }))
  return corners(f)
}
/** Items with a circular footprint (round rugs, the Halo side table). */
export const isCircular = (f: Furniture) => f.model==='draft-round-column' || (f.kind === 'rug' && f.rugShape === 'circle') || f.kind === 'halo-table'
/** Axis-aligned footprint of the item after rotation (circles ignore rotation). */
export function bounds(f: Furniture) {
  if(!f.outline&&isCircular(f)) return {minX:f.x-f.width/2,maxX:f.x+f.width/2,minY:f.y-f.depth/2,maxY:f.y+f.depth/2}
  const pts = f.outline ? footprintPolygon(f) : corners(f)
  return { minX: Math.min(...pts.map(p=>p.x)), maxX: Math.max(...pts.map(p=>p.x)), minY: Math.min(...pts.map(p=>p.y)), maxY: Math.max(...pts.map(p=>p.y)) }
}
/** The whole footprint in one room, and in no wall slab (shared walls protrude into both rooms). */
function insideRooms(f: Furniture, project: RoomLike) {
  const footprints = footprintParts(f).map(footprintPolygon)
  // Columns and internal walls are part of the building: they may stand in or across walls.
  if (isStructural(f, ceilingAt(f, project))) {
    const t = thicknessOf(project)
    return footprints.every(fp => fp.every(p => p.x >= -t && p.y >= -t && p.x <= project.room.width + t && p.y <= project.room.depth + t))
  }
  return project.room.spaces!.some(space => footprints.every(fp => containsFootprint(space.pts, fp) && !(space.holes ?? []).some(hole => polygonsOverlap(fp, hole))))
    && !wallsOf(project).some(w => { const slab = slabPolygon(w); return footprints.some(fp => polygonsOverlap(fp, slab)) })
}
export function inside(f: Furniture, project: RoomLike) {
  const boundary = project.room.boundary
  if (isApartment(project) && !(isOutdoorItem(f) && exterior(project))) return insideRooms(f, project)
  if (boundary && !(isOutdoorItem(f) && exterior(project))) {
    return footprintParts(f).every(part => {
      const footprint = footprintPolygon(part)
      return containsFootprint(boundary.vertices, footprint) && !(boundary.holes ?? []).some(hole => polygonsOverlap(footprint, hole))
    })
  }
  const b = bounds(f)
  const r=areaFor(f,project)
  return Number.isFinite(b.minX) && b.minX >= r.left - 0.001 && b.minY >= r.top - 0.001 && b.maxX <= r.right + 0.001 && b.maxY <= r.bottom + 0.001
}
function projectAxis(points: Point[], axis: Point) { const vals = points.map(p => p.x*axis.x+p.y*axis.y); return [Math.min(...vals), Math.max(...vals)] }
function circleHits(c: Furniture, o: Furniture, gap: number) {
  const r = Math.min(c.width, c.depth) / 2 + gap
  if (isCircular(o)) return Math.hypot(c.x - o.x, c.y - o.y) < r + Math.min(o.width, o.depth) / 2
  // closest point of the rotated rectangle to the circle centre
  const a = -o.rotation * Math.PI / 180, dx = c.x - o.x, dy = c.y - o.y
  const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a)
  const qx = Math.max(-o.width / 2, Math.min(o.width / 2, lx)), qy = Math.max(-o.depth / 2, Math.min(o.depth / 2, ly))
  return Math.hypot(lx - qx, ly - qy) < r
}
/** Overlap of possibly concave footprints. Touching (and `-gap` of penetration) does not count. */
function polygonsCollide(a: Point[], b: Point[], gap: number) {
  const tol = Math.max(.01, -gap)
  const near = (p: Point, poly: Point[]) => Math.min(...poly.map((q, i) => closestOnSegment(p, q, poly[(i + 1) % poly.length]).d))
  const samples = (poly: Point[]) => poly.flatMap((p, i) => { const q = poly[(i + 1) % poly.length]; return [p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }] })
    .concat({ x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length })
  const within = (from: Point[], poly: Point[]) => samples(from).some(p => pointInPolygon(p, poly) && near(p, poly) > tol)
  const crosses = a.some((p, i) => b.some((q, j) => {
    const p2 = a[(i + 1) % a.length], q2 = b[(j + 1) % b.length], hit = segIntersect(p, p2, q, q2)
    return !!hit && [p, p2, q, q2].every(end => Math.hypot(hit.x - end.x, hit.y - end.y) > tol)
  }))
  return crosses || within(a, b) || within(b, a) || (gap > 0 && (a.some(p => near(p, b) < gap) || b.some(p => near(p, a) < gap)))
}
export function overlaps(a: Furniture, b: Furniture, gap = 0): boolean {
  if (a.outline || b.outline) return footprintParts(a).some(pa => footprintParts(b).some(pb => polygonsCollide(footprintPolygon(pa), footprintPolygon(pb), gap)))
  if (hasLFootprint(a) || hasLFootprint(b)) return footprintParts(a).some(pa => footprintParts(b).some(pb => overlaps(pa, pb, gap)))
  if (isCircular(a)) return circleHits(a, b, gap)
  if (isCircular(b)) return circleHits(b, a, gap)
  const aa = corners(a), bb = corners(b)
  for (const poly of [aa, bb]) for (let i=0;i<4;i++) {
    const p=poly[i], q=poly[(i+1)%4], axis={x:-(q.y-p.y), y:q.x-p.x}
    const [a0,a1]=projectAxis(aa,axis), [b0,b1]=projectAxis(bb,axis)
    const len=Math.hypot(axis.x,axis.y)
    if (a1+gap*len <= b0 || b1+gap*len <= a0) return false
  }
  return true
}
const SURFACES: Partial<Record<FurnitureKind, FurnitureKind[]>> = {
  'tv-stand': ['tv-unit'],
  monitor: ['desk', 'tv-unit', 'dresser'],
  vase: ['desk', 'bedside', 'dresser', 'shelf', 'tv-unit', 'rattan-table', 'halo-table', 'outdoor-table'],
  decor: ['desk', 'bedside', 'dresser', 'shelf', 'tv-unit', 'rattan-table', 'halo-table', 'outdoor-table'],
}
/** Height (cm) of the surface an item offers to things resting on it: a bed's mattress, a sofa's seat, otherwise its full height. */
export const topOf = (f: Furniture) => f.top ?? f.height
/** Small things (lamps, monitors, plants, cushions) that are meant to stand on top of other furniture. */
export const restsOnSurfaces = (f: Furniture) => !!SURFACES[f.kind] || f.model === 'cushion' || f.model === 'blanket'
const SOFT: FurnitureKind[] = ['sofa', 'bed']
export const isEligibleSupport = (item: Furniture, support: Furniture) => {
  if (item.id === support.id || support.kind === 'part') return false
  const list = SURFACES[item.kind]
  if (!list) return false
  if (list.includes(support.kind)) return true
  if (item.kind === 'tv-stand') return false
  if (support.top !== undefined) return true // any library piece that declares a usable top (coffee table, console, ...)
  return (item.model === 'cushion' || item.model === 'blanket') && SOFT.includes(support.kind)
}
/** The complete rotated object footprint must fit on the usable upper surface. */
export function canSupport(item: Furniture, support: Furniture): boolean {
  if (!isEligibleSupport(item, support) || topOf(support) <= 0) return false
  if (support.model === 'desk-l' && !corners(item).every(p => onLDesk(p, support))) return false
  const a = -support.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const margin = 1.5
  return corners(item).every(p => {
    const dx = p.x - support.x, dy = p.y - support.y
    const x = dx * c - dy * s, y = dx * s + dy * c
    return isCircular(support)
      ? Math.hypot(x, y) <= Math.min(support.width, support.depth) / 2 - margin
      : Math.abs(x) <= support.width / 2 - margin && Math.abs(y) <= support.depth / 2 - margin
  })
}
/** An L-shaped desk only has a top along its back and left arms; the corner notch is empty floor. */
function onLDesk(p: { x: number; y: number }, desk: Furniture) {
  const a = -desk.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = p.x - desk.x, dy = p.y - desk.y
  const x = dx * c - dy * s, y = dx * s + dy * c, arm = Math.min(60, desk.depth / 2, desk.width / 2)
  return !(x > -desk.width / 2 + arm - 1 && y > -desk.depth / 2 + arm - 1)
}
export function findSupport(item: Furniture, furniture: Furniture[]): Furniture | undefined {
  return furniture.filter(other => canSupport(item.kind === 'tv-stand' && item.supportId !== other.id ? { ...item, rotation: other.rotation + 180 } : item, other))
    .sort((a, b) => topOf(b) - topOf(a) || Math.hypot(item.x - a.x, item.y - a.y) - Math.hypot(item.x - b.x, item.y - b.y))[0]
}
/** Keep children in the same local position when their supporting item moves. */
export function followSupport(child: Furniture, before: Furniture, after: Furniture): Furniture {
  const old = -before.rotation * Math.PI / 180, next = after.rotation * Math.PI / 180
  const dx = child.x - before.x, dy = child.y - before.y
  const lx = dx * Math.cos(old) - dy * Math.sin(old), ly = dx * Math.sin(old) + dy * Math.cos(old)
  return { ...child, x: after.x + lx * Math.cos(next) - ly * Math.sin(next), y: after.y + lx * Math.sin(next) + ly * Math.cos(next), rotation: child.rotation + after.rotation - before.rotation }
}
/** Solid items collide; rugs and wall-mounted mirrors are not floor furniture. */
export const isSolid = (f: Furniture) => f.kind !== 'rug' && f.mount !== 'wall' && !isCeilingKind(f.kind) && !isArtKind(f.kind)
const WALL_ORDER: WallName[] = ['top', 'right', 'bottom', 'left']
const solidWalls = (project: RoomLike) => WALL_ORDER.filter(w => (project.walls?.[w]?.type ?? 'solid') === 'solid')
/** Rotation that makes an item's front (local +y) face into the room from `wall`. */
export const wallFacing: Record<WallName, number> = { top: 0, right: 90, bottom: 180, left: 270 }
/** Places a wall-mounted item flat against the inner face of a solid wall,
 *  keeping it within the wall's length and below the ceiling. Returns null
 *  when the room has no solid wall or the item is wider than the wall. */
export function mountOnWall(f: Furniture, project: RoomLike, wall = f.wall ?? 'top', along = f.along ?? 0): Furniture | null {
  if(isApartment(project)) return findEdge(project.room.spaces,f.edge) ? mountOnEdge(f,project,f.edge!,along) : mountNearest(f,project,f)
  if(project.room.boundary){
    const b=project.room.boundary, index=b.wallIds.indexOf(f.edge??'')
    if(index<0)return mountNearest(f,project,f)
    const fr=frames(b)[index]
    if(fr.length<f.width||f.height>project.room.ceiling)return null
    const pos=Math.max(f.width/2,Math.min(fr.length-f.width/2,along||fr.length/2))
    const rotation=Math.atan2(-fr.nx,fr.ny)*180/Math.PI
    const q=openingPoint(project,{wall,edge:f.edge},pos,f.depth/2)
    const placed={...f,...q,along:pos,rotation,elevation:Math.max(0,Math.min(project.room.ceiling-f.height,f.elevation??0))}
    return inside(placed,project)?placed:null
  }
  const solid = solidWalls(project)
  if (!solid.length) return null
  if (!solid.includes(wall)) wall = solid[0]
  const fr = wallFrame(wall, project), [a0, a1] = fr.ax ? (['left', 'right'] as WallName[]) : (['top', 'bottom'] as WallName[])
  const lo = wallInset(project, a0) + f.width / 2, hi = fr.length - wallInset(project, a1) - f.width / 2
  if (hi < lo) return null
  const pos = Math.max(lo, Math.min(hi, along || fr.length / 2))
  const elevation = Math.max(0, Math.min(project.room.ceiling - f.height, f.elevation ?? 0))
  const p = wallPoint(wall, project, pos, wallInset(project, wall) + f.depth / 2)
  return { ...f, wall, along: pos, elevation, x: p.x, y: p.y, rotation: wallFacing[wall] }
}
/** Apartment wall mounting: flat against the face of the wall behind a room edge. */
function mountOnEdge(f: Furniture, project: RoomLike, edge: string, along: number): Furniture | null {
  const { space, index, frame: fr } = findEdge(project.room.spaces, edge)!
  if (fr.length < f.width || f.height > space.ceiling) return null
  // A shared wall protrudes into the room, at both ends of this edge too.
  const n = space.wallIds.length, edges = spaceFrames(space)
  const protrudes = (i: number, from: number, to: number) => Math.max(0, slabAt(project, space.wallIds[i], from, to)?.hi ?? 0)
  const prev = (index + n - 1) % n, next = (index + 1) % n
  const lo = protrudes(prev, edges[prev].length - 1, edges[prev].length) + f.width / 2
  const hi = fr.length - protrudes(next, 0, 1) - f.width / 2
  if (hi < lo - .001) return null
  const pos = Math.max(lo, Math.min(hi, along || fr.length / 2))
  const face = protrudes(index, pos - f.width / 2, pos + f.width / 2)
  const at = { x: fr.ox + fr.ax * pos + fr.nx * (face + f.depth / 2), y: fr.oy + fr.ay * pos + fr.ny * (face + f.depth / 2) }
  const item = { ...f, ...at, edge, along: pos, rotation: Math.atan2(-fr.nx, fr.ny) * 180 / Math.PI, elevation: Math.max(0, Math.min(space.ceiling - f.height, f.elevation ?? 0)) }
  return inside(item, project) ? item : null
}
/** The same item hung on the next wall of its room (the Rotate action for apartment wall items). */
export function nextEdge(f: Furniture, project: RoomLike): Furniture | null {
  const hit = findEdge(project.room.spaces, f.edge)
  if (!hit) return null
  const n = hit.space.wallIds.length
  for (let k = 1; k < n; k++) {
    const i = (hit.index + k) % n, item = mountOnWall({ ...f, edge: hit.space.wallIds[i] }, project, 'top', spaceFrames(hit.space)[i].length / 2)
    if (item) return item
  }
  return null
}
/** Wall-mounted item dragged to `pt`: snaps to the nearest solid wall. */
export function mountNearest(f: Furniture, project: RoomLike, pt: Point): Furniture | null {
  if(isApartment(project)){
    // Stay on the walls of the room under the pointer.
    const spaces=project.room.spaces!, room=roomAt(spaces,pt)
    return (room?[room]:spaces).flatMap(space=>space.wallIds.flatMap(edge=>{
      const item=mountOnEdge({...f,edge},project,edge,toWall('top',project,pt,edge).along)
      return item?[{item,dist:Math.hypot(pt.x-item.x,pt.y-item.y)}]:[]
    })).sort((a,b)=>a.dist-b.dist)[0]?.item??null
  }
  if(project.room.boundary){
    const b=project.room.boundary
    const candidates=frames(b).flatMap((_,i)=>{
      const edge=b.wallIds[i], t=toWall('top',project,pt,edge)
      const item=mountOnWall({...f,edge},project,'top',t.along)
      return item?[{item,dist:Math.hypot(pt.x-item.x,pt.y-item.y)}]:[]
    })
    return candidates.sort((a,b)=>a.dist-b.dist)[0]?.item??null
  }
  let best: { wall: WallName; along: number; dist: number } | null = null
  for (const w of solidWalls(project)) {
    const t = toWall(w, project, pt), L = wallFrame(w, project).length
    const dist = Math.abs(t.inward) + Math.max(0, -t.along, t.along - L)
    if (!best || dist < best.dist) best = { wall: w, along: t.along, dist }
  }
  return best ? mountOnWall(f, project, best.wall, best.along) : null
}
/** Next solid wall clockwise (the Rotate 90° action for wall-mounted items). */
export function nextWall(f: Furniture, project: RoomLike): WallName | null {
  const solid = solidWalls(project); if (!solid.length) return null
  const i = WALL_ORDER.indexOf(f.wall ?? 'top')
  for (let k = 1; k <= 4; k++) { const w = WALL_ORDER[(i + k) % 4]; if (solid.includes(w)) return w }
  return null
}
/** Items stacked at different heights (a cabinet over a bed) do not collide. */
const verticalOverlap = (a: Furniture, b: Furniture) => (a.lift ?? 0) < (b.lift ?? 0) + b.height && (b.lift ?? 0) < (a.lift ?? 0) + a.height
export function collides(f: Furniture, all: Furniture[], gap = 0) {
  // A 0.5 cm tolerance lets snapped sections and furniture sit flush without warnings.
  // Pieces of one unit (wardrobe doors, shelves, ...) are meant to touch and overlap.
  return isSolid(f) && all.some(o => o.id !== f.id && isSolid(o) && !(f.groupId && f.groupId === o.groupId) && verticalOverlap(f, o) && f.supportId !== o.id && o.supportId !== f.id && overlaps(f, o, gap - .5))
}

/** Hinge, closed-leaf direction and swing side of a door, in room coordinates. */
export function doorGeometry(project: Project, door: Door) {
  const hingeAlong = door.hinge === 'end' ? door.start + door.width : door.start
  const freeAlong = door.hinge === 'end' ? door.start : door.start + door.width
  const sign = door.swing === 'in' ? 1 : -1
  return {
    hinge: openingPoint(project, door, hingeAlong),
    free: openingPoint(project, door, freeAlong),
    leafTip: openingPoint(project, door, hingeAlong, sign * door.width),
    hingeAlong, freeAlong, sign,
  }
}
function edgeSamples(f: Furniture): Point[] {
  if (hasLFootprint(f)) return footprintParts(f).flatMap(edgeSamples)
  const pts = f.outline ? footprintPolygon(f) : corners(f), out: Point[] = [...pts, { x: f.x, y: f.y }]
  for (let i=0;i<pts.length;i++) for (let t=1;t<10;t++) { const p=pts[i], q=pts[(i+1)%pts.length]; out.push({ x:p.x+(q.x-p.x)*t/10, y:p.y+(q.y-p.y)*t/10 }) }
  return out
}
export function doorBlocked(f: Furniture, project: Project) {
  if (isOutdoorItem(f) || !isSolid(f)) return false
  const samples = edgeSamples(f), shared = isApartment(project)
  return project.doors.some(door => {
    const g = doorGeometry(project, door)
    const radius = door.width + 8
    const towardOpening = g.freeAlong > g.hingeAlong ? 1 : -1
    return samples.some(p => {
      const w = toWall(door.wall, project, p, door.edge)
      if (shared) {
        // Both rooms need the doorway clear; the leaf sweeps the room it opens into.
        const zone = Math.abs(w.inward) < 60 && w.along > door.start - 2 && w.along < door.start + door.width + 2
        const swept = door.kind !== 'sliding' && w.inward * g.sign >= 0 && (w.along - g.hingeAlong) * towardOpening >= -2 && Math.hypot(w.along - g.hingeAlong, w.inward) < radius
        return swept || zone
      }
      if (door.kind !== 'sliding' && door.swing === 'in') {
        return w.inward >= 0 && (w.along - g.hingeAlong) * towardOpening >= -2 && Math.hypot(w.along - g.hingeAlong, w.inward) < radius
      }
      // Sliding and outward-opening doors still need a clear entry zone inside the room.
      return w.inward >= 0 && w.inward < 60 && w.along > door.start - 2 && w.along < door.start + door.width + 2
    })
  })
}
/** Ceiling height where the item stands: its room's in an apartment. */
export const ceilingAt = (p: Point, project: RoomLike) => (isApartment(project) ? roomAt(project.room.spaces!, p)?.ceiling : undefined) ?? project.room.ceiling
export function warnings(f: Furniture, all: Furniture[], project: Project): string[] {
  const result: string[] = []
  if (!inside(f, project)) result.push('Part of this item is outside the room')
  if (f.mount === 'wall' && (f.wall||f.edge)) {
    const top = (f.elevation ?? 0) + f.height, a0 = (f.along ?? 0) - f.width / 2, a1 = (f.along ?? 0) + f.width / 2
    const apartment = isApartment(project)
    const hit = (o: { wall: WallName; edge?:string; start: number; width: number }, y0: number, y1: number) => {
      let start = o.start, end = o.start + o.width, same = project.room.boundary ? o.edge===f.edge : o.wall === f.wall
      if (apartment) {
        // The opening may be hosted by the room on the other side of this wall.
        const ends = [start, end].map(t => toWall(f.wall ?? 'top', project, openingPoint(project, o, t), f.edge))
        same = ends.every(e => Math.abs(e.inward) <= MAX_GAP)
        ;[start, end] = ends.map(e => e.along).sort((x, y) => x - y)
      }
      return same && start < a1 && a0 < end && y0 < top && (f.elevation ?? 0) < y1
    }
    if (project.doors.some(d => hit(d, 0, d.height)) || project.windows.some(w => hit(w, w.sill, w.sill + w.height))) result.push('Covers a door or window on this wall')
    if (!project.room.boundary && !apartment && f.wall && project.walls?.[f.wall]?.type !== 'solid') result.push('This wall is not solid — move the mirror to a solid wall')
    if (top > ceilingAt(f, project) + .01) result.push('Taller than the wall')
  }
  if (isCeilingKind(f.kind)) {
    const ceiling = ceilingAt(f, project), low = ceiling - f.height
    if (f.height > ceiling) result.push('Taller than the ceiling height')
    else if (low < 205) result.push(`Hangs ${Math.round(low)} cm above the floor — less than 205 cm head clearance`)
    if (isFanKind(f.kind)) {
      const r = Math.min(f.width, f.depth) / 2, hit = all.find(o => o.id !== f.id && !isCeilingKind(o.kind) && o.mount !== 'wall' && o.kind !== 'rug' && (o.lift ?? 0) + o.height > low - 20 && overlaps({ ...f, rotation: 0, width: r * 2, depth: r * 2, kind: 'rug', rugShape: 'circle' } as Furniture, o))
      if (hit) result.push(`Blades are too close to ${hit.name} (${Math.round((hit.lift ?? 0) + hit.height)} cm high)`)
    }
    return result
  }
  if (isApartment(project) && !isStructural(f, ceilingAt(f, project)) && f.mount !== 'wall' && (f.lift ?? 0) + f.height > ceilingAt(f, project) + .01) result.push('Taller than the ceiling in this room')
  if (!isSolid(f)) return result
  if (collides(f, all)) result.push('Overlaps another furniture item')
  const blocked = doorBlocked(f, project)
  if (blocked) result.push('Blocks the door swing or entry clearance')
  else if (!isOutdoorItem(f) && f.kind !== 'part') {
    const samples = edgeSamples(f)
    if (project.doors.some(door => samples.map(p => toWall(door.wall, project, p, door.edge)).some(w => w.along > door.start - 30 && w.along < door.start + door.width + 30 && (isApartment(project) ? Math.abs(w.inward) : w.inward) > 0 && Math.abs(w.inward) < 130 && (isApartment(project) || w.inward > 0)))) result.push('Narrows the entry circulation area')
  }
  return result
}
/** Slides an item against the walls of the room its centre is in; null when it cannot sit there. */
function clampInRoom(f: Furniture, project: RoomLike): Furniture | null {
  if (inside(f, project)) return f
  const space = roomAt(project.room.spaces!, f)
  if (!space) return null
  const box = spaceBox(space), r = { left: box.minX, top: box.minY, right: box.maxX, bottom: box.maxY }
  // Pull the limits in by whatever the walls on each side of the box protrude.
  spaceFrames(space).forEach((e, i) => {
    const d = Math.max(0, slabAt(project, space.wallIds[i], 0, e.length)?.hi ?? 0)
    if (e.nx > .999 && Math.abs(e.ox - box.minX) < .5) r.left = Math.max(r.left, box.minX + d)
    if (e.nx < -.999 && Math.abs(e.ox - box.maxX) < .5) r.right = Math.min(r.right, box.maxX - d)
    if (e.ny > .999 && Math.abs(e.oy - box.minY) < .5) r.top = Math.max(r.top, box.minY + d)
    if (e.ny < -.999 && Math.abs(e.oy - box.maxY) < .5) r.bottom = Math.min(r.bottom, box.maxY - d)
  })
  const b = bounds(f)
  const dx = b.minX < r.left ? r.left - b.minX : b.maxX > r.right ? r.right - b.maxX : 0
  const dy = b.minY < r.top ? r.top - b.minY : b.maxY > r.bottom ? r.bottom - b.maxY : 0
  const moved = { ...f, x: f.x + dx, y: f.y + dy }
  return inside(moved, project) ? moved : null
}
/** Moves the item the minimum distance needed to sit fully inside the room.
 *  Returns null when its rotated footprint is larger than the room. */
export function clampInside(f: Furniture, project: RoomLike): Furniture | null {
  if (![f.width,f.depth,f.x,f.y,f.rotation].every(Number.isFinite) || f.width<=0 || f.depth<=0) return null
  if (f.mount === 'wall') return mountOnWall(f, project)
  if (project.room.boundary && !(isOutdoorItem(f) && exterior(project))) return inside(f, project) ? f : null
  if (isApartment(project) && !(isOutdoorItem(f) && exterior(project))) return clampInRoom(f, project)
  const b=bounds(f), r=areaFor(f,project)
  const offX=f.x-(b.minX+b.maxX)/2, offY=f.y-(b.minY+b.maxY)/2
  const halfW=(b.maxX-b.minX)/2, halfD=(b.maxY-b.minY)/2
  if (halfW*2>r.right-r.left+0.001 || halfD*2>r.bottom-r.top+0.001) return null
  const cx=Math.max(r.left+halfW,Math.min(r.right-halfW,f.x-offX)), cy=Math.max(r.top+halfD,Math.min(r.bottom-halfD,f.y-offY))
  return { ...f, x:cx+offX, y:cy+offY }
}
/** Clamps inside the room, then — if the item collides with solid furniture —
 *  searches outward for the nearest free position. Falls back to the clamped
 *  position when no free spot exists (the overlap then shows as a warning). */
export function placeNear(f: Furniture, others: Furniture[], project: Project): { item: Furniture; free: boolean } | null {
  // In an apartment an item never jumps into another room.
  const home: Space | null = isApartment(project) ? roomAt(project.room.spaces!, f) : null
  const atHome = (c: Furniture) => !home || roomAt(project.room.spaces!, c) === home
  let clamped = clampInside(f, project)
  if (!clamped && (project.room.boundary || isApartment(project))) {
    // Insertion starts near the requested position. Direct dragging still rejects invalid locations.
    const step = Math.max(5, Math.min(f.width, f.depth) / 4)
    const { minX, minY, maxX: width, maxY: depth } = home ? spaceBox(home) : { minX: 0, minY: 0, maxX: project.room.width, maxY: project.room.depth }
    let distance = Infinity
    for (let y = minY; y <= depth; y += step) for (let x = minX; x <= width; x += step) {
      const dist = Math.hypot(x - f.x, y - f.y)
      if (dist >= distance) continue
      const at = { ...f, x, y }
      if (inside(at, project)) { clamped = at; distance = dist }
    }
  }
  if (!clamped) return null
  if (!collides(clamped, others)) return { item: clamped, free: true }
  const homeBox = home && spaceBox(home)
  const step = 5, maxR = homeBox ? Math.max(homeBox.maxX - homeBox.minX, homeBox.maxY - homeBox.minY) : Math.max(project.room.width, project.room.depth)
  for (let r = step; r <= maxR; r += step) {
    const n = Math.max(8, Math.round(2 * Math.PI * r / step))
    let best: Furniture | null = null, bestD = Infinity
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2
      const candidate = { ...clamped, x: clamped.x + Math.cos(a) * r, y: clamped.y + Math.sin(a) * r }
      if (!atHome(candidate)) continue
      const c = clampInside(candidate, project)
      if (!c || !atHome(c) || collides(c, others)) continue
      const d = Math.hypot(c.x - clamped.x, c.y - clamped.y)
      if (d < bestD) { best = c; bestD = d }
    }
    if (best) return { item: best, free: true }
  }
  return { item: clamped, free: false }
}
export function snapToWalls(f: Furniture, project: RoomLike, threshold=12): Furniture {
  if (project.room.boundary || isApartment(project)) return f
  const next={...f}; const b=bounds(next), r=interior(project)
  if (Math.abs(b.minX-r.left)<threshold) next.x+=r.left-b.minX
  else if (Math.abs(r.right-b.maxX)<threshold) next.x+=r.right-b.maxX
  if (Math.abs(b.minY-r.top)<threshold) next.y+=r.top-b.minY
  else if (Math.abs(r.bottom-b.maxY)<threshold) next.y+=r.bottom-b.maxY
  return next
}
export function distanceToWalls(f: Furniture, project: RoomLike) {
  const b=bounds(f), r=interior(project)
  return { left: Math.round(b.minX-r.left), right: Math.round(r.right-b.maxX), top: Math.round(b.minY-r.top), bottom: Math.round(r.bottom-b.maxY) }
}

/** Which openings a wall type can hold: open sides hold none, glass walls hold
 *  doors only (they are already glazed), solid walls hold everything. */
export function openingIssues(project: Project, wall: WallName, type: 'solid' | 'glass' | 'open'): string[] {
  if (type === 'solid') return []
  const out: string[] = []
  project.doors.forEach((d, i) => { if (d.wall === wall && type === 'open') out.push(`Door ${i + 1} (${Math.round(d.width)} cm)`) })
  project.windows.forEach((w, i) => { if (w.wall === wall) out.push(`Window ${i + 1} (${Math.round(w.width)} cm)`) })
  if (project.ac?.wall === wall) out.push('Air conditioner')
  return out
}
/** Keeps every door, window and the AC on their walls (preserving sizes) and
 *  checks they fit the wall type, the ceiling and do not intersect. Mutates
 *  `project`; returns an error message when no valid arrangement exists. */
export function fitOpenings(project: Project): string | null {
  const { room, doors, windows, ac } = project
  if (isApartment(project)) {
    const openings = [...doors.map(o => ({ ...o, sill: 0 })), ...windows]
    for (const [i, o] of openings.entries()) {
      const label = o.name || `Opening ${i+1}`, hit = findEdge(room.spaces, o.edge)
      if (!hit) return `${label} has no matching room wall.`
      if (![o.start,o.width,o.sill,o.height].every(Number.isFinite) || o.start < 0 || o.width < 10 || o.start+o.width > hit.frame.length+.001 ||
          o.height <= 0 || o.sill < 0 || o.sill+o.height > hit.space.ceiling+.001) return `${label} does not fit on its wall in ${hit.space.name}. Check its offset, width and height.`
      if (openings.slice(0,i).some(p => p.edge===o.edge && p.start<o.start+o.width && o.start<p.start+p.width && p.sill<o.sill+o.height && o.sill<p.sill+p.height)) return `${label} overlaps another opening.`
    }
    return null
  }
  if (room.boundary) {
    const b = room.boundary, fs = frames(b), outer = outerBoundary(b, fs)
    const openings = [...doors.map(o => ({ ...o, sill: 0 })), ...windows]
    for (const [i, o] of openings.entries()) {
      const label = o.name || `Opening ${i+1}`
      const index = b.wallIds.indexOf(o.edge ?? ''), f = fs[index]
      if (!f) return `${label} has no matching boundary wall.`
      const along = (p: Point) => (p.x-f.ox)*f.ax + (p.y-f.oy)*f.ay
      const low = Math.max(0, along(outer[index])), high = Math.min(f.length, along(outer[(index+1)%fs.length]))
      if (![o.start,o.width,o.sill,o.height].every(Number.isFinite) || o.start < 0 || o.start < low-.001 || o.width < 10 ||
          o.start+o.width > f.length || o.start+o.width > high+.001 || o.height <= 0 || o.sill < 0 || o.sill+o.height > room.ceiling+.001) {
        return `${label} does not fit between the wall joins and ceiling. Check its offset, width and height.`
      }
      if (openings.slice(0,i).some(p => p.edge===o.edge && p.start<o.start+o.width && o.start<p.start+p.width && p.sill<o.sill+o.height && o.sill<p.sill+p.height)) return `${label} overlaps another opening.`
    }
    return null
  }
  const len = (w: WallName) => wallFrame(w, project).length
  const type = (w: WallName) => project.walls?.[w]?.type ?? 'solid'
  const fit = (o: { wall: WallName; start: number; width: number }, label: string) => {
    const L = len(o.wall), lo = wallInset(project, o.wall === 'top' || o.wall === 'bottom' ? 'left' : 'top'), hi = wallInset(project, o.wall === 'top' || o.wall === 'bottom' ? 'right' : 'bottom')
    if (o.width > L - lo - hi) return `The ${label} (${Math.round(o.width)} cm) is wider than the ${o.wall} wall (${Math.round(L)} cm).`
    o.start = Math.max(lo, Math.min(L - hi - o.width, o.start))
    return null
  }
  for (const [i, d] of doors.entries()) {
    const label = doors.length > 1 ? `door ${i + 1}` : 'door'
    if (type(d.wall) === 'open') return `The ${label} is on the ${d.wall} side, which has no wall.`
    const e = fit(d, label); if (e) return e
    if (d.height > room.ceiling) return `The ${label} (${Math.round(d.height)} cm tall) is higher than the ${room.ceiling} cm ceiling.`
  }
  for (const [i, w] of windows.entries()) {
    const label = windows.length > 1 ? `window ${i + 1}` : 'window'
    if (type(w.wall) !== 'solid') return `The ${label} is on the ${w.wall} side, which is ${type(w.wall) === 'glass' ? 'already a glass wall' : 'open'}.`
    const e = fit(w, label); if (e) return e
    if (w.sill + w.height > room.ceiling) return `The ${label} top (${Math.round(w.sill + w.height)} cm) is above the ${room.ceiling} cm ceiling.`
  }
  if (ac) {
    if (type(ac.wall) !== 'solid') return `The AC unit needs a solid wall (the ${ac.wall} side is ${type(ac.wall)}).`
    const e = fit(ac, 'AC unit'); if (e) return e
    if (ac.mount + ac.height > room.ceiling) return `The AC unit top (${Math.round(ac.mount + ac.height)} cm) is above the ${room.ceiling} cm ceiling.`
  }
  const along = (a: { start: number; width: number }, b: { start: number; width: number }) => a.start < b.start + b.width && b.start < a.start + a.width
  for (let i = 0; i < doors.length; i++) for (let j = i + 1; j < doors.length; j++) if (doors[i].wall === doors[j].wall && along(doors[i], doors[j])) return `Door ${i + 1} and door ${j + 1} overlap on the ${doors[i].wall} wall.`
  for (const [wi, win] of windows.entries()) {
    for (const door of doors) if (door.wall === win.wall && along(door, win)) {
      // Try sliding the window clear of the door on the same wall.
      const L = len(win.wall), m = WALL_INSET
      const options = [door.start - win.width - 5, door.start + door.width + 5].filter(s => s >= m && s + win.width <= L - m)
      if (!options.length) return `Window ${wi + 1} overlaps a door on the ${win.wall} wall and there is no room to separate them.`
      win.start = options.sort((a, b) => Math.abs(a - win.start) - Math.abs(b - win.start))[0]
    }
    for (const [wj, other] of windows.entries()) if (wj > wi && other.wall === win.wall && along(other, win)) return `Window ${wi + 1} and window ${wj + 1} overlap on the ${win.wall} wall.`
  }
  const vertical = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1
  if (ac) {
    if (windows.some(win => ac.wall === win.wall && along(ac, win) && vertical(ac.mount, ac.mount + ac.height, win.sill, win.sill + win.height))) return 'The AC unit overlaps a window.'
    if (doors.some(door => ac.wall === door.wall && along(ac, door) && ac.mount < door.height)) return 'The AC unit overlaps a door opening.'
  }
  return null
}
/** Applies new room dimensions to every layout. Items keep their size and
 *  position where possible and are otherwise moved to the nearest valid spot. */
export function resizeRoom(project: Project, room: { width: number; depth: number; ceiling: number }, before: Project = project):
  { project: Project; moved: number; overlapping: string[] } | { error: string } {
  const next: Project = clone(project)
  if ((project.room.boundary || isApartment(project)) && (room.width !== project.room.width || room.depth !== project.room.depth)) return { error: 'Edit the measured outline in Draft, then generate a new room.' }
  next.room = { ...next.room, ...room, boundary: project.room.boundary }
  const openingError = fitOpenings(next)
  if (openingError) return { error: openingError }
  if (isApartment(next)) return refitRooms(before, next)
  let moved = 0
  const overlapping: string[] = []
  for (const layout of next.layouts) {
    const placed: Furniture[] = []
    // Grouped sofa sections move as one rigid footprint.
    const groups = new Map<string, Furniture[]>()
    for (const f of layout.furniture) if (f.grouped && f.groupId) groups.set(f.groupId, [...(groups.get(f.groupId) ?? []), f])
    for (const [, members] of groups) {
      const bs = members.map(bounds), r = interior(next)
      const u = { minX: Math.min(...bs.map(b => b.minX)), maxX: Math.max(...bs.map(b => b.maxX)), minY: Math.min(...bs.map(b => b.minY)), maxY: Math.max(...bs.map(b => b.maxY)) }
      if (u.maxX - u.minX > r.right - r.left + .001 || u.maxY - u.minY > r.bottom - r.top + .001) return { error: `The ${Math.round(u.maxX - u.minX)} × ${Math.round(u.maxY - u.minY)} cm sofa in “${layout.name}” cannot fit in a ${room.width} × ${room.depth} cm room.` }
      const dx = u.minX < r.left ? r.left - u.minX : u.maxX > r.right ? r.right - u.maxX : 0
      const dy = u.minY < r.top ? r.top - u.minY : u.maxY > r.bottom ? r.bottom - u.maxY : 0
      if (dx || dy) moved += members.length
      placed.push(...members.map(f => ({ ...f, x: f.x + dx, y: f.y + dy })))
    }
    const ordered = [...layout.furniture].filter(f => !(f.grouped && f.groupId)).sort((a, b) => Number(isSolid(b)) - Number(isSolid(a)) || Number(!!a.supportId) - Number(!!b.supportId))
    for (const item of ordered) {
      if (item.height > room.ceiling) return { error: `${item.name} in “${layout.name}” is ${Math.round(item.height)} cm tall — higher than the ${room.ceiling} cm ceiling.` }
      const beforeSupport=item.supportId?layout.furniture.find(f=>f.id===item.supportId):undefined
      const afterSupport=item.supportId?placed.find(f=>f.id===item.supportId):undefined
      if (afterSupport && item.height + afterSupport.height > room.ceiling) return { error: `${item.name} on ${afterSupport.name} would exceed the ${room.ceiling} cm ceiling.` }
      const attached=beforeSupport&&afterSupport?followSupport(item,beforeSupport,afterSupport):undefined
      const candidate=attached&&canSupport(attached,afterSupport!)&&inside(attached,next)?attached:{...item,supportId:undefined}
      const res=attached&&candidate===attached?{item:attached,free:!collides(attached,placed)}:isSolid(candidate)?placeNear(candidate,placed,next):(()=>{const c=clampInside(candidate,next);return c?{item:c,free:true}:null})()
      if (!res) return { error: `${item.name} in “${layout.name}” (${Math.round(item.width)} × ${Math.round(item.depth)} cm) cannot fit in a ${room.width} × ${room.depth} cm room.` }
      if (Math.abs(res.item.x - item.x) > .01 || Math.abs(res.item.y - item.y) > .01) moved++
      if (!res.free && !collides(item, layout.furniture)) overlapping.push(`${item.name} (${layout.name})`)
      placed.push(res.item)
    }
    layout.furniture = layout.furniture.map(f => placed.find(p => p.id === f.id)!)
  }
  return { project: next, moved, overlapping }
}

/** Apartment structure changed (ceiling, wall thickness): nudge items off the walls, each within its own room.
 *  Columns and internal walls are part of the building and are never moved; nothing is ever dropped. */
function refitRooms(before: Project, next: Project): { project: Project; moved: number; overlapping: string[] } | { error: string } {
  let moved = 0
  const overlapping: string[] = []
  for (const layout of next.layouts) {
    const original = layout.furniture, result = new Map<string, Furniture>()
    for (const item of [...original].sort((a, b) => Number(!!a.supportId) - Number(!!b.supportId))) {
      const ceiling = ceilingAt(item, next)
      if (isStructural(item, ceiling)) { result.set(item.id, item); continue }
      if (item.height > ceiling && item.height <= ceilingAt(item, before)) return { error: `${item.name} in “${layout.name}” is ${Math.round(item.height)} cm tall — higher than the ${ceiling} cm ceiling.` }
      const host = original.find(f => f.id === item.supportId), movedHost = host && result.get(host.id)
      const at = host && movedHost ? followSupport(item, host, movedHost) : item
      // Wall items are always re-hung: the wall face and the ceiling may both have moved.
      const fitted = (item.mount !== 'wall' && inside(at, next) ? at : item.grouped && item.groupId ? null : clampInside(at, next)) ?? item
      if (Math.abs(fitted.x - item.x) > .01 || Math.abs(fitted.y - item.y) > .01) moved++
      result.set(item.id, fitted)
    }
    layout.furniture = original.map(f => result.get(f.id)!)
    for (const item of original) {
      const now = result.get(item.id)!
      if ((now.x !== item.x || now.y !== item.y) && collides(now, layout.furniture) && !collides(item, original)) overlapping.push(`${item.name} (${layout.name})`)
    }
  }
  return { project: next, moved, overlapping }
}

/** A loose trim piece that belongs to a piece of furniture (e.g. a desk's glass top): an ungrouped
 *  part whose section is that item's name. Selecting it selects the host; the host carries it. */
export function hostOf(f: Furniture, all: Furniture[]): Furniture | undefined {
  const section = f.part?.section
  if (f.kind !== 'part' || f.groupId || !section) return undefined
  return all.filter(o => o.id !== f.id && o.kind !== 'part' && o.name === section)
    .sort((a, b) => Math.hypot(f.x - a.x, f.y - a.y) - Math.hypot(f.x - b.x, f.y - b.y))[0]
}
export const attachedTo = (host: Furniture, all: Furniture[]) => host.kind === 'part' ? [] : all.filter(f => f.id !== host.id && hostOf(f, all)?.id === host.id)
