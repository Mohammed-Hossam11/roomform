/**
 * Shared "where does this item go when the pointer is at (x, y)?" rules, used
 * by the 3D editor so it follows exactly the same placement rules as the 2D plan
 * (walls, groups, snapping). All coordinates are plan centimetres.
 */
import type { Furniture, Project } from './model'
import { clampInside, inside, interior, mountNearest, snapToWalls } from './geometry'
import { clampGroup, magnetSnap, resizeModule, roomLimits, translate, unionBounds } from './sofa'
import { isApartment } from './apartment/walls'

export type Pt = { x: number; y: number }

/** New positions for a drag. `members` is the whole group (or just `item`). */
export function moveTo(item: Furniture, members: Furniture[], all: Furniture[], project: Project, target: Pt, snap: boolean): Furniture[] | null {
  if (members.length > 1) {
    let tx = target.x, ty = target.y
    if (snap) { tx = Math.round(tx / 5) * 5; ty = Math.round(ty / 5) * 5 }
    let moved = translate(members, tx - item.x, ty - item.y)
    if (snap) {
      const u = unionBounds(moved), r = roomLimits(moved, project) ?? interior(project), th = 12
      const sx = Math.abs(u.minX - r.left) < th ? r.left - u.minX : Math.abs(r.right - u.maxX) < th ? r.right - u.maxX : 0
      const sy = Math.abs(u.minY - r.top) < th ? r.top - u.minY : Math.abs(r.bottom - u.maxY) < th ? r.bottom - u.maxY : 0
      moved = translate(moved, sx, sy)
    }
    const fitted = clampGroup(moved, project)
    // In an apartment a group never drags through a wall.
    if (fitted && isApartment(project) && !fitted.every(f => inside(f, project))) return null
    return fitted && fitted.some((f, i) => f.x !== members[i].x || f.y !== members[i].y) ? fitted : null
  }
  if (item.mount === 'wall') {
    const next = mountNearest(item, project, target)
    if (!next || (next.x === item.x && next.y === item.y)) return null
    return [snap ? mountNearest({ ...next, along: Math.round((next.along ?? 0) / 5) * 5 }, project, { x: next.x, y: next.y }) ?? next : next]
  }
  let next: Furniture = { ...item, x: target.x, y: target.y }
  if (snap) {
    next.x = Math.round(next.x / 5) * 5; next.y = Math.round(next.y / 5) * 5
    if (item.kind === 'wardrobe-lux' || item.kind === 'haven') {
      const res = magnetSnap({ ...item, x: target.x, y: target.y }, all.filter(f => f.id !== item.id && f.kind === item.kind))
      if (res.guides.length) next = res.item
    }
    next = snapToWalls(next, project)
  }
  const fitted = clampInside(next, project)
  return fitted && (fitted.x !== item.x || fitted.y !== item.y) ? [fitted] : null
}

const rot = (x: number, y: number, deg: number) => { const a = deg * Math.PI / 180; return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) } }
export type ResizeStart = { original: Furniture; sx: number; sy: number; anchor: Pt }
export function resizeStart(item: Furniture, sx: number, sy: number): ResizeStart {
  const o = rot(-sx * item.width / 2, -sy * item.depth / 2, item.rotation)
  return { original: item, sx, sy, anchor: { x: item.x + o.x, y: item.y + o.y } }
}
/** Dragging a corner handle: the opposite corner stays put and the item stops at the walls. */
export function resizeTo(rs: ResizeStart, item: Furniture, project: Project, pt: Pt, snap: boolean, circular: boolean): Furniture | null {
  const { original, sx, sy, anchor } = rs
  const local = rot(pt.x - anchor.x, pt.y - anchor.y, -original.rotation)
  let tw = Math.max(10, sx * local.x), td = Math.max(10, sy * local.y)
  if (snap) { tw = Math.round(tw); td = Math.round(td) }
  if (circular) tw = td = Math.min(tw, td)
  const make = (w: number, d: number): Furniture => { const c = rot(sx * w / 2, sy * d / 2, original.rotation); return { ...resizeModule(item, w, d), x: anchor.x + c.x, y: anchor.y + c.y } }
  let next = make(tw, td)
  if (!inside(next, project)) {
    let lo = 0, hi = 1
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (inside(make(original.width + (tw - original.width) * mid, original.depth + (td - original.depth) * mid), project)) lo = mid; else hi = mid }
    next = make(original.width + (tw - original.width) * lo, original.depth + (td - original.depth) * lo)
  }
  return inside(next, project) ? next : null
}
