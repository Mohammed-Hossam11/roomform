/**
 * Placement rules for dropping a library item into the room (3D drag & drop, "Place in 3D").
 * Pure functions: the 3D preview calls `resolvePlacement` on every pointer move and the very same
 * result is what gets committed on release, so the hologram always shows the final spot.
 * Everything is in centimetres (plan units); the 3D layer converts with m = cm / 100.
 */
import type { Furniture, FurnitureKind, Project } from './model'
import { isMirrorKind } from './model'
import { isArtKind, isCeilingKind } from './fixtures'
import { canSupport, ceilingAt, clampInside, collides, doorBlocked, findSupport, inside, mountNearest, overlaps, restsOnSurfaces, snapToWalls, topOf, warnings } from './geometry'

export type PlaceClass = 'floor' | 'tabletop' | 'wall' | 'ceiling'
/** Where the pointer ray landed: plan position (cm), height above the floor (cm) and what was hit. */
export type Hit = { x: number; y: number; h: number; surface: 'floor' | 'top' | 'wall' | 'ceiling'; supportId?: string }
export type Resolved = { item: Furniture; valid: boolean; reason: string; base: number; cls: PlaceClass }

/** Grouped / multi-part pieces that are built by the regular Add flow rather than as one item. */
export const COMPLEX_KINDS: FurnitureKind[] = ['haven', 'wardrobe-lux', 'wardrobe-l', 'wardrobe-l-mirror']
export const isComplexKind = (k: FurnitureKind) => COMPLEX_KINDS.includes(k)
export const isWallItem = (f: Pick<Furniture, 'kind' | 'mount'>) => isArtKind(f.kind) || f.mount === 'wall'

export function placeClass(f: Furniture): PlaceClass {
  if (isCeilingKind(f.kind)) return 'ceiling'
  if (isWallItem(f)) return 'wall'
  return restsOnSurfaces(f) ? 'tabletop' : 'floor'
}

const bad = (item: Furniture, reason: string, base: number, cls: PlaceClass): Resolved => ({ item, valid: false, reason, base, cls })
/** Curtains, blinds and panels are anchored low on purpose; everything else hangs at the pointer height. */
const FIXED_ELEVATION: FurnitureKind[] = ['art-curtain', 'art-blind', 'art-panel']

