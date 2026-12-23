import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import type { Furniture, WallName } from './model'
import type { Boundary } from './roomBoundary'
import { pointInPolygon } from './draft/geom'
import { isArtKind, isCeilingKind } from './fixtures'
import { walk, type Solid } from './walk'
import type { CameraView } from './Room3D'

/** Camera presets, first-person walking and the touch joystick. */
type Orbit={target:THREE.Vector3;update:()=>void;minDistance:number;maxDistance:number;maxPolarAngle:number;minPolarAngle:number;addEventListener:(t:'change',f:()=>void)=>void;removeEventListener:(t:'change',f:()=>void)=>void}
const FOV:Record<CameraView,number>={overview:42,inside:68,top:40,exterior:50}
const EYE=1.6, LOOK=.05
/** Smallest distance along `dir` from `target` at which every point group
 *  projects inside its viewport margin (0.9 ≈ fills 90 % of the viewer). */
function fitDistance(base:THREE.PerspectiveCamera,aspect:number,fov:number,up:THREE.Vector3,dir:THREE.Vector3,target:THREE.Vector3,groups:{pts:THREE.Vector3[];margin:number}[]) {
  const cam=base.clone(); cam.fov=fov; cam.aspect=aspect; cam.up.copy(up); cam.updateProjectionMatrix()
  const fits=(dist:number)=>{
    cam.position.copy(target).addScaledVector(dir,dist); cam.lookAt(target); cam.updateMatrixWorld(true)
    return groups.every(g=>g.pts.every(c=>{const v=c.clone().project(cam);return v.z<1&&Math.abs(v.x)<=g.margin&&Math.abs(v.y)<=g.margin}))
  }
  let lo=.5,hi=120
  for(let i=0;i<40;i++){const mid=(lo+hi)/2;if(fits(mid))hi=mid;else lo=mid}
  return hi
}
/** Frames the room for each camera preset, keeps the user's angle when the
 *  room is resized, and keeps the camera out of the floor and walls. */
