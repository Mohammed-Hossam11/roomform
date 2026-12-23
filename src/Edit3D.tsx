/**
 * Direct manipulation in the 3D view. Everything here is a thin layer over the
 * same placement rules the 2D plan uses (`dragMove.ts` -> `geometry.ts`), so a
 * 3D drag, a 2D drag and the exact-size dialog can never disagree.
 *
 * - Pointer Events only (mouse, pen and touch behave identically).
 * - While an item is being dragged OrbitControls is disabled, so the camera
 *   never rotates underneath the furniture.
 * - The pointer ray is intersected with a horizontal plane through the point
 *   that was grabbed, and the grab offset is kept, so the item never jumps.
 */
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import * as THREE from 'three'
import type { Furniture, Project, WallName } from './model'
import { isArtKind, isCeilingKind } from './fixtures'
import { ceilingAt, isCircular, topOf } from './geometry'
import { isApartment } from './apartment/walls'
import { groupOf, unionBounds } from './sofa'
import { moveTo, resizeStart, resizeTo, type ResizeStart } from './dragMove'

export type Edit3D = {
  enabled: boolean
  selectedId: string | null
  mode: 'move' | 'resize'
  snap: boolean
  coarse: boolean
  pickedWall: WallName | null
  onSelect: (id: string | null) => void
  onPickItem: (id: string) => void
  onMove: (item: Furniture) => void
  onMoveMany: (items: Furniture[]) => void
  onCommit: () => void
  onPickWall: (wall: WallName | null) => void
}
export type EditApi = {
  begin: (e: ThreeEvent<PointerEvent>, item: Furniture) => void
  beginResize: (e: ThreeEvent<PointerEvent>, item: Furniture, sx: number, sy: number) => void
}
const m = (cm: number) => cm / 100

/** Height of an item's lowest point above the floor, in metres. */
export function baseY(item: Furniture, supportCm: number, ceilingM: number): number {
  if (isCeilingKind(item.kind)) return Math.max(0, ceilingM - m(item.height))
  if (isArtKind(item.kind)) return m(item.elevation ?? 0)
  if (item.kind === 'part') return m((item.lift ?? 0) + supportCm)
  return m(supportCm)
}

type Drag = { type: 'move' | 'resize'; id: string; dx: number; dy: number; y: number; x0: number; y0: number; started: boolean; committed: boolean; rs?: ResizeStart }

/** Lives inside <Canvas>: exposes `begin`/`beginResize` through `apiRef`. */
export function EditorBridge({ edit, project, furniture, apiRef }: { edit: Edit3D; project: Project; furniture: Furniture[]; apiRef: MutableRefObject<EditApi | null> }) {
  const { camera, gl, controls } = useThree() as unknown as { camera: THREE.Camera; gl: THREE.WebGLRenderer; controls: { enabled: boolean } | null }
  const latest = useRef({ edit, project, furniture }); latest.current = { edit, project, furniture }
  const drag = useRef<Drag | null>(null)
  const tools = useMemo(() => ({ ray: new THREE.Raycaster(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit: new THREE.Vector3(), ndc: new THREE.Vector2() }), [])
  const toPlan = (cx: number, cy: number, y: number) => {
    const r = gl.domElement.getBoundingClientRect()
    tools.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1)
    tools.ray.setFromCamera(tools.ndc, camera)
    tools.plane.constant = -y
    if (!tools.ray.ray.intersectPlane(tools.plane, tools.hit)) return null
    const { room } = latest.current.project
    // A grazing ray at the horizon: ignore instead of flinging the item. Big apartments are viewed from further away.
    const reach = isApartment(latest.current.project) ? Math.max(30, Math.max(room.width, room.depth) / 25) : 30
    if (tools.hit.distanceTo(camera.position) > reach) return null
    return { x: tools.hit.x * 100 + room.width / 2, y: tools.hit.z * 100 + room.depth / 2 }
  }
  const stop = useRef<() => void>(() => {})
  const attach = (d: Drag) => {
    drag.current = d
    if (controls) controls.enabled = false
    const move = (ev: PointerEvent) => {
      const cur = drag.current; if (!cur) return
      if (!cur.started) { if (Math.hypot(ev.clientX - cur.x0, ev.clientY - cur.y0) < 4) return; cur.started = true }
      const { project: p, furniture: all, edit: ed } = latest.current
      const item = all.find(f => f.id === cur.id); if (!item) return
      const pt = toPlan(ev.clientX, ev.clientY, cur.y); if (!pt) return
      const commit = () => { if (!cur.committed) { ed.onCommit(); cur.committed = true } }
      if (cur.type === 'move') {
        const res = moveTo(item, groupOf(item, all), all, p, { x: pt.x + cur.dx, y: pt.y + cur.dy }, ed.snap)
        if (!res) return
        commit(); if (res.length > 1) ed.onMoveMany(res); else ed.onMove(res[0])
      } else if (cur.rs) {
        const next = resizeTo(cur.rs, item, p, pt, ed.snap, isCircular(item))
        if (!next) return
        commit(); ed.onMove(next)
      }
    }
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
      drag.current = null; if (controls) controls.enabled = true; stop.current = () => {}
    }
    stop.current = end
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
  }
  useEffect(() => () => stop.current(), [])
  apiRef.current = {
    begin: (e, item) => {
      const pt = toPlan(e.nativeEvent.clientX, e.nativeEvent.clientY, e.point.y); if (!pt) return
      attach({ type: 'move', id: item.id, dx: item.x - pt.x, dy: item.y - pt.y, y: e.point.y, x0: e.nativeEvent.clientX, y0: e.nativeEvent.clientY, started: false, committed: false })
    },
    beginResize: (e, item, sx, sy) => {
      attach({ type: 'resize', id: item.id, dx: 0, dy: 0, y: Math.max(.02, e.point.y), x0: e.nativeEvent.clientX, y0: e.nativeEvent.clientY, started: false, committed: false, rs: resizeStart(item, sx, sy) })
    },
  }
  return null
}