export function resolvePlacement(project: Project, furniture: Furniture[], proto: Furniture, hit: Hit, rot: number, snap: boolean): Resolved {
  // The ceiling of the room under the pointer (apartment rooms may differ).
  const RC = ceilingAt(hit, project), cls = placeClass(proto)
  const base0: Furniture = { ...proto, supportId: undefined }

  if (cls === 'ceiling') {
    const item = clampInside({ ...base0, x: hit.x, y: hit.y, rotation: rot }, project)
    if (!item) return bad({ ...base0, x: hit.x, y: hit.y }, 'Does not fit in the room', RC - proto.height, cls)
    if (proto.height > RC - 20) return bad(item, `Too tall for a ${RC} cm ceiling`, RC - proto.height, cls)
    return { item, valid: true, reason: '', base: RC - proto.height, cls }
  }

  if (cls === 'wall') {
    const fixed = FIXED_ELEVATION.includes(proto.kind)
    const elev = hit.surface === 'wall' && !fixed ? Math.max(0, Math.min(RC - proto.height, hit.h - proto.height / 2)) : (proto.elevation ?? 0)
    const placed = mountNearest({ ...base0, mount: 'wall', elevation: elev }, project, { x: hit.x, y: hit.y })
    if (!placed) return bad({ ...base0, x: hit.x, y: hit.y }, `Needs a solid wall at least ${Math.round(proto.width)} cm wide`, elev, cls)
    const ignore = proto.kind === 'art-curtain' || proto.kind === 'art-blind' ? ['Covers a door or window on this wall'] : []
    const issue = warnings(placed, furniture, project).find(w => !ignore.includes(w))
    if (issue) return bad(placed, issue, placed.elevation ?? 0, cls)
    const e0 = placed.elevation ?? 0, e1 = e0 + placed.height
    const clash = furniture.find(o => o.id !== placed.id && o.mount === 'wall' && (o.edge || placed.edge ? o.edge === placed.edge : o.wall === placed.wall) && Math.abs((o.along ?? 0) - (placed.along ?? 0)) < (o.width + placed.width) / 2 - 1
      && (o.elevation ?? 0) < e1 && e0 < (o.elevation ?? 0) + o.height && !FIXED_ELEVATION.includes(o.kind) && !FIXED_ELEVATION.includes(placed.kind))
    if (clash) return bad(placed, `Overlaps ${clash.name} on this wall`, e0, cls)
    // Never hang something behind or inside a wardrobe, shelf or other furniture standing at this wall.
    if (proto.kind !== 'art-curtain' && proto.kind !== 'art-blind') {
      const blocker = furniture.find(o => o.id !== placed.id && o.mount !== 'wall' && !isArtKind(o.kind) && !isCeilingKind(o.kind) && o.kind !== 'rug' && !o.supportId
        && (o.lift ?? 0) < e1 && e0 < (o.lift ?? 0) + o.height && overlaps(placed, o, 2))
      if (blocker) return bad(placed, `${blocker.name.replace(/ · .*/, '')} is in front of this wall spot`, e0, cls)
    }
    return { item: placed, valid: true, reason: '', base: e0, cls }
  }

  if (cls === 'tabletop' && hit.surface === 'top' && hit.supportId) {
    const host = furniture.find(f => f.id === hit.supportId)
    if (host) {
      const r = rot + host.rotation
      let found: { item: Furniture; sup: Furniture } | null = null
      // Pull the item toward the middle of the surface until all of it rests on it (edge clamp).
      for (let i = 0; i <= 14 && !found; i++) {
        const k = i / 14
        const cand: Furniture = { ...base0, x: hit.x + (host.x - hit.x) * k, y: hit.y + (host.y - hit.y) * k, rotation: r }
        const sup = findSupport(cand, furniture)
        if (sup && canSupport(cand, sup)) found = { item: sup.kind === 'tv-stand' ? cand : { ...cand }, sup }
      }
      if (found) {
        const { item, sup } = found
        const placed: Furniture = { ...item, supportId: sup.id, rotation: proto.kind === 'tv-stand' ? sup.rotation + 180 + rot : item.rotation }
        const top = topOf(sup)
        if (top + placed.height > RC) return bad(placed, 'Too tall to fit under the ceiling here', top, cls)
        const other = furniture.find(o => o.id !== placed.id && o.supportId === sup.id && overlaps(placed, o))
        if (other) return bad(placed, `${other.name} is already there`, top, cls)
        return { item: placed, valid: true, reason: '', base: top, cls }
      }
      return bad({ ...base0, x: hit.x, y: hit.y, rotation: r }, 'Does not fit on this surface', topOf(host), cls)
    }
  }

  // Floor (also: tabletop items dropped on the floor, which is allowed when the spot is free).
  if (proto.height > RC && !isMirrorKind(proto.kind) && !isOutdoor(proto)) return bad({ ...base0, x: hit.x, y: hit.y }, `Taller than the ${RC} cm ceiling`, 0, cls)
  let item = clampInside({ ...base0, x: hit.x, y: hit.y, rotation: rot }, project)
  if (!item) return bad({ ...base0, x: hit.x, y: hit.y, rotation: rot }, 'Does not fit in the room', 0, cls)
  if (snap) { const s = snapToWalls(item, project); item = clampInside(s, project) ?? item }
  if (!inside(item, project)) return bad(item, 'Part of this item is outside the room', 0, cls)
  if (collides(item, furniture)) return bad(item, 'Overlaps another furniture item', 0, cls)
  if (item.kind !== 'rug' && !isOutdoor(item) && doorBlocked(item, project)) return bad(item, 'Blocks the door swing', 0, cls)
  return { item, valid: true, reason: '', base: 0, cls }
}
const isOutdoor = (f: Furniture) => ['outdoor-sofa', 'garden-chair', 'outdoor-table', 'lounger', 'planter'].includes(f.kind)
