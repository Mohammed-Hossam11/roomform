/**
 * 3D placement preview ("hologram") used for library drag & drop and the mobile "Place in 3D" flow.
 *
 * - A pointer ray is intersected analytically with the floor, the four walls, the ceiling and the top of
 *   every piece of furniture the item could rest on (no scene raycast, so it is cheap and never hits the ghost).
 * - `resolvePlacement` (placement.ts) turns that hit into the exact final position, orientation and support.
 * - The preview group is moved imperatively from pointer events (no React re-render per move).
 * - Releasing the pointer (drag) or confirming (tap mode) hands the same resolved item back to the app.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import type { Furniture, Project } from './model'
import { isMirrorKind } from './model'
import { isEligibleSupport, topOf } from './geometry'
import { isComplexKind, placeClass, resolvePlacement, type Hit, type Resolved } from './placement'

export type PlacementSession = { proto: Furniture; tap: boolean; presetId?: string }
export type PlacementProps = {
  session: PlacementSession
  rotation: number
  confirmTick: number
  snap: boolean
  onDrop: (r: Resolved) => void
  onCancel: () => void
  onStatus: (s: { valid: boolean; reason: string }) => void
}

const OK = new THREE.Color('#3fe0e8'), OK_LINE = new THREE.Color('#c4fbff'), BAD = new THREE.Color('#ff5b5b'), BAD_LINE = new THREE.Color('#ffc2c2')
const HOLO = new THREE.MeshBasicMaterial({ color: OK, transparent: true, opacity: .3, depthWrite: false, side: THREE.DoubleSide })
const HOLO_LINE = new THREE.LineBasicMaterial({ color: OK_LINE, transparent: true, opacity: .9 })
const MARK = new THREE.MeshBasicMaterial({ color: OK, transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide })
const GUIDE = new THREE.LineBasicMaterial({ color: OK_LINE, transparent: true, opacity: .85 })
const BOX = new THREE.BoxGeometry(1, 1, 1)
const PLANE = new THREE.PlaneGeometry(1, 1)
const VLINE = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0)])
const edgeCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>()
const edgesOf = (g: THREE.BufferGeometry) => { let e = edgeCache.get(g); if (!e) { e = new THREE.EdgesGeometry(g, 28); edgeCache.set(g, e) } return e }
const setValid = (ok: boolean) => { HOLO.color.copy(ok ? OK : BAD); MARK.color.copy(ok ? OK : BAD); HOLO_LINE.color.copy(ok ? OK_LINE : BAD_LINE); GUIDE.color.copy(ok ? OK_LINE : BAD_LINE) }
const m = (cm: number) => cm / 100

export default function Placement3D({ placement, project, furniture, ceilingM, render }: { placement: PlacementProps; project: Project; furniture: Furniture[]; ceilingM: number; render: (item: Furniture) => ReactNode }) {
  const { camera, gl, controls } = useThree() as unknown as { camera: THREE.Camera; gl: THREE.WebGLRenderer; controls: { enabled: boolean } | null }
  const { session } = placement, proto = session.proto
  const W = project.room.width, D = project.room.depth
  const cls = placeClass(proto)
  const proxy = isMirrorKind(proto.kind) || isComplexKind(proto.kind)
  const wrap = useRef<THREE.Group>(null), body = useRef<THREE.Group>(null), rect = useRef<THREE.Mesh>(null), guide = useRef<THREE.LineSegments>(null)
  const latest = useRef({ placement, project, furniture, proto, cls }); latest.current = { placement, project, furniture, proto, cls }
  const last = useRef<Resolved | null>(null), lastHit = useRef<Hit | null>(null), lastStatus = useRef('')
  const tools = useMemo(() => ({ ray: new THREE.Raycaster(), ndc: new THREE.Vector2() }), [])

  // The ghost is drawn at the room centre with no rotation: the wrapper carries position, rotation and height.
  const ghost = useMemo<Furniture>(() => ({ ...proto, x: W / 2, y: D / 2, rotation: 0, supportId: undefined, lift: 0, elevation: cls === 'wall' ? 0 : proto.elevation }), [proto, W, D, cls])

  /** Nearest hit of the pointer ray with the surfaces this kind of item may be placed on. */
  const pick = (cx: number, cy: number): Hit | null => {
    const { furniture: all, proto: pr, cls: c, project: pj } = latest.current
    const r = gl.domElement.getBoundingClientRect()
    tools.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1)
    tools.ray.setFromCamera(tools.ndc, camera)
    const o = tools.ray.ray.origin, d = tools.ray.ray.direction
    const wm = pj.room.width / 100, dm = pj.room.depth / 100, hm = pj.room.ceiling / 100
    const cands: (Hit & { t: number })[] = []
    const mk = (t: number, surface: Hit['surface'], supportId?: string) => {
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t
      cands.push({ t, surface, supportId, x: px * 100 + pj.room.width / 2, y: pz * 100 + pj.room.depth / 2, h: py * 100 })
    }
    if (d.y < -1e-6) { const t = -o.y / d.y; if (t > 0) mk(t, 'floor') }
    if (d.y > 1e-6) { const t = (hm - o.y) / d.y; if (t > 0) { const px = o.x + d.x * t, pz = o.z + d.z * t; if (Math.abs(px) <= wm / 2 + .05 && Math.abs(pz) <= dm / 2 + .05) mk(t, 'ceiling') } }
    for (const [axis, half, other] of [['x', wm / 2, dm / 2], ['z', dm / 2, wm / 2]] as const) {
      const dv = axis === 'x' ? d.x : d.z, ov = axis === 'x' ? o.x : o.z
      if (Math.abs(dv) < 1e-6) continue
      for (const s of [-1, 1]) {
        const t = (s * half - ov) / dv; if (t <= 0) continue
        const py = o.y + d.y * t, ot = axis === 'x' ? o.z + d.z * t : o.x + d.x * t
        if (py >= -.01 && py <= hm + .01 && Math.abs(ot) <= other + .05) mk(t, 'wall')
      }
    }
    if (c === 'tabletop' && d.y < -1e-6) {
      for (const f of all) {
        if (!isEligibleSupport(pr, f) || topOf(f) <= 0 || topOf(f) + pr.height > pj.room.ceiling) continue
        const y = m(topOf(f)), t = (y - o.y) / d.y; if (t <= 0) continue
        const px = (o.x + d.x * t) * 100 + pj.room.width / 2, py = (o.z + d.z * t) * 100 + pj.room.depth / 2
        const a = -f.rotation * Math.PI / 180, dx = px - f.x, dy = py - f.y, lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a)
        const circ = f.kind === 'halo-table' || (f.kind === 'rug' && f.rugShape === 'circle')
        if (circ ? Math.hypot(lx, ly) <= Math.min(f.width, f.depth) / 2 : Math.abs(lx) <= f.width / 2 && Math.abs(ly) <= f.depth / 2) mk(t, 'top', f.id)
      }
    }
    const nearest = (pred: (h: Hit) => boolean) => cands.filter(pred).sort((a, b) => a.t - b.t)[0]
    const floorOrWall = nearest(h => h.surface === 'floor' || h.surface === 'wall' || h.surface === 'ceiling')
    let hit: Hit | undefined
    if (c === 'tabletop') hit = nearest(h => h.surface === 'top') ?? nearest(h => h.surface === 'floor') ?? floorOrWall
    else if (c === 'wall') hit = nearest(h => h.surface === 'wall') ?? nearest(h => h.surface === 'floor') ?? floorOrWall
    else if (c === 'ceiling') hit = nearest(h => h.surface === 'ceiling') ?? nearest(h => h.surface === 'floor') ?? floorOrWall
    else hit = nearest(h => h.surface === 'floor' || h.surface === 'wall') ?? floorOrWall
    if (!hit) return null
    // A floor item aimed at a wall or the ceiling stands on the floor right at that spot.
    return c === 'floor' || c === 'tabletop' ? { ...hit, h: hit.surface === 'top' ? hit.h : 0, surface: hit.surface === 'top' ? 'top' : 'floor' } : hit
  }

  const apply = (hit: Hit) => {
    const { placement: pl, project: pj, furniture: all, proto: pr } = latest.current
    lastHit.current = hit
    const res = resolvePlacement(pj, all, pr, hit, pl.rotation, pl.snap)
    last.current = res
    const g = wrap.current; if (!g) return
    const it = res.item
    g.visible = true
    g.position.set(m(it.x - pj.room.width / 2), m(res.cls === 'ceiling' ? 0 : res.base), m(it.y - pj.room.depth / 2))
    g.rotation.y = -it.rotation * Math.PI / 180
    setValid(res.valid)
    const r = rect.current, gd = guide.current
    if (r) { r.visible = res.cls !== 'wall'; r.scale.set(m(it.width), m(it.depth), 1); r.position.y = res.cls === 'ceiling' ? .006 : .004; if (res.cls === 'ceiling') r.position.y = .006 - 0 }
    if (gd) {
      if (res.cls === 'wall') { gd.visible = res.base > 0; gd.position.set(0, -m(res.base), -m(it.depth) / 2); gd.scale.y = m(res.base) }
      else if (res.cls === 'ceiling') { gd.visible = true; gd.position.set(0, 0, 0); gd.scale.y = m(pj.room.ceiling - it.height) }
      else gd.visible = false
    }
    const key = `${res.valid}|${res.reason}`
    if (key !== lastStatus.current) { lastStatus.current = key; pl.onStatus({ valid: res.valid, reason: res.reason }) }
  }

  // Ghost look: every mesh of the real model is re-skinned with the shared hologram material plus bright edges.
  useLayoutEffect(() => {
    const root = body.current; if (!root) return
    const added: THREE.Object3D[] = []
    root.traverse(o => {
      const mesh = o as THREE.Mesh
      if ((o as THREE.Light).isLight) { o.visible = false; return }
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh && false) return
      mesh.material = HOLO; mesh.castShadow = false; mesh.receiveShadow = false; mesh.raycast = () => {}; mesh.renderOrder = 10
      if (!(mesh as THREE.InstancedMesh).isInstancedMesh) {
        const l = new THREE.LineSegments(edgesOf(mesh.geometry), HOLO_LINE); l.raycast = () => {}; l.renderOrder = 11
        mesh.add(l); added.push(l)
      }
    })
    return () => { added.forEach(l => l.parent?.remove(l)) }
  }, [ghost, proxy])

  useFrame(({ clock }) => { HOLO.opacity = .27 + .08 * Math.sin(clock.elapsedTime * 3.2); MARK.opacity = .16 + .08 * Math.sin(clock.elapsedTime * 3.2 + 1) })

  // Keep the camera still while placing; start a tap-mode preview in front of the viewer.
  useEffect(() => {
    const prev = controls?.enabled; if (controls) controls.enabled = false
    if (session.tap) { const r = gl.domElement.getBoundingClientRect(); const h = pick(r.left + r.width / 2, r.top + r.height * .62); if (h) apply(h) }
    return () => { if (controls) controls.enabled = prev ?? true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.proto.id])

  useEffect(() => { if (lastHit.current) apply(lastHit.current) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [placement.rotation, placement.snap])
  const tick = useRef(placement.confirmTick)
  useEffect(() => { if (tick.current === placement.confirmTick) return; tick.current = placement.confirmTick; if (last.current) placement.onDrop(last.current); else placement.onCancel() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [placement.confirmTick])

  useEffect(() => {
    const el = gl.domElement
    const over = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom }
    let down: { x: number; y: number; moved: boolean } | null = null
    const move = (e: PointerEvent) => {
      const { placement: pl } = latest.current
      if (!pl.session.tap && e.pointerType === 'mouse' && e.buttons === 0) { pl.onCancel(); return } // button already released
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.moved = true
      if (pl.session.tap && e.pointerType !== 'mouse' && !down) return // touch preview follows the finger while it is on the canvas
      if (!over(e)) { if (!pl.session.tap) { const g = wrap.current; if (g) g.visible = false; last.current = null; lastHit.current = null; if (lastStatus.current !== 'out') { lastStatus.current = 'out'; pl.onStatus({ valid: false, reason: 'Move the item over the room' }) } } return }
      const h = pick(e.clientX, e.clientY); if (h) apply(h)
    }
    const downH = (e: PointerEvent) => { if (!latest.current.placement.session.tap || e.target !== el) return; down = { x: e.clientX, y: e.clientY, moved: false }; const h = pick(e.clientX, e.clientY); if (h) apply(h) }
    const up = (e: PointerEvent) => {
      const { placement: pl } = latest.current
      if (!pl.session.tap) { if (over(e) && last.current) pl.onDrop(last.current); else pl.onCancel(); return }
      const was = down; down = null
      if (was && !was.moved && e.pointerType === 'mouse' && e.target === el && last.current) pl.onDrop(last.current) // desktop: click confirms
    }
    const cancel = () => { if (!latest.current.placement.session.tap) latest.current.placement.onCancel() }
    const key = (e: KeyboardEvent) => {
      const { placement: pl } = latest.current
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pl.onCancel() }
      else if (e.key === 'Enter' && pl.session.tap && last.current) { e.preventDefault(); pl.onDrop(last.current) }
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerdown', downH, true); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerdown', downH, true); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', key, true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, camera])

  const w = m(proto.width), d = m(proto.depth), h = m(proto.height)
  return <group ref={wrap} visible={false}>
    <group ref={body}>
      {proxy
        ? <mesh geometry={BOX} material={HOLO} scale={[w, h, d]} position={[0, (cls === 'ceiling' ? ceilingM - h / 2 : h / 2), 0]} />
        : render(ghost)}
    </group>
    <mesh ref={rect} geometry={PLANE} material={MARK} rotation={[-Math.PI / 2, 0, 0]} position={[0, .004, 0]} raycast={() => {}} renderOrder={9} />
    <lineSegments ref={guide} geometry={VLINE} material={GUIDE} visible={false} raycast={() => {}} renderOrder={12} />
  </group>
}
