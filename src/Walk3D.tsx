import { useFrame, useThree } from '@react-three/fiber'
import { Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Furniture, WallName } from './model'
import type { Boundary } from './roomBoundary'
import type { Space } from './apartment/types'
import { interiorPoint } from './apartment/walls'
import { pointInPolygon } from './draft/geom'
import { freePoint, furnitureSolids, walk, type Outline, type Solid } from './walk'
import type { CameraView } from './Room3D'
import './walk.css'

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
/** Furniture the walker bumps into, in plan cm. It is resolved in the same collision pass as the walls. */
export function blockersOf(furniture:Furniture[],..._size:number[]):Solid[]{return furnitureSolids(furniture)}
type Stick={x:number;y:number}
export const WALK_SPEEDS={slow:.8,normal:1.4,fast:2.4}
export function CameraRig({view,w,d,h,resetKey,front='bottom',roomId='',blockers=[],boundary,walls,stick,speed,spaces,focusSpace}:{view:CameraView;w:number;d:number;h:number;resetKey:number;front?:WallName;roomId?:string;blockers?:Solid[];boundary?:Boundary;walls:Solid[];stick:{current:Stick};speed:number;spaces?:Space[];focusSpace?:string}) {
  const {camera,controls,size,gl}=useThree()
  const last=useRef<{view:CameraView;resetKey:number;fit:number;roomId:string;focus?:string}|null>(null)
  const reach=2.5 // how far past the walls an open doorway lets you go (m)
  // `walls` may already hold the furniture; if not, `blockers` joins the same collision pass.
  const solidRef=useRef<Solid[]>([]); solidRef.current=walls.some(s=>'pts' in s&&s.furniture)?walls:[...walls,...blockers]
  const held=useRef(new Set<string>()), stepRef=useRef<(forward:number,side:number)=>void>(()=>{})
  const lastEye=useRef<THREE.Vector3|null>(null)
  const cm=(x:number,z:number)=>({x:(x+w/2)*100,y:(z+d/2)*100})
  // The rooms the eye can be placed in (plan cm): apartment spaces, a drawn outline, or the rectangle.
  const rooms:(Outline&{id?:string})[]=spaces?.length?spaces:[{pts:boundary?.vertices??[{x:0,y:0},{x:w*100,y:0},{x:w*100,y:d*100},{x:0,y:d*100}],holes:boundary?.holes}]
  const roomsRef=useRef(rooms); roomsRef.current=rooms
  const focusRef=useRef(focusSpace); focusRef.current=focusSpace
  const focused=()=>roomsRef.current.find(r=>r.id!==undefined&&r.id===focusRef.current)??roomsRef.current[0]
  // Only the eye-level view follows the selected room; the other views keep the user's pan.
  const focusKey=view==='inside'?focusSpace:undefined
  const clampEye=(p:THREE.Vector3)=>{
    p.y=EYE
    const from=lastEye.current
    // A first placement or teleport goes to the nearest free spot; walking is blocked by walls and furniture.
    let at=cm(p.x,p.z)
    if(from)at=walk(cm(from.x,from.z),at,solidRef.current)
    else at=freePoint(roomsRef.current.find(r=>pointInPolygon(at,r.pts))??focused(),solidRef.current,at)
    p.x=at.x/100-w/2; p.z=at.y/100-d/2
    p.x=Math.max(-w/2-reach,Math.min(w/2+reach,p.x)); p.z=Math.max(-d/2-reach,Math.min(d/2+reach,p.z))
    lastEye.current=p.clone()
  }
  useEffect(()=>{
    const orbit=controls as unknown as Orbit|null
    if(!orbit||!size.width||!size.height)return
    const cam=camera as THREE.PerspectiveCamera, aspect=size.width/size.height
    const prev=last.current
    // Picking another room moves the walker there, unless they are already standing in it (they tapped its floor).
    const elsewhere=prev?.focus!==focusKey&&!pointInPolygon(cm(cam.position.x,cam.position.z),focused().pts)
    const fresh=!prev||prev.view!==view||prev.resetKey!==resetKey||prev.roomId!==roomId||view==='inside'&&elsewhere
    let fit=0
    if(view==='inside'){
      // Look-around camera: the orbit target sits 5 cm in front of the eye, so dragging turns the head.
      cam.fov=FOV.inside; cam.up.set(0,1,0); cam.near=.02
      orbit.minDistance=LOOK; orbit.maxDistance=LOOK; orbit.minPolarAngle=Math.PI*.3; orbit.maxPolarAngle=Math.PI*.74
      let look=fresh?new THREE.Vector3(-w*.2,1.25,-d*.2):orbit.target.clone()
      if(fresh){
        lastEye.current=null
        if(spaces?.length){
          // Stand in the middle of the focused room, facing its farthest corner.
          const room=focused(), at=freePoint(room,solidRef.current,interiorPoint(room.pts))
          const far=room.pts.reduce((a,b)=>Math.hypot(b.x-at.x,b.y-at.y)>Math.hypot(a.x-at.x,a.y-at.y)?b:a)
          cam.position.set(at.x/100-w/2,EYE,at.y/100-d/2); look=new THREE.Vector3(far.x/100-w/2,1.25,far.y/100-d/2)
        } else cam.position.set(w/2-Math.min(.6,w*.15),EYE,d/2-Math.min(.6,d*.15)) // near the front-right corner
      }
      clampEye(cam.position)
      const fwd=look.sub(cam.position).normalize()
      orbit.target.copy(cam.position).addScaledVector(fwd,LOOK)
    } else {
      const top=view==='top', tall=Math.max(h,...(spaces??[]).map(s=>s.ceiling/100))
      const full:THREE.Vector3[]=[], low:THREE.Vector3[]=[]
      for(const x of [-w/2,w/2])for(const z of [-d/2,d/2]){full.push(new THREE.Vector3(x,0,z),new THREE.Vector3(x,tall,z));low.push(new THREE.Vector3(x,0,z),new THREE.Vector3(x,Math.min(tall,1.1),z))}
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
    last.current={view,resetKey,fit,roomId,focus:focusKey}
  },[camera,controls,view,resetKey,w,d,h,size.width,size.height,roomId,front,focusKey])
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
/** iPad Safari and iPhone use the CSS fallback: element fullscreen there is missing or fights touch gestures. */
const apple=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1
/** Lets the 3D stage fill the screen. Render it inside `.view-controls` within `.three-stage`. */
export function ImmersiveButton() {
  const ref=useRef<HTMLButtonElement>(null), [on,setOn]=useState(false)
  useEffect(()=>{
    if(!on)return
    const stage=ref.current?.closest<HTMLElement>('.three-stage'); if(!stage)return
    const root=document.documentElement
    stage.dataset.immersive=''; root.dataset.walkImmersive=''
    let native=false, done=false
    const leave=()=>{ if(document.fullscreenElement===stage)void document.exitFullscreen().catch(()=>{}) }
    // Without a granted request the fixed-position styles in walk.css do the job.
    if(!apple()&&stage.requestFullscreen)stage.requestFullscreen().then(()=>{native=true;if(done)leave()}).catch(()=>{})
    // The browser's own Escape leaves fullscreen without a keydown.
    const change=()=>{ if(native&&document.fullscreenElement!==stage)setOn(false) }
    const key=(e:KeyboardEvent)=>{ if(e.key==='Escape'&&!document.querySelector('.modal-backdrop'))setOn(false) }
    document.addEventListener('fullscreenchange',change); window.addEventListener('keydown',key)
    return()=>{
      done=true; delete stage.dataset.immersive; delete root.dataset.walkImmersive
      document.removeEventListener('fullscreenchange',change); window.removeEventListener('keydown',key); leave()
    }
  },[on])
  return <button ref={ref} type="button" className="immersive-button" aria-pressed={on} onClick={()=>setOn(v=>!v)}>{on?<Minimize2 size={14}/>:<Maximize2 size={14}/>} {on?'Exit full screen':'Full screen'}</button>
}
