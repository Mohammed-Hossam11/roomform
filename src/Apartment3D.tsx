/** A whole apartment as one scene: the shared wall graph (each wall once) plus per-room floors and
 *  ceilings that follow the drawn outlines. Wall pieces are merged into one mesh per finish. */
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { floorPresets, type Appearance, type Project } from './model'
import { PlanPrism, surfaceShape } from './Polygon3D'
import { faceSpace, isCutWall, type ApartmentWall } from './roomSurfaces'
import { spaceLook } from './apartment/rooms'
import { spacesOf } from './apartment/walls'
import { rawWall, stageOf, surfaceTexture, worldUV, type RawSurface } from './surfaces'
import { floorCanvas, TILE_CM } from './textures'

const m = (cm: number) => cm / 100
const SKIRT = 30
/** Walls reach down to the underside of the floor slab. */
const BASE = -5
type Mesh = { key: string; raw?: RawSurface; color: string; geometry: THREE.BufferGeometry }
export type Cut = { toward: { x: number; y: number }; threshold: number }

function buildWalls(builds: ApartmentWall[], appearance: Appearance, cx: number, cy: number, cut: Cut | null): Mesh[] {
  const buckets = new Map<string, { raw?: RawSurface; color: string; position: number[]; normal: number[] }>()
  const looks = new Map<string, { key: string; raw?: RawSurface; color: string }>()
  const lookOf = (id: string) => {
    let look = looks.get(id)
    if (!look) {
      const own = spaceLook(appearance, id), raw = rawWall(own.surface)
      looks.set(id, look = { key: raw ?? own.walls, raw, color: own.walls })
    }
    return look
  }
  for (const { wall, parts } of builds) {
    const low = !!cut && isCutWall(wall, cut.toward, cut.threshold)
    for (const part of parts) {
      const bottom = part.bottom <= 0 ? BASE : part.bottom, top = low ? Math.min(part.top, SKIRT) : part.top
      if (top <= bottom) continue
      const prism = new THREE.ExtrudeGeometry(surfaceShape(part.outline, [], cx, cy), { depth: m(top - bottom), bevelEnabled: false, curveSegments: 1 })
      prism.rotateX(-Math.PI / 2).translate(0, m(bottom), 0)
      const position = prism.getAttribute('position'), normal = prism.getAttribute('normal')
      for (let i = 0; i < position.count; i += 3) {
        // Flat faces: the first vertex normal is the triangle's. World x/z are plan x/y.
        const up = Math.abs(normal.getY(i)) > .5
        const look = lookOf(up ? wall.refs[0].space : faceSpace(wall, normal.getX(i), normal.getZ(i)))
        let bucket = buckets.get(look.key)
        if (!bucket) buckets.set(look.key, bucket = { raw: look.raw, color: look.color, position: [], normal: [] })
        for (let v = i; v < i + 3; v++) {
          bucket.position.push(position.getX(v), position.getY(v), position.getZ(v))
          bucket.normal.push(normal.getX(v), normal.getY(v), normal.getZ(v))
        }
      }
      prism.dispose()
    }
  }
  return [...buckets].map(([key, b]) => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(b.position.length / 3 * 2), 2))
    if (b.raw) worldUV(geometry, b.raw, new THREE.Matrix4())
    return { key, raw: b.raw, color: b.color, geometry }
  })
}

/** One texture per distinct floor finish, shared by every room that uses it. */
function useFloorTextures(floors: Appearance['floor'][], W: number, D: number) {
  const keyOf = (f: Appearance['floor']) => `${f.material}|${f.baseColor}|${f.direction}`
  const key = [...new Set(floors.map(keyOf))].sort().join(';')
  const textures = useMemo(() => new Map(key.split(';').map(k => {
    const [material, color, direction] = k.split('|') as [Appearance['floor']['material'], string, string]
    const t = new THREE.CanvasTexture(floorCanvas(material, color))
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
    t.repeat.set(W / TILE_CM, D / TILE_CM)
    if (floorPresets[material].kind === 'wood' && direction === 'vertical') { t.rotation = Math.PI / 2; t.repeat.set(D / TILE_CM, W / TILE_CM) }
    return [k, t] as const
  })), [key, W, D])
  useEffect(() => () => textures.forEach(t => t.dispose()), [textures])
  return (f: Appearance['floor']) => textures.get(keyOf(f))
}

