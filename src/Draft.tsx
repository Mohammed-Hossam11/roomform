import {useEffect,useRef,useState,type ComponentProps,type PointerEvent} from 'react'
import {ArrowLeft,Undo2,Redo2,Plus,Minus,Maximize,Printer,Trash2,Hand,RectangleHorizontal,Slash,MousePointer2,PencilLine} from 'lucide-react'
import {Modal,useDialogs} from './ui'
import {NewRoomModal} from './Rooms'
import {ROOM_LIMITS} from './model'
import {bounds,box,conflicts,distance,lengthOf,resize,shapesOf,roomOf,snap,type Edge,type Point,type Shape} from './draftGeometry'
import './draft.css'

/* ---------- storage ---------- */
const KEY='roomform-drafts-v1',PREFS='roomform-drafts-prefs'
type Sheet={name:string;edges:Edge[]}
const blank=(n:number):Sheet=>({name:'Sketch '+n,edges:[]})
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)
const point=(p:any):Point|null=>num(p?.x)&&num(p?.y)?{x:p.x,y:p.y}:null
function cleanEdge(e:any):Edge|null{
  const a=point(e?.a),b=point(e?.b)
  if(!a||!b||!(distance(a,b)>0))return null
  const edge:Edge={a,b}
  if(e.locked===true)edge.locked=true
  if(Number.isInteger(e.group))edge.group=e.group
  return edge
}
/** Reads saved sketches. Anything unreadable is copied to a backup key first, never discarded. */
function loadSheets():{sheets:Sheet[];persist:boolean;notice:string}{
  let raw:string|null=null
  try{raw=localStorage.getItem(KEY)}catch{return {sheets:[blank(1)],persist:false,notice:''}}
  if(!raw)return {sheets:[blank(1)],persist:true,notice:''}
  let sheets:Sheet[]=[],damaged=false
  try{
    const data=JSON.parse(raw)
    if(!Array.isArray(data))throw Error()
    for(const s of data){
      if(typeof s?.name!=='string'||!Array.isArray(s.edges)){damaged=true;continue}
      const edges=s.edges.map(cleanEdge).filter(Boolean) as Edge[]
      if(edges.length!==s.edges.length)damaged=true
      sheets.push({name:s.name.slice(0,55),edges})
    }
    if(!data.length)damaged=true
  }catch{damaged=true}
  if(!damaged)return {sheets,persist:true,notice:''}
  try{
    localStorage.setItem(KEY+'-backup-'+Date.now(),raw)
    return {sheets:sheets.length?sheets:[blank(1)],persist:true,notice:'Some saved sketch data was unreadable. A backup copy was kept.'}
  }catch{
    return {sheets:sheets.length?sheets:[blank(1)],persist:false,notice:'Saved sketches could not be backed up, so nothing is saved this session.'}
  }
}
const units={mm:{f:.1,digits:0},cm:{f:1,digits:1},m:{f:100,digits:3}}
type Unit=keyof typeof units
function loadPrefs():{unit:Unit;active:number}{
  try{
    const p=JSON.parse(localStorage.getItem(PREFS)||'{}')
    return {unit:p.unit in units?p.unit:'cm',active:Number.isInteger(p.active)&&p.active>=0?p.active:0}
  }catch{return {unit:'cm',active:0}}
}

/* ---------- small helpers ---------- */
const tools={Rectangle:RectangleHorizontal,Line:Slash,Measure:MousePointer2,Pan:Hand}
type Tool=keyof typeof tools
type View={x:number;y:number;z:number}
const clampZoom=(v:number)=>Math.max(.01,Math.min(80,v))
const mid=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const trim=(v:number,digits:number)=>String(Number(v.toFixed(digits)))
const niceStep=(cm:number)=>{const p=10**Math.floor(Math.log10(cm));const m=cm/p;return (m>=5?5:m>=2?2:1)*p}
type Drag={down:Point;start:Point;panning:boolean;hit:number;moved:number;type:string}
type Entry={pointer:Point;type:string}

