/** Per-room tint and name + area labels on the Draft canvas. Never takes pointer events: the canvas hit-tests the labels. */
import type { DetectedRoom } from '../apartment/detect'
import { interiorPoint } from '../apartment/walls'
import { polygonArea } from './geom'
import type { Point } from './model'
import type { Placed } from './dimsLayout'

type Tx = (p: Point) => Point
/** Canvas-relative box, by its centre. */
export type Box = { x: number; y: number; w: number; h: number }
export type RoomName = { id: string; name: string; area: string; x: number; y: number; w: number; h: number }
const HUES = [192, 32, 265, 140, 340, 55, 220, 100]

/** Starts inside the room and steps aside from measurement labels and other room names. */
export function labelRooms(rooms: DetectedRoom[], tx: Tx, size: { w: number; h: number }, dims: Placed[], panels: Box[] = []): RoomName[] {
  const taken = [...panels, ...dims.map(d => ({ x: d.x, y: d.y, w: d.rot ? 26 : d.w, h: d.rot ? d.w : 26 }))]
  return rooms.map(r => {
    const name = r.name.length > 24 ? r.name.slice(0, 23) + '…' : r.name, area = `${(polygonArea(r.pts) / 10000).toFixed(2)} m²`
    const w = Math.max(56, Math.max(Array.from(name).length * 8, area.length * 6.5) + 14), h = 40
    const c = tx(interiorPoint(r.pts))
    const free = [[0, 0], [0, -34], [0, 34], [0, -68], [0, 68], [-70, 0], [70, 0], [0, -110], [0, 110], [-140, 0], [140, 0]].map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy }))
      .find(q => q.x > w / 2 && q.x < size.w - w / 2 && q.y > h / 2 && q.y < size.h - h / 2 && !taken.some(o => Math.abs(o.x - q.x) < (o.w + w) / 2 && Math.abs(o.y - q.y) < (o.h + h) / 2)) ?? c
    taken.push({ ...free, w, h })
    return { id: r.entity, name, area, x: free.x, y: free.y, w, h }
  })
}

export function RoomFills({ rooms, picked, tx }: { rooms: DetectedRoom[]; picked: string | null; tx: Tx }) {
  return <g pointerEvents="none">{rooms.map((r, i) => {
    const on = r.entity === picked, hue = HUES[i % HUES.length]
    return <polygon key={r.entity} data-room={r.entity} data-picked={on ? 1 : 0} points={r.pts.map(p => { const q = tx(p); return `${q.x.toFixed(2)},${q.y.toFixed(2)}` }).join(' ')}
      fill={`hsla(${hue},70%,60%,${on ? .2 : .08})`} stroke={on ? '#39D9FF' : `hsla(${hue},70%,65%,.45)`} strokeWidth={on ? 9 : 5} strokeOpacity={on ? .55 : .6} strokeLinejoin="round" />
  })}</g>
}

export function RoomNames({ names, picked }: { names: RoomName[]; picked: string | null }) {
  return <g className="rf-object-labels" aria-label="Room names">{names.map(n => <g key={n.id} data-room-label={n.id} textAnchor="middle" style={{ unicodeBidi: 'plaintext' }}>
    <text x={n.x} y={n.y - 4} fill={n.id === picked ? '#39D9FF' : undefined} style={{ fontSize: 14, fontWeight: 750 }}>{n.name}</text>
    <text x={n.x} y={n.y + 13} style={{ fontSize: 11.5, fontWeight: 500, opacity: .85 }}>{n.area}</text>
  </g>)}</g>
}