export default function Apartment3D({ project, appearance, builds, structureKey, spaceId, cut, opacity, ceiling, ceilingColor, ceilingMap, highlightId, onTapSpace, onTapWall }: {
  project: Project; appearance: Appearance; builds: ApartmentWall[]; structureKey: string; spaceId?: string
  cut: Cut | null; opacity: number; ceiling: boolean; ceilingColor: string; ceilingMap?: THREE.Texture
  highlightId?: string; onTapSpace?: (id: string) => void; onTapWall?: () => void
}) {
  const W = project.room.width, D = project.room.depth, cx = W / 2, cy = D / 2
  // The project is deep-cloned on every edit, so geometry is keyed by what it is made from.
  const spaces = useMemo(() => spacesOf(project).filter(s => !spaceId || s.id === spaceId), [structureKey, spaceId])
  const looks = spaces.map(s => spaceLook(appearance, s.id))
  const floorMap = useFloorTextures(looks.map(l => l.floor), W, D)
  const lookKey = JSON.stringify([appearance.walls.all, appearance.surface, appearance.spaces])
  const meshes = useMemo(() => buildWalls(builds, appearance, cx, cy, cut), [builds, lookKey, cx, cy, cut?.toward.x, cut?.toward.y, cut?.threshold])
  useEffect(() => () => meshes.forEach(x => x.geometry.dispose()), [meshes])
  const see = opacity < 1
  const tap = (run: () => void) => (e: ThreeEvent<MouseEvent>) => { if (e.delta > 6) return; e.stopPropagation(); run() }
  return <>
    <group name="Walls">{meshes.map(x => <mesh key={x.key} name={`Walls ${x.key}`} geometry={x.geometry} castShadow receiveShadow
      raycast={see ? () => null : THREE.Mesh.prototype.raycast} onClick={onTapWall && tap(onTapWall)}>
      <meshStandardMaterial key={x.raw ?? 'paint'} color={x.raw ? '#ffffff' : x.color} map={x.raw ? surfaceTexture(x.raw) : null} side={THREE.DoubleSide} transparent={see} opacity={opacity} depthWrite={!see} roughness={.9} />
    </mesh>)}</group>
    <group name="Floor">
      {spaces.map((s, i) => {
        const finished = stageOf(looks[i].surface) === 'finished'
        return <group key={s.id} name={`${s.name} floor`} onClick={onTapSpace && tap(() => onTapSpace(s.id))}>
          <PlanPrism pts={s.pts} holes={s.holes} cx={cx} cy={cy} bottom={BASE} height={-BASE} color="#ffffff" map={floorMap(looks[i].floor)} surface={finished ? undefined : 'concrete'} />
        </group>
      })}
      {builds.flatMap(b => b.thresholds.map((outline, i) => {
        const look = spaceLook(appearance, b.wall.refs[0].space)
        return <PlanPrism key={`${b.wall.id}:${i}`} pts={outline} cx={cx} cy={cy} bottom={BASE} height={-BASE - .2} color="#d9d6cf" surface={stageOf(look.surface) === 'finished' ? undefined : 'concrete'} />
      }))}
    </group>
    {ceiling && <group name="Ceiling">{spaces.map((s, i) => {
      const stage = stageOf(looks[i].surface)
      return <PlanPrism key={s.id} pts={s.pts} cx={cx} cy={cy} bottom={s.ceiling} height={0} color={ceilingColor} map={ceilingMap} surface={stage === 'finished' ? undefined : stage === 'plastered' ? 'cement' : 'concrete'} />
    })}</group>}
    {spaces.filter(s => s.id === highlightId).map(s => <PlanPrism key={s.id} pts={s.pts} holes={s.holes} cx={cx} cy={cy} bottom={.3} height={0} color="#2f9c7c" opacity={.16} />)}
  </>
}