export default function Draft({onBack,onCreate}:{onBack:()=>void;onCreate:ComponentProps<typeof NewRoomModal>['onCreate']}){
  const [loaded]=useState(loadSheets)
  const [prefs0]=useState(loadPrefs)
  const [sheets,setSheets]=useState(loaded.sheets)
  const [active,setActive]=useState(Math.min(prefs0.active,loaded.sheets.length-1))
  const [saveError,setSaveError]=useState(!loaded.persist)
  const {edges,name}=sheets[active]
  const [past,setPast]=useState<Edge[][]>([]),[future,setFuture]=useState<Edge[][]>([])
  const [tool,setTool]=useState<Tool>(edges.length?'Measure':'Rectangle')
  const [unit,setUnit]=useState<Unit>(prefs0.unit)
  const [editing,setEditing]=useState(-1)
  const [entry,setEntry]=useState(''),[entryError,setEntryError]=useState(''),[blockers,setBlockers]=useState<number[]>([])
  const [creating,setCreating]=useState(false)
  const [preview,setPreview]=useState<Edge[]>([])
  const [view,setViewState]=useState<View>({x:0,y:0,z:1})
  const [penMode,setPenMode]=useState(false)
  const dialogs=useDialogs()
  const canvas=useRef<SVGSVGElement>(null)
  // The view lives in a ref as well, so several pointer events in one frame always build on each other.
  const viewRef=useRef(view)
  const pointers=useRef(new Map<number,Entry>()).current
  const drag=useRef<Drag|null>(null)
  const penDown=useRef(false),penSeen=useRef(false)
  const edgesRef=useRef(edges);edgesRef.current=edges

  const shapes=shapesOf(edges),room=roomOf(shapes)
  const confirmed=edges.filter(e=>e.locked).length
  const {f:unitFactor,digits}=units[unit]
  const fmt=(cm:number)=>trim(cm/unitFactor,digits)+' '+unit

  const setView=(next:View)=>{viewRef.current=next;setViewState(next)}
  const screen=(p:Point,v=view)=>({x:p.x*v.z+v.x,y:p.y*v.z+v.y})
  const world=(p:Point)=>{const v=viewRef.current;return {x:(p.x-v.x)/v.z,y:(p.y-v.y)/v.z}}
  const setEdges=(list:Edge[])=>setSheets(all=>all.map((s,i)=>i===active?{...s,edges:list}:s))
  const rename=(v:string)=>setSheets(all=>all.map((s,i)=>i===active?{...s,name:v}:s))

  function fit(list:Edge[]){
    const el=canvas.current
    if(!el)return
    if(!list.length)return setView({x:0,y:0,z:1})
    const b=bounds(list)
    // Room for the dimension labels on every side, and for the zoom buttons and scale bar below.
    const gx=el.clientWidth<600?110:170,gy=180
    const z=clampZoom(Math.min((el.clientWidth-gx)/(b.width||1),(el.clientHeight-gy)/(b.depth||1)))
    setView({z,x:el.clientWidth/2-(b.x+b.width/2)*z,y:el.clientHeight/2-20-(b.y+b.depth/2)*z})
  }
  /** Re-frame only when the sketch has left the screen; never throw away a deliberate zoom. */
  function keepVisible(list:Edge[]){
    const el=canvas.current
    if(!el||!list.length)return
    const b=bounds(list),v=viewRef.current,m=70
    const a=screen({x:b.x,y:b.y},v),c=screen({x:b.x+b.width,y:b.y+b.depth},v)
    if(a.x<m||a.y<m||c.x>el.clientWidth-m||c.y>el.clientHeight-m||(c.x-a.x<40&&c.y-a.y<40))fit(list)
  }
  function zoom(ratio:number,from:Point,to=from){
    const v=viewRef.current,p=world(from),z=clampZoom(v.z*ratio)
    setView({x:to.x-p.x*z,y:to.y-p.y*z,z})
  }
  const centre=()=>({x:canvas.current!.clientWidth/2,y:canvas.current!.clientHeight/2})
  const local=(e:PointerEvent<SVGSVGElement>)=>{const r=e.currentTarget.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}}

  /* ---------- lifecycle ---------- */
  useEffect(()=>{
    const el=canvas.current!
    let size={w:0,h:0}
    const observer=new ResizeObserver(()=>{
      const w=el.clientWidth,h=el.clientHeight
      if(!w||!h)return
      if(!size.w)fit(edgesRef.current)
      else{
        const v=viewRef.current
        setView({...v,x:v.x+(w-size.w)/2,y:v.y+(h-size.h)/2})
        if((w>h)!==(size.w>size.h))keepVisible(edgesRef.current)  // iPad rotated
      }
      size={w,h}
    })
    observer.observe(el)
    return ()=>observer.disconnect()
  },[active])
  useEffect(()=>{
    if(!loaded.persist)return
    try{localStorage.setItem(KEY,JSON.stringify(sheets));setSaveError(false)}catch{setSaveError(true)}
  },[sheets,loaded.persist])
  useEffect(()=>{try{localStorage.setItem(PREFS,JSON.stringify({unit,active}))}catch{/* preferences are optional */}},[unit,active])
  useEffect(()=>{
    // React's onWheel is passive: a native listener is needed to stop the page zooming on trackpad pinch.
    const el=canvas.current!
    const wheel=(e:WheelEvent)=>{
      e.preventDefault()
      const r=el.getBoundingClientRect(),at={x:e.clientX-r.left,y:e.clientY-r.top}
      const trackpadScroll=!e.ctrlKey&&!e.metaKey&&e.deltaMode===0&&(e.deltaX!==0||!Number.isInteger(e.deltaY))
      if(trackpadScroll){const v=viewRef.current;setView({...v,x:v.x-e.deltaX,y:v.y-e.deltaY})}   // two-finger scroll pans
      else zoom(Math.exp(-e.deltaY*(e.ctrlKey?.01:.002)),at)                                      // wheel or pinch zooms
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[])
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(editing>=0||creating||dialogs.open||(e.target as HTMLElement).closest('input,textarea,select'))return
      const mod=e.ctrlKey||e.metaKey
      if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)redo();else undo()}
      else if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();redo()}
      else if(e.key==='Escape'&&drag.current){drag.current=null;pointers.clear();setPreview([])}
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })

  /* ---------- history ---------- */
  function commit(list:Edge[]){
    setPast([...past.slice(-49),edges]);setFuture([]);setEdges(list);closeEditor()
  }
  function undo(){
    if(!past.length)return
    const prev=past[past.length-1]
    setFuture([edges,...future]);setPast(past.slice(0,-1));setEdges(prev);keepVisible(prev)
  }
  function redo(){
    if(!future.length)return
    const next=future[0]
    setPast([...past,edges]);setFuture(future.slice(1));setEdges(next);keepVisible(next)
  }
  function switchTo(i:number,list=sheets){
    setActive(i);setPast([]);setFuture([]);closeEditor();setTool(list[i].edges.length?'Measure':'Rectangle')
  }
  async function removeSheet(){
    const ok=await dialogs.confirm({title:'Delete this sketch?',message:`“${name}” and its measurements will be removed from this device. Your RoomForm rooms are not affected.`,confirmLabel:'Delete sketch',danger:true})
    if(!ok)return
    const rest=sheets.filter((_,i)=>i!==active)
    const next=rest.length?rest:[blank(1)]
    setSheets(next);switchTo(Math.min(active,next.length-1),next)
  }

  /* ---------- pointer input (touch, mouse and Apple Pencil share one path) ---------- */
  const snapRadius=(type:string)=>(type==='touch'?24:14)/viewRef.current.z
  const grid=()=>viewRef.current.z>=8?.1:1
  function target(p:Point,type:string,from?:Point):Point{
    const g=grid(),w=world(p)
    return snap({x:Math.round(w.x/g)*g,y:Math.round(w.y/g)*g},edges,snapRadius(type),from)
  }
  function shapeTo(d:Drag,p:Point):Edge[]{
    const b=target(p,d.type,tool==='Line'?d.start:undefined)
    return tool==='Rectangle'?box(d.start,b):[{a:d.start,b}]
  }
  function down(e:PointerEvent<SVGSVGElement>){
    if(e.button>1)return
    if(e.pointerType==='pen')penSeen.current=true
    // While the Pencil is on the glass, a resting palm or finger must not turn the stroke into a pinch.
    if(e.pointerType==='touch'&&penDown.current)return
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* synthetic or already released pointer */}
    if(e.pointerType==='pen'){
      // A palm that landed before the Pencil must not turn the stroke into a pinch.
      for(const [id,held] of pointers)if(held.type==='touch')pointers.delete(id)
      drag.current=null;penDown.current=true;setPenMode(true)
    }
    const p=local(e)
    pointers.set(e.pointerId,{pointer:p,type:e.pointerType})
    setPreview([])
    if(pointers.size!==1){drag.current=null;return}
    // With a Pencil in use, fingers are for navigating, never for drawing.
    const panning=e.button===1||tool==='Pan'||tool==='Measure'||(e.pointerType==='touch'&&penSeen.current)
    const hit=Number((e.target as Element).closest('[data-edge]')?.getAttribute('data-edge')??-1)
    drag.current={down:p,start:panning?world(p):target(p,e.pointerType),panning,hit,moved:0,type:e.pointerType}
  }
  function motion(e:PointerEvent<SVGSVGElement>){
    const entry=pointers.get(e.pointerId)
    if(!entry)return
    const p=local(e)
    pointers.set(e.pointerId,{...entry,pointer:p})
    if(pointers.size===2){
      const other=[...pointers].find(([id])=>id!==e.pointerId)![1].pointer
      zoom(distance(other,p)/Math.max(1,distance(other,entry.pointer)),mid(other,entry.pointer),mid(other,p))
    }else if(drag.current){
      const d=drag.current
      d.moved=Math.max(d.moved,distance(p,d.down))
      if(d.panning)zoom(1,entry.pointer,p)
      else if(d.moved>=tapSlop(d.type))setPreview(shapeTo(d,p))
    }
  }
  const tapSlop=(type:string)=>type==='touch'?10:6
  function release(id:number){
    const entry=pointers.get(id)
    pointers.delete(id)
    if(entry?.type==='pen')penDown.current=false
    return entry
  }
  function up(e:PointerEvent<SVGSVGElement>){
    if(!release(e.pointerId))return
    setPreview([])
    const d=drag.current
    if(!d)return
    drag.current=null
    if(d.moved<tapSlop(d.type)){
      if(d.hit>=0&&d.hit<edges.length&&tool!=='Pan'){setEditing(d.hit);setEntry('');setEntryError('');setBlockers([])}
    }else if(!d.panning){
      const added=shapeTo(d,local(e))
      if(added.every(edge=>lengthOf(edge)>=.1)){
        const group=tool==='Rectangle'?Math.max(0,...edges.map(e=>e.group??0))+1:undefined
        commit([...edges,...(group?added.map(e=>({...e,group})):added)])
        if(tool==='Rectangle')setTool('Measure')
      }
    }
  }
  function cancel(e:PointerEvent<SVGSVGElement>){
    release(e.pointerId)
    if(!pointers.size)drag.current=null
    setPreview([])
  }

  /* ---------- length entry ---------- */
  const closeEditor=()=>{setEditing(-1);setBlockers([])}
  function apply(unlock:number[]=[]){
    if(!/^(?:[0-9]+[.,]?[0-9]*|[.,][0-9]+)$/.test(entry.trim()))return setEntryError('Enter a decimal length.')
    const cm=Number(entry.replace(',','.'))*unitFactor
    if(!Number.isFinite(cm)||cm<.1||cm>100000||Math.abs(cm*10-Math.round(cm*10))>1e-6)return setEntryError('Enter 1 mm to 1 km, in whole millimeters.')
    const exact=Math.round(cm*10)/10
    const base=unlock.length?edges.map((e,i)=>unlock.includes(i)?{...e,locked:false}:e):edges
    const list=resize(base,editing,exact)
    if(!list){
      const blocking=conflicts(base,editing,exact)
      setBlockers(blocking)
      return setEntryError(blocking.length
        ?`Conflicts with the confirmed ${blocking.map(i=>fmt(lengthOf(edges[i]))).join(' and ')} edge${blocking.length>1?'s':''}. Opposite walls of a rectangle stay equal.`
        :'That length would collapse the shape.')
    }
    const before=shapes.find(s=>s.indices.includes(editing))
    if(before?.closed&&!shapesOf(list).find(s=>s.indices.includes(editing))?.closed)return setEntryError('That length would make the outline cross itself or open it.')
    commit(list);keepVisible(list)
  }

  /* ---------- labels: pushed outward from the shape and kept apart ---------- */
  const all=[...edges,...preview]
  const shapeOfEdge=new Map<number,Shape>()
  shapes.forEach(s=>s.indices.forEach(i=>shapeOfEdge.set(i,s)))
  const centroid=(i:number)=>{
    const list=i<edges.length?(shapeOfEdge.get(i)?.indices.map(j=>edges[j])??[]):preview
    const pts=list.flatMap(e=>[e.a,e.b].map(p=>screen(p)))
    return pts.length>2?{x:pts.reduce((s,p)=>s+p.x,0)/pts.length,y:pts.reduce((s,p)=>s+p.y,0)/pts.length}:null
  }
  const placed:{x:number;y:number;hx:number;hy:number}[]=[]
  const labelAt=new Map<number,{x:number;y:number;rot:number;w:number;off:number;nx:number;ny:number;len:number}|null>()
  all.map((e,i)=>({i,len:distance(screen(e.a),screen(e.b))})).sort((p,q)=>q.len-p.len).forEach(({i,len})=>{
    const e=all[i],a=screen(e.a),b=screen(e.b),m=mid(a,b)
    const dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy)||1
    let nx=-dy/l,ny=dx/l
    const c=centroid(i)
    const outward=c?(m.x-c.x)*nx+(m.y-c.y)*ny:(ny>0||(ny===0&&nx<0)?-1:1)   // lone line: label above or to the right
    if(outward<0){nx=-nx;ny=-ny}
    let rot=Math.atan2(dy,dx)*180/Math.PI
    if(rot>90)rot-=180
    if(rot<=-90)rot+=180
    const w=fmt(lengthOf(e)).length*8.6+22,cos=Math.abs(Math.cos(rot*Math.PI/180)),sin=Math.abs(Math.sin(rot*Math.PI/180))
    const hx=cos*w/2+sin*14,hy=sin*w/2+cos*14
    for(const off of [24,58,92]){
      const x=m.x+nx*off,y=m.y+ny*off
      const onScreen=!canvas.current||(x-hx>=0&&x+hx<=canvas.current.clientWidth&&y-hy>=0&&y+hy<=canvas.current.clientHeight)
      if(onScreen&&!placed.some(q=>Math.abs(q.x-x)<q.hx+hx+3&&Math.abs(q.y-y)<q.hy+hy+3)){
        placed.push({x,y,hx,hy});labelAt.set(i,{x,y,rot,w,off,nx,ny,len});return
      }
    }
    if(len>=w){const x=m.x+nx*24,y=m.y+ny*24;placed.push({x,y,hx,hy});labelAt.set(i,{x,y,rot,w,off:24,nx,ny,len})}
    else labelAt.set(i,null)
  })

  /* ---------- scale bar ---------- */
  const barCm=niceStep(110/view.z),barPx=barCm*view.z
  const step=20*view.z*10**Math.ceil(Math.log10(1/view.z))

  /* ---------- summary text ---------- */
  const others=shapes.filter(s=>s!==room)
  const describe=(s:Shape)=>s.stats?`${fmt(s.bounds.width)} × ${fmt(s.bounds.depth)}${s.stats.rectangle?'':' outline'}, ${trim(s.stats.area/10000,2)} m²`:`open run ${fmt(s.length)}`
  const fitsRoom=!!room&&[room.bounds.width,room.bounds.depth].every(v=>v>=ROOM_LIMITS.min&&v<=ROOM_LIMITS.max)
  const canCreate=!!room?.stats?.ready&&fitsRoom
  const hint=!edges.length?'':!room?'Close a shape to see its area.':!room.stats!.rectangle?'RoomForm rooms are rectangular. This outline is measured, but it cannot become a room.':!room.stats!.ready?'Confirm the width and depth to create a room.':!fitsRoom?`RoomForm rooms are ${ROOM_LIMITS.min/100} m to ${ROOM_LIMITS.max/100} m on each side, so this shape cannot become a room.`:''
  const roomMeasured=!!room&&(room.stats!.ready||room.indices.every(i=>edges[i].locked))
  const sheetsList=sheets

  return <div className="rf-draft">
    <div className="rf-row">
      <button onClick={onBack} aria-label="Back to RoomForm"><ArrowLeft/></button>
      <strong>RoomForm / Draft</strong>
      <button aria-label="Undo" disabled={!past.length} onClick={undo}><Undo2/></button>
      <button aria-label="Redo" disabled={!future.length} onClick={redo}><Redo2/></button>
      <select aria-label="Measurement units" value={unit} onChange={e=>setUnit(e.target.value as Unit)}>{Object.keys(units).map(u=><option key={u}>{u}</option>)}</select>
      <button className="rf-primary" disabled={!canCreate} title={hint} onClick={()=>setCreating(true)}>Create room</button>
    </div>
    <div className="rf-row">
      <input aria-label="Sketch name" maxLength={55} value={name} onChange={e=>rename(e.target.value)}/>
      <select aria-label="Saved sketches" value={active} onChange={e=>switchTo(+e.target.value)}>{sheetsList.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select>
      <button aria-label="New sketch" onClick={()=>{const next=[...sheets,blank(sheets.length+1)];setSheets(next);switchTo(next.length-1,next)}}><Plus/><span className="rf-label">New</span></button>
      <button aria-label="Delete sketch" onClick={removeSheet}><Trash2/></button>
      <button aria-label="Print or save PDF" onClick={()=>{fit(edges);setTimeout(()=>window.print(),150)}}><Printer/></button>
    </div>
    <div className="rf-sheet">
      <svg ref={canvas} onPointerDown={down} onPointerMove={motion} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} onContextMenu={e=>e.preventDefault()}>
        <defs><pattern id="draftDots" width={step} height={step} x={view.x} y={view.y} patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#365069"/></pattern></defs>
        <rect width="100%" height="100%" fill="url(#draftDots)"/>
        {all.map((edge,i)=>{
          const a=screen(edge.a),b=screen(edge.b),lab=labelAt.get(i)
          const isPreview=i>=edges.length
          return <g key={i} data-edge={i} opacity={isPreview?.6:1}>
            {lab&&lab.len>70&&<g stroke="#5f7d99" strokeWidth="1" opacity=".7">
              <line x1={a.x+lab.nx*lab.off} y1={a.y+lab.ny*lab.off} x2={b.x+lab.nx*lab.off} y2={b.y+lab.ny*lab.off}/>
              <line x1={a.x} y1={a.y} x2={a.x+lab.nx*(lab.off+6)} y2={a.y+lab.ny*(lab.off+6)}/>
              <line x1={b.x} y1={b.y} x2={b.x+lab.nx*(lab.off+6)} y2={b.y+lab.ny*(lab.off+6)}/>
            </g>}
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth="40"/>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={i===editing?'#74e4ef':'#edf6ff'} strokeWidth={i===editing?4:2.5}/>
            {[a,b].map((p,j)=><circle key={j} cx={p.x} cy={p.y} r="4" fill={i===editing?'#74e4ef':'#fff'}/>)}
            {lab&&<g transform={`translate(${lab.x} ${lab.y}) rotate(${lab.rot})`}>
              <rect x={-lab.w/2} y="-20" width={lab.w} height="40" rx="10" fill="transparent"/>
              <rect x={-lab.w/2} y="-14" width={lab.w} height="28" rx="8" fill="#193148" stroke={i===editing?'#74e4ef':'none'}/>
              <text y="5" textAnchor="middle" fontSize="14" fontWeight="600" fill={edge.locked?'#64e7fa':'#ffbd6f'}>{fmt(lengthOf(edge))}</text>
            </g>}
          </g>
        })}
      </svg>
      {!edges.length&&!preview.length&&<div className="rf-empty"><b>Sketch to measure</b>Drag a rectangle or draw connected lines.<br/>Tap an edge to enter your laser reading.<br/><small>Apple Pencil draws · two fingers pan and zoom</small></div>}
      <div className="rf-scale" aria-hidden="true"><i style={{width:barPx}}/>{fmt(barCm)}</div>
      {penMode&&<div className="rf-pen"><PencilLine size={14}/> Pencil draws · fingers pan &amp; zoom</div>}
      <div className="rf-zoom"><button aria-label="Zoom in" onClick={()=>zoom(1.3,centre())}><Plus/></button><button aria-label="Fit sketch" onClick={()=>fit(edges)}><Maximize/></button><button aria-label="Zoom out" onClick={()=>zoom(1/1.3,centre())}><Minus/></button></div>
    </div>
    <div className="rf-info" role="status">
      <b>{name} · </b>
      <div className="rf-main">{room?<strong>{roomMeasured?'':'≈ '}{trim(room.stats!.area/10000,2)} m² · {trim(room.stats!.perimeter/100,2)} m perimeter{room.stats!.rectangle&&` · ${fmt(room.bounds.width)} × ${fmt(room.bounds.depth)}`}</strong>:<span className="rf-dim">{edges.length?'No closed shape yet':'Nothing drawn yet'}</span>}</div>
      <div className="rf-sub">{confirmed}/{edges.length} confirmed · <span>orange = estimated</span>{others.length>0&&<> · also: {others.slice(0,2).map((o,i)=><span className="rf-nowrap" key={i}>{i>0&&'; '}{describe(o)}</span>)}{others.length>2&&` +${others.length-2}`}</>}</div>
      <div className="rf-sub rf-hint">{saveError?'Unable to save sketches on this device':loaded.notice||hint}</div>
    </div>
    <div className="rf-row rf-tools">{(Object.keys(tools) as Tool[]).map(t=>{
      const Icon=tools[t]
      return <button key={t} aria-pressed={tool===t} onClick={()=>setTool(t)}><Icon/>{t}</button>
    })}</div>
    {editing>=0&&edges[editing]&&<Modal className="rf-entry" title="Set length" subtitle={(edges[editing].locked?'Confirmed ':'Estimated ')+fmt(lengthOf(edges[editing]))} onClose={closeEditor}>
      <form className="modal-body" onSubmit={e=>{e.preventDefault();apply()}}>
        <div className="rf-value"><input autoFocus aria-label="Length" inputMode="none" placeholder="0" value={entry} onChange={e=>{setEntry(e.target.value);setEntryError('')}}/>
          {Object.keys(units).map(u=><button type="button" key={u} aria-pressed={u===unit} onClick={()=>{setUnit(u as Unit);setEntry('');setEntryError('')}}>{u}</button>)}</div>
        <div className="rf-pad">{'789456123.0⌫'.split('').map(c=><button type="button" key={c} onClick={()=>{setEntryError('');setEntry(c==='⌫'?entry.slice(0,-1):entry+c)}}>{c}</button>)}</div>
        {entryError&&<p role="alert">{entryError}</p>}
        <div className="rf-value"><button type="button" aria-label="Delete edge" onClick={()=>commit(edges.filter((_,i)=>i!==editing))}><Trash2 size={18}/></button>
          {edges[editing].locked&&<button type="button" onClick={()=>commit(edges.map((e,i)=>i===editing?{...e,locked:false}:e))}>Unlock</button>}
          {blockers.length>0&&<button type="button" onClick={()=>apply(blockers)}>Unlock {blockers.length>1?'them':'it'} and apply</button>}
          <button className="primary-button" type="submit">Apply</button></div>
      </form>
    </Modal>}
    {creating&&canCreate&&room&&<NewRoomModal initial={{width:room.bounds.width,depth:room.bounds.depth,name}} onCreate={onCreate} onClose={()=>setCreating(false)}/>}
    {dialogs.element}
  </div>
}
