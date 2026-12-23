import * as THREE from 'three'
import type { Point } from './draft/model'
import type { Project } from './model'
import { polygonWalls } from './roomSurfaces'
import { useEffect, useMemo } from 'react'
import { surfaceTexture, worldUV, type RawSurface } from './surfaces'
const m = (cm: number) => cm / 100

const trace = (shape: THREE.Path, pts: readonly Point[], cx: number, cy: number) => {
  pts.forEach((p, i) => { const x = m(p.x - cx), y = -m(p.y - cy); if (i) shape.lineTo(x,y); else shape.moveTo(x,y) })
  shape.closePath()
}
export function surfaceShape(pts: readonly Point[], holes: Point[][], cx: number, cy: number) {
  const shape = new THREE.Shape()
  trace(shape, pts, cx, cy)
  shape.holes = holes.map(h => { const path = new THREE.Path(); trace(path,h,cx,cy); return path })
  return shape
}

export function PlanPrism({ pts, holes, bottom, height, cx, cy, color, opacity = 1, map, surface }: {
  pts: Point[]; holes?: Point[][]; bottom: number; height: number; cx: number; cy: number; color: string; opacity?: number; map?: THREE.Texture; surface?: RawSurface
}) {
  const geometry = useMemo(() => {
    const shape = surfaceShape(pts,holes ?? [],cx,cy)
    const g = height ? new THREE.ExtrudeGeometry(shape,{depth:m(height),bevelEnabled:false,curveSegments:1}) : new THREE.ShapeGeometry(shape)
    // Preserve normalized plan UVs for the existing tiled floor texture.
    if (map) {
      const position = g.getAttribute('position'), uv = g.getAttribute('uv')
      for (let i=0;i<uv.count;i++) uv.setXY(i,(position.getX(i)+m(cx))/m(cx*2),(position.getY(i)+m(cy))/m(cy*2))
    }
    if (surface) worldUV(g, surface, new THREE.Matrix4().makeRotationX(-Math.PI/2).setPosition(0, m(bottom), 0))
    return g
  },[pts,holes,height,bottom,cx,cy,map,surface])
  useEffect(() => () => geometry.dispose(),[geometry])
  return <mesh geometry={geometry} position={[0,m(bottom),0]} rotation={[-Math.PI/2,0,0]} castShadow={height > 0} receiveShadow>
    <meshStandardMaterial key={surface ?? (map ? 'map' : 'flat')} color={surface ? '#ffffff' : color} map={surface ? surfaceTexture(surface) : map} side={THREE.DoubleSide} transparent={opacity < 1} opacity={opacity} depthWrite={opacity === 1} roughness={.85} />
  </mesh>
}

export function PolygonWalls({ project, color, opacity, cut, surface }: { project: Project; color: string; opacity: number; cut: boolean; surface?: RawSurface }) {
  const walls = useMemo(() => polygonWalls(project),[project.room,project.doors,project.windows])
  const cx=project.room.width/2,cy=project.room.depth/2
  return <>{walls.filter(({f}) => !cut || f.nx*.64+f.ny*.77>=-.12).map(w =>
    <group key={w.id} name={`Wall ${w.index+1}`}>
      {w.parts.map((p,i) => <PlanPrism key={i} pts={p.outline} cx={cx} cy={cy} bottom={p.bottom} height={p.top-p.bottom} color={color} opacity={opacity} surface={surface} />)}
    </group>)}</>
}