type Blocker={x:number;z:number;hw:number;hd:number;cos:number;sin:number}
/** Footprints of furniture tall enough to bump into at eye level (wardrobes, shelving towers), in metres. */
export function blockersOf(furniture:Furniture[],W:number,D:number):Blocker[]{
  return furniture.filter(f=>f.mount!=='wall'&&!isCeilingKind(f.kind)&&!isArtKind(f.kind)&&f.kind!=='rug'&&(f.kind==='part'?(f.lift??0):0)<EYE&&(f.kind==='part'?(f.lift??0)/100:0)+f.height/100>1.3)
    .map(f=>{const r=f.rotation*Math.PI/180;return {x:(f.x-W/2)/100,z:(f.y-D/2)/100,hw:f.width/200,hd:f.depth/200,cos:Math.cos(r),sin:Math.sin(r)}})
}
type Stick={x:number;y:number}
export const WALK_SPEEDS={slow:.8,normal:1.4,fast:2.4}
export function CameraRig({view,w,d,h,resetKey,front='bottom',roomId='',blockers=[],boundary,walls,stick,speed}:{view:CameraView;w:number;d:number;h:number;resetKey:number;front?:WallName;roomId?:string;blockers?:Blocker[];boundary?:Boundary;walls:Solid[];stick:{current:Stick};speed:number}) {
  const {camera,controls,size,gl}=useThree()
  const last=useRef<{view:CameraView;resetKey:number;fit:number;roomId:string}|null>(null)
  const reach=2.5 // how far past the walls an open doorway lets you go (m)
  const wallRef=useRef(walls); wallRef.current=walls
  const held=useRef(new Set<string>()), stepRef=useRef<(forward:number,side:number)=>void>(()=>{})
  const blockRef=useRef(blockers); blockRef.current=blockers
  const lastEye=useRef<THREE.Vector3|null>(null)
  const validEye=(x:number,z:number)=>{
    if(!boundary)return true
    const p={x:(x+w/2)*100,y:(z+d/2)*100}
    return pointInPolygon(p,boundary.vertices)&&!(boundary.holes??[]).some(hole=>pointInPolygon(p,hole))
  }
  const clampEye=(p:THREE.Vector3)=>{
    p.y=EYE
    const from=lastEye.current
    if(!from&&!validEye(p.x,p.z)&&boundary){
      // Placing the eye in the room for the first time: use a point inside the outline.
      const triangles=THREE.ShapeUtils.triangulateShape(boundary.vertices.map(q=>new THREE.Vector2(q.x,q.y)),[])
      for(const t of triangles){
        const x=t.reduce((s,i)=>s+boundary.vertices[i].x/300,0)-w/2,z=t.reduce((s,i)=>s+boundary.vertices[i].y/300,0)-d/2
        if(validEye(x,z)){p.set(x,EYE,z);break}
      }
    }
    // Walls block the way; open doorways are gaps.
    const cm=(x:number,z:number)=>({x:(x+w/2)*100,y:(z+d/2)*100})
    const at=walk(from?cm(from.x,from.z):cm(p.x,p.z),cm(p.x,p.z),wallRef.current)
    p.x=at.x/100-w/2; p.z=at.y/100-d/2
    // Never stand inside a wardrobe or shelving tower: slide out along the shortest side.
    for(const b of blockRef.current){
      const dx=p.x-b.x,dz=p.z-b.z, lx=dx*b.cos+dz*b.sin, lz=-dx*b.sin+dz*b.cos, ex=b.hw+.14, ez=b.hd+.14
      if(Math.abs(lx)>=ex||Math.abs(lz)>=ez)continue
      const px=ex-Math.abs(lx), pz=ez-Math.abs(lz)
      const nx=px<pz?Math.sign(lx||1)*ex:lx, nz=px<pz?lz:Math.sign(lz||1)*ez
      p.x=b.x+nx*b.cos-nz*b.sin; p.z=b.z+nx*b.sin+nz*b.cos
    }
    p.x=Math.max(-w/2-reach,Math.min(w/2+reach,p.x)); p.z=Math.max(-d/2-reach,Math.min(d/2+reach,p.z))
    lastEye.current=p.clone()
  }
  useEffect(()=>{
    const orbit=controls as unknown as Orbit|null
    if(!orbit||!size.width||!size.height)return
    const cam=camera as THREE.PerspectiveCamera, aspect=size.width/size.height
    const prev=last.current
    const fresh=!prev||prev.view!==view||prev.resetKey!==resetKey||prev.roomId!==roomId
    let fit=0
    if(view==='inside'){
      // Look-around camera: the orbit target sits 5 cm in front of the eye, so dragging turns the head.
      cam.fov=FOV.inside; cam.up.set(0,1,0); cam.near=.02
      orbit.minDistance=LOOK; orbit.maxDistance=LOOK; orbit.minPolarAngle=Math.PI*.3; orbit.maxPolarAngle=Math.PI*.74
      const look=fresh?new THREE.Vector3(-w*.2,1.25,-d*.2):orbit.target.clone()
      if(fresh){cam.position.set(w/2-Math.min(.6,w*.15),EYE,d/2-Math.min(.6,d*.15));lastEye.current=null} // standing near the front-right corner
      clampEye(cam.position)
      const fwd=look.sub(cam.position).normalize()
      orbit.target.copy(cam.position).addScaledVector(fwd,LOOK)
    } else {
      const top=view==='top'
      const full:THREE.Vector3[]=[], low:THREE.Vector3[]=[]
      for(const x of [-w/2,w/2])for(const z of [-d/2,d/2]){full.push(new THREE.Vector3(x,0,z),new THREE.Vector3(x,h,z));low.push(new THREE.Vector3(x,0,z),new THREE.Vector3(x,Math.min(h,1.1),z))}
      const up=top?new THREE.Vector3(0,0,-1):new THREE.Vector3(0,1,0)
      const ext=view==='exterior'
      const nrm={top:[0,-1],bottom:[0,1],left:[-1,0],right:[1,0]}[front] as [number,number]
      const target=ext?new THREE.Vector3(nrm[0]*w*.15,h*.4,nrm[1]*d*.15):new THREE.Vector3(0,top?0:h*.22,0)
      // A lower, more natural angle than a high "model" view; the furnished floor fills ~90 %,
      // while the full wall height must still stay inside the viewer.
      const el=27*Math.PI/180, az=36*Math.PI/180
      // Exterior: stand outside, facing the glass (or front) wall, slightly above eye level.
      const presetDir=ext?new THREE.Vector3(nrm[0]*Math.cos(.16)+(nrm[1]?.25:0),Math.sin(.16),nrm[1]*Math.cos(.16)+(nrm[0]?.25:0)).normalize():top?new THREE.Vector3(0,1,0):new THREE.Vector3(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el))
      const userDir=cam.position.clone().sub(orbit.target)
      const dir=fresh||userDir.lengthSq()<1e-6||prev?.view==='inside'?presetDir:userDir.normalize()
      fit=fitDistance(cam,aspect,FOV[view],up,dir,target,top?[{pts:full,margin:.9}]:ext?[{pts:full,margin:.9}]:[{pts:low,margin:.92},{pts:full,margin:.99}])
      cam.fov=FOV[view]; cam.up.copy(up); cam.near=.05
      orbit.minDistance=Math.max(1,fit*.3); orbit.maxDistance=fit*2.2; orbit.minPolarAngle=0; orbit.maxPolarAngle=Math.PI*.47
      if(fresh) cam.position.copy(target).addScaledVector(dir,fit)
      else {
        // Room resized or viewport changed: keep the user's angle and relative zoom, re-centre on the room.
        const dist=cam.position.distanceTo(orbit.target), prevFit=prev.fit||fit
        cam.position.copy(target).addScaledVector(dir,Math.max(orbit.minDistance,Math.min(orbit.maxDistance,dist*fit/prevFit)))
      }
      orbit.target.copy(target)
    }
    cam.aspect=aspect; cam.updateProjectionMatrix(); cam.lookAt(orbit.target); orbit.update()
    last.current={view,resetKey,fit,roomId}
  },[camera,controls,view,resetKey,w,d,h,size.width,size.height,roomId,front])
  // Keep the camera above the floor; in the eye-level view keep it inside the walls at 160 cm.
  useEffect(()=>{
    const orbit=controls as unknown as Orbit|null
    if(!orbit)return
    const clamp=()=>{
      const p=camera.position
      if(view==='inside'){
        const off=orbit.target.clone().sub(p)
        clampEye(p); orbit.target.copy(p).add(off)
      } else if(p.y<.25) p.y=.25
      // Read-only camera snapshot on the canvas element (used by the browser tests; no React state).
      gl.domElement.dataset.cam=JSON.stringify({p:[p.x,p.y,p.z].map(v=>+v.toFixed(3)),t:[orbit.target.x,orbit.target.y,orbit.target.z].map(v=>+v.toFixed(3)),fov:(camera as THREE.PerspectiveCamera).fov,view})
    }
    orbit.addEventListener('change',clamp)
    clamp()
    // Scroll walks forward/back in the eye-level view instead of zooming.
    const stepBy=(metres:number)=>{
      const fwd=orbit.target.clone().sub(camera.position); fwd.y=0
      if(fwd.lengthSq()<1e-8)return
      fwd.normalize().multiplyScalar(metres)
      camera.position.add(fwd); orbit.target.add(fwd); clamp(); orbit.update()
    }
    const wheel=(e:WheelEvent)=>{
      if(view!=='inside')return
      e.preventDefault()
      stepBy(-Math.sign(e.deltaY)*Math.min(.35,Math.abs(e.deltaY)*.0025))
    }
    // Keyboard: W A S D / arrow keys walk while held (the first press also takes a short step).
    const KEYS:Record<string,[number,number]>={w:[1,0],arrowup:[1,0],s:[-1,0],arrowdown:[-1,0],a:[0,-1],arrowleft:[0,-1],d:[0,1],arrowright:[0,1]}
    stepRef.current=(forward,side)=>{
      const f=orbit.target.clone().sub(camera.position); f.y=0
      if(f.lengthSq()<1e-8)return
      f.normalize(); const mv=new THREE.Vector3(f.x*forward-f.z*side,0,f.z*forward+f.x*side)
      camera.position.add(mv); orbit.target.add(mv); clamp(); orbit.update()
    }
    const key=(e:KeyboardEvent)=>{
      if(view!=='inside'||e.ctrlKey||e.metaKey||e.altKey||(e.target as HTMLElement)?.closest?.('input,textarea,select'))return
      const k=e.key.toLowerCase(), dir=KEYS[k]; if(!dir)return
      e.preventDefault()
      if(!held.current.has(k)){held.current.add(k);stepRef.current(dir[0]*.12,dir[1]*.12)}
    }
    const release=(e:KeyboardEvent)=>held.current.delete(e.key.toLowerCase())
    const blur=()=>held.current.clear()
    window.addEventListener('keyup',release); window.addEventListener('blur',blur)
    // Two-finger pinch walks forward/back in the eye-level view (touch has no wheel).
    const fingers=new Map<number,{x:number;y:number}>(); let gap=0
    const spread=()=>{const [a,b]=[...fingers.values()];return Math.hypot(a.x-b.x,a.y-b.y)}
    const down=(e:PointerEvent)=>{if(e.pointerType!=='touch')return;fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(fingers.size===2)gap=spread()}
    const moveP=(e:PointerEvent)=>{
      if(view!=='inside'||!fingers.has(e.pointerId))return
      fingers.set(e.pointerId,{x:e.clientX,y:e.clientY})
      if(fingers.size===2){const g=spread();stepBy((g-gap)*.006);gap=g}
    }
    const up=(e:PointerEvent)=>{fingers.delete(e.pointerId);if(fingers.size===2)gap=spread()}
    // 'roomform:look' {pos,target} (metres, room centre = 0) points the eye-level camera at a spot, e.g. a wall.
    const look=(e:Event)=>{
      if(view!=='inside')return
      const {pos,target}=(e as CustomEvent<{pos:[number,number,number];target:[number,number,number]}>).detail
      lastEye.current=null; camera.position.set(...pos); clamp()
      const fwd=new THREE.Vector3(...target).sub(camera.position).normalize()
      orbit.target.copy(camera.position).addScaledVector(fwd,LOOK); camera.lookAt(orbit.target); orbit.update()
    }
    const el=gl.domElement
    el.addEventListener('wheel',wheel,{passive:false}); window.addEventListener('keydown',key); el.addEventListener('pointerdown',down); el.addEventListener('pointermove',moveP); el.addEventListener('pointerup',up); el.addEventListener('pointercancel',up); window.addEventListener('roomform:look',look)
    return()=>{orbit.removeEventListener('change',clamp);el.removeEventListener('wheel',wheel);window.removeEventListener('keydown',key);el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',moveP);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);window.removeEventListener('roomform:look',look);window.removeEventListener('keyup',release);window.removeEventListener('blur',blur);held.current.clear()}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[camera,controls,gl,view,w,d,h])
  // Continuous walking from held keys and the on-screen stick, without React re-renders.
  useFrame((_,dt)=>{
    if(view!=='inside')return
    let forward=-stick.current.y, side=stick.current.x
    for(const k of held.current){ if(k==='w'||k==='arrowup')forward+=1; else if(k==='s'||k==='arrowdown')forward-=1; else if(k==='a'||k==='arrowleft')side-=1; else side+=1 }
    const size=Math.hypot(forward,side); if(size<.05)return
    const reachNow=speed*Math.min(dt,.05)/Math.max(1,size)
    stepRef.current(forward*reachNow,side*reachNow)
  })
  return null
}
/** Compact thumb stick for touch walking; looking around stays a swipe on the scene. */
export function WalkStick({stick}:{stick:{current:{x:number;y:number}}}) {
  const knob=useRef<HTMLSpanElement>(null), id=useRef<number|null>(null)
  const set=(x:number,y:number)=>{stick.current={x,y};if(knob.current)knob.current.style.transform=`translate(${x*34}px,${y*34}px)`}
  const move=(e:React.PointerEvent<HTMLDivElement>)=>{
    if(id.current!==e.pointerId)return
    const b=e.currentTarget.getBoundingClientRect(), x=(e.clientX-b.left-b.width/2)/34, y=(e.clientY-b.top-b.height/2)/34, l=Math.max(1,Math.hypot(x,y))
    set(x/l,y/l)
  }
  const end=(e:React.PointerEvent<HTMLDivElement>)=>{if(id.current!==e.pointerId)return;id.current=null;set(0,0)}
  useEffect(()=>()=>{stick.current={x:0,y:0}},[stick])
  return <div className="walk-stick" role="application" aria-label="Walk joystick" onPointerDown={e=>{id.current=e.pointerId;try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* synthetic pointer */};move(e)}} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><span ref={knob}/></div>
}
