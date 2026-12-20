/** Draft -> RoomForm room. Only a confirmed rectangular room converts; everything else stays in Draft with an explanation. */
import type { Door, Furniture, WindowSpec, WallName } from '../model'
import { newDoor, newWindow, newFurniture, ROOM_LIMITS, uid } from '../model'
import { byId, corners, outlineOf, type Doc, type Entity, type Rect } from './model'

export type RoomPlan = { room: Rect; name: string; width: number; depth: number; doors: Door[]; windows: WindowSpec[]; furniture: Furniture[]; skipped: string[] }
export type Convertible = { ok: true; plan: RoomPlan } | { ok: false; reason: string }
const wallName = (s: string): WallName => s as WallName
/** Explains why a room cannot be converted, or builds the plan. `roomId` defaults to the largest room-role rectangle. */
export function planRoom(doc: Doc, roomId?: string): Convertible {
  const rooms = doc.entities.filter(e => e.role === 'room' && outlineOf(e))
  if (!rooms.length) return { ok: false, reason: 'Mark a closed shape as a Room first.' }
  const target = (roomId ? byId(doc, roomId) : [...rooms].sort((a, b) => area(b) - area(a))[0]) as Entity | undefined
  if (!target) return { ok: false, reason: 'That room no longer exists.' }
  if (target.kind !== 'rect') return { ok: false, reason: `${target.name} is not a rectangle. RoomForm rooms are rectangular today, so ${target.name} stays in Draft with its exact outline. Nothing was converted or approximated.` }
  if (target.rot % 90 !== 0) return { ok: false, reason: `${target.name} is rotated ${target.rot}°. Straighten it first (Rotate 0°).` }
  const [w, d] = target.rot % 180 === 0 ? [target.w, target.d] : [target.d, target.w]
  if (w < ROOM_LIMITS.min || w > ROOM_LIMITS.max || d < ROOM_LIMITS.min || d > ROOM_LIMITS.max) return { ok: false, reason: `RoomForm rooms are ${ROOM_LIMITS.min / 100} to ${ROOM_LIMITS.max / 100} m on each side.` }
  const skipped: string[] = [], doors: Door[] = [], windows: WindowSpec[] = [], furniture: Furniture[] = []
  const origin = corners(target).reduce((m, p) => ({ x: Math.min(m.x, p.x), y: Math.min(m.y, p.y) }), { x: Infinity, y: Infinity })
  for (const e of doc.entities) {
    if ((e.kind === 'door' || e.kind === 'window') && e.host === target.id && typeof e.side === 'string') {
      if (target.rot === 0) {
        if (e.kind === 'door') doors.push(newDoor({ id: uid(), wall: wallName(e.side), start: e.offset, width: e.width, height: e.height, hinge: e.hinge, swing: e.swing, kind: e.sliding ? 'sliding' : 'hinged' }))
        else windows.push(newWindow({ id: uid(), wall: wallName(e.side), start: e.offset, width: e.width, sill: e.sill, height: e.height }))
      } else skipped.push(`${e.name} (room is rotated)`)
    } else if ((e.kind === 'rect' || e.kind === 'wardrobe') && e.role === 'furniture' && e.id !== target.id) {
      const pts = corners(e), cx = pts.reduce((s, p) => s + p.x, 0) / 4 - origin.x, cy = pts.reduce((s, p) => s + p.y, 0) / 4 - origin.y
      if (cx < 0 || cy < 0 || cx > w || cy > d) { skipped.push(`${e.name} (outside the room)`); continue }
      const kind = e.kind === 'wardrobe' ? 'wardrobe' : 'shelf'
      const f = newFurniture(kind, Math.round(cx * 10) / 10, Math.round(cy * 10) / 10)
      // Only the measured box is carried over: the exact size, position and heading. The look stays a plain box of the right kind.
      Object.assign(f, { name: e.name, width: e.w, depth: e.d, height: e.kind === 'wardrobe' ? e.h : (e.h ?? 80), rotation: ((e.rot - target.rot) % 360 + 360) % 360 })
      furniture.push(f)
    } else if (e.role === 'furniture' && e.id !== target.id) skipped.push(`${e.name} (${e.kind} cannot be converted to furniture)`)
  }
  return { ok: true, plan: { room: target, name: target.name === 'Room' || !target.name ? doc.name : target.name, width: w, depth: d, doors, windows, furniture, skipped } }
}
const area = (e: Entity) => { const o = outlineOf(e); return o ? Math.abs(o.reduce((s, a, i) => { const b = o[(i + 1) % o.length]; return s + a.x * b.y - b.x * a.y }, 0)) / 2 : 0 }