const LINE = '#ff7a1a', GROUP_LINE = '#ffb36b'
function Outline({ w, h, d, color, y }: { w: number; h: number; d: number; color: string; y: number }) {
  const geo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), [w, h, d])
  useEffect(() => () => geo.dispose(), [geo])
  return <lineSegments geometry={geo} position={[0, y + h / 2, 0]} renderOrder={20}><lineBasicMaterial color={color} depthTest={false} transparent opacity={.95} /></lineSegments>
}

/** Orange outline of the selection (+ a paler one around its group) and, in Resize mode, four corner handles. */
export function Selection3D({ edit, project, furniture, ceilingM, apiRef }: { edit: Edit3D; project: Project; furniture: Furniture[]; ceilingM: number; apiRef: MutableRefObject<EditApi | null> }) {
  const sel = furniture.find(f => f.id === edit.selectedId)
  const pulse = useRef<THREE.Group>(null)
  useFrame(({ clock }) => { if (pulse.current) pulse.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * .004) })
  if (!edit.enabled || !sel) return null
  const members = groupOf(sel, furniture)
  const supportOf = (f: Furniture) => topOf(furniture.find(o => o.id === f.supportId) ?? { height: 0 } as Furniture)
  const W = project.room.width, D = project.room.depth
  const ceilingOf = (f: Furniture) => isApartment(project) ? ceilingAt(f, project) / 100 : ceilingM
  const at = (f: Furniture) => [m(f.x - W / 2), 0, m(f.y - D / 2)] as [number, number, number]
  const box = (f: Furniture, color: string) => {
    const circ = isCircular(f)
    const y = baseY(f, supportOf(f), ceilingOf(f))
    return <group key={f.id} position={at(f)} rotation={[0, -f.rotation * Math.PI / 180, 0]}>
      <Outline w={m(f.width)} h={Math.max(.02, circ ? .02 : m(f.height))} d={m(f.depth)} y={y} color={color} />
    </group>
  }
  const whole = members.length > 1 && !!sel.part && sel.id === members[0].id // the group itself is selected, not one of its parts
  const resizable = edit.mode === 'resize' && members.length === 1 && sel.mount !== 'wall' && !isCeilingKind(sel.kind) && !isArtKind(sel.kind)
  const r = edit.coarse ? .11 : .07
  return <group>
    {!whole && <group ref={pulse}>{box(sel, LINE)}</group>}
    {members.length > 1 && (() => {
      const u = unionBounds(members), top = Math.max(...members.map(f => baseY(f, supportOf(f), ceilingOf(f)) + m(f.height)))
      return <group position={[m((u.minX + u.maxX) / 2 - W / 2), 0, m((u.minY + u.maxY) / 2 - D / 2)]}><Outline w={m(u.maxX - u.minX)} h={top} d={m(u.maxY - u.minY)} y={0} color={whole ? LINE : GROUP_LINE} /></group>
    })()}
    {resizable && <group position={at(sel)} rotation={[0, -sel.rotation * Math.PI / 180, 0]}>
      {([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sy]) =>
        <mesh key={`${sx}${sy}`} position={[sx * m(sel.width) / 2, baseY(sel, supportOf(sel), ceilingOf(sel)) + .04, sy * m(sel.depth) / 2]} renderOrder={30}
          onPointerDown={e => { e.stopPropagation(); apiRef.current?.beginResize(e, sel, sx, sy) }}>
          <sphereGeometry args={[r, 16, 12]} /><meshBasicMaterial color="#ffffff" depthTest={false} />
          <mesh scale={.62}><sphereGeometry args={[r, 12, 10]} /><meshBasicMaterial color={LINE} depthTest={false} /></mesh>
        </mesh>)}
    </group>}
  </group>
}
