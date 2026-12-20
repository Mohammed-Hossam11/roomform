import {useEffect,useRef,useState,type ComponentProps,type PointerEvent} from 'react'
import {ArrowLeft,Undo2,Redo2,Plus,Minus,Maximize,Printer,Trash2,Hand,RectangleHorizontal,Slash,MousePointer2} from 'lucide-react'
import {Modal} from './ui'
import {NewRoomModal} from './Rooms'
import {box,distance,lengthOf,outline,resize,snap,type Edge,type Point} from './draftGeometry'
import './draft.css'

const key='roomform-drafts-v1'
type Sheet={name:string;edges:Edge[]}
const empty=(n:number):Sheet=>({name:'Sketch '+n,edges:[]})
function load(){
  try{
    const raw=localStorage.getItem(key)
    if(raw){
      const data:Sheet[]=JSON.parse(raw)
      if(Array.isArray(data)&&data.length&&data.every(s=>typeof s.name==='string'&&Array.isArray(s.edges)&&s.edges.every(e=>Number.isFinite(lengthOf(e))&&lengthOf(e)>0)))return data
      throw Error()
    }
  }catch{return null}
  return [empty(1)]
}
function bounds(edges:Edge[]){
  const pts=edges.flatMap(e=>[e.a,e.b])
  const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y)
  const x=Math.min(...xs),y=Math.min(...ys)
  return {x,y,width:Math.max(...xs)-x,depth:Math.max(...ys)-y}
}
const units={mm:.1,cm:1,m:100}
const tools={Rectangle:RectangleHorizontal,Line:Slash,Measure:MousePointer2,Pan:Hand}
const clamp=(v:number)=>Math.max(.01,Math.min(80,v))
const mid=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const round=(v:number)=>Number(v.toFixed(3))
type Event=PointerEvent<SVGSVGElement>
export default function Draft({onBack,onCreate}:{onBack:()=>void;onCreate:ComponentProps<typeof NewRoomModal>['onCreate']}){
  const [initial]=useState(load)
  const [sheets,setSheets]=useState(initial??[empty(1)])
  const [failed,setFailed]=useState(!initial)
  const [id,select]=useState(0)
  const {edges,name}=sheets[id]
  const [undo,past]=useState<Edge[][]>([]),[redo,future]=useState<Edge[][]>([])
  const [tool,setTool]=useState<keyof typeof tools>(edges.length?'Measure':'Rectangle')
  const [unit,setUnit]=useState<keyof typeof units>('cm')
  const label=(e:Edge)=>round(lengthOf(e)/units[unit])+' '+unit
  const [index,edit]=useState(-1),[value,enter]=useState(''),[error,warn]=useState('')
  const [create,room]=useState(false)
  const [preview,show]=useState<Edge[]>([])
  const canvas=useRef<SVGSVGElement>(null)
  const [view,move]=useState({x:0,y:0,z:1})
  const screen=(p:Point)=>({x:p.x*view.z+view.x,y:p.y*view.z+view.y})
  const world=(p:Point)=>({x:(p.x-view.x)/view.z,y:(p.y-view.y)/view.z})
  const pointers=useRef(new Map<number,Point>()).current
  const drag=useRef<{start:Point;down:Point;hit:number}|null>(null)
  const stats=outline(edges)
  const measured=edges.filter(e=>e.locked).length
  function fit(list:Edge[]){
    const el=canvas.current
    if(!el||!list.length){move({x:0,y:0,z:1});return}
    const {width,depth,x,y}=bounds(list)
    const z=clamp(Math.min((el.clientWidth-140)/(width||1),(el.clientHeight-130)/(depth||1)))
    move({z,x:el.clientWidth/2-(x+width/2)*z,y:el.clientHeight/2-(y+depth/2)*z})
  }
  const current=useRef(edges)
  current.current=edges
  useEffect(()=>{
    const observer=new ResizeObserver(()=>fit(current.current))
    observer.observe(canvas.current!)
    return ()=>observer.disconnect()
  },[id])
  useEffect(()=>{
    if(!initial)return
    try{localStorage.setItem(key,JSON.stringify(sheets));setFailed(false)}catch{setFailed(true)}
  },[sheets,initial])
  function change(patch:Partial<Sheet>){
    setSheets(sheets.map((s,i)=>i===id?{...s,...patch}:s))
  }
  function commit(list:Edge[]){
    past([...undo.slice(-49),edges]);future([]);change({edges:list});edit(-1)
  }
  function switchTo(i:number){
    select(i);past([]);future([]);setTool(sheets[i]?.edges.length?'Measure':'Rectangle')
  }
  function zoom(ratio:number,from:Point,to=from){
    const p=world(from),z=clamp(view.z*ratio)
    move({x:to.x-p.x*z,y:to.y-p.y*z,z})
  }
  function center(){
    return {x:canvas.current!.clientWidth/2,y:canvas.current!.clientHeight/2}
  }
  function local(e:Event){
    const r=e.currentTarget.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  function down(e:Event){
    if(e.button!==0)return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p=local(e)
    pointers.set(e.pointerId,p)
    show([])
    drag.current=pointers.size===1?{down:p,start:snap(world(p),edges,14/view.z),hit:Number((e.target as Element).closest('[data-edge]')?.getAttribute('data-edge')??-1)}:null
  }
  function shapes(p:Point){
    const a=drag.current!.start,b=snap(world(p),edges,14/view.z,tool==='Line'?a:undefined)
    return tool==='Rectangle'?box(a,b):[{a,b}]
  }
  function motion(e:Event){
    const old=pointers.get(e.pointerId)
    if(!old)return
    const p=local(e)
    pointers.set(e.pointerId,p)
    if(pointers.size===2){
      const q=Array.from(pointers).find(([i])=>i!==e.pointerId)![1]
      zoom(distance(q,p)/Math.max(1,distance(q,old)),mid(q,old),mid(q,p))
    }else if(drag.current){
      if(tool==='Pan'||tool==='Measure')zoom(1,old,p)
      else show(shapes(p))
    }
  }
  function up(e:Event){
    pointers.delete(e.pointerId);show([])
    const d=drag.current
    if(!d)return
    const p=local(e)
    if(distance(p,d.down)<6){
      if(d.hit>=0&&d.hit<edges.length&&tool!=='Pan'){edit(d.hit);enter('');warn('')}
    }else if(tool==='Rectangle'||tool==='Line'){
      const added=shapes(p)
      if(added.every(edge=>lengthOf(edge)>=.1)){
        commit([...edges,...added])
        if(tool==='Rectangle')setTool('Measure')
      }
    }
    drag.current=null
  }
  function apply(){
    if(!/^(?:[0-9]+[.,]?[0-9]*|[.,][0-9]+)$/.test(value.trim()))return warn('Enter a decimal length.')
    const cm=Number(value.replace(',','.'))*units[unit]
    if(!Number.isFinite(cm)||cm<.1||cm>100000||Math.abs(cm*10-Math.round(cm*10))>1e-6)return warn('Enter 1 mm to 1 km, in whole millimeters.')
    const list=resize(edges,index,Math.round(cm*10)/10)
    if(!list||stats&&!outline(list))return warn('This conflicts with the outline or a locked length. Unlock the other edge first.')
    commit(list);fit(list)
  }
  const step=20*view.z*10**Math.ceil(Math.log10(1/view.z))
  return <div className="rf-draft">
    <div className="rf-row">
      <button onClick={onBack} aria-label="Back to RoomForm"><ArrowLeft/></button>
      <strong>RoomForm / Draft</strong>
      <select aria-label="Saved sketches" value={id} onChange={e=>switchTo(+e.target.value)}>{sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select>
      <button onClick={()=>{setSheets([...sheets,empty(sheets.length+1)]);switchTo(sheets.length)}}><Plus/> New</button>
      <button aria-label="Print or save PDF" onClick={()=>{fit(edges);setTimeout(()=>window.print(),150)}}><Printer/></button>
      <button className="rf-primary" disabled={!stats?.ready} onClick={()=>room(true)}>Create room</button>
    </div>
    <div className="rf-row">
      <input aria-label="Sketch name" maxLength={55} value={name} onChange={e=>change({name:e.target.value})}/>
      <span>{failed?'Unable to save • original data preserved':'Saved on this device'}</span>
      <button aria-label="Undo" disabled={!undo.length} onClick={()=>{fit(undo[undo.length-1]);future([edges,...redo]);change({edges:undo[undo.length-1]});past(undo.slice(0,-1))}}><Undo2/></button>
      <button aria-label="Redo" disabled={!redo.length} onClick={()=>{fit(redo[0]);past([...undo,edges]);change({edges:redo[0]});future(redo.slice(1))}}><Redo2/></button>
      <select aria-label="Measurement units" value={unit} onChange={e=>setUnit(e.target.value as keyof typeof units)}>{Object.keys(units).map(u=><option key={u}>{u}</option>)}</select>
    </div>
    <div className="rf-sheet">
      <svg ref={canvas} onPointerDown={down} onPointerMove={motion} onPointerUp={up} onPointerCancel={e=>{pointers.delete(e.pointerId);drag.current=null;show([])}} onWheel={e=>{const r=e.currentTarget.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.002),{x:e.clientX-r.left,y:e.clientY-r.top})}}>
        <defs><pattern id="draftDots" width={step} height={step} x={view.x} y={view.y} patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#365069"/></pattern></defs>
        <rect width="100%" height="100%" fill="url(#draftDots)"/>
        {[...edges,...preview].map((edge,i)=>{
          const a=screen(edge.a),b=screen(edge.b),m=mid(a,b)
          const vertical=Math.abs(a.x-b.x)<Math.abs(a.y-b.y)
          const x=m.x+(vertical?24:0),y=m.y+(vertical?0:-24)
          const width=label(edge).length*9+22
          return <g key={i} data-edge={i} opacity={i>=edges.length?.6:1}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth="40"/>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#edf6ff" strokeWidth="2.5"/>
            {[a,b].map((p,j)=><circle key={j} cx={p.x} cy={p.y} r="4" fill="#fff"/>)}
            <g transform={'translate('+x+' '+y+') rotate('+(vertical?-90:0)+')'}>
              <rect x={-width/2} y="-20" width={width} height="40" rx="10" fill="transparent"/>
              <rect x={-width/2} y="-14" width={width} height="28" rx="8" fill="#193148"/>
              <text y="5" textAnchor="middle" fontSize="14" fontWeight="600" fill={edge.locked?'#64e7fa':'#ffbd6f'}>{label(edge)}</text>
            </g>
          </g>
        })}
      </svg>
      {!edges.length&&!preview.length&&<div className="rf-empty"><b>Sketch to measure</b>Drag a rectangle or draw connected lines.<br/>Tap an edge to enter your laser reading.</div>}
      <div className="rf-zoom"><button aria-label="Zoom in" onClick={()=>zoom(1.3,center())}><Plus/></button><button aria-label="Fit sketch" onClick={()=>fit(edges)}><Maximize/></button><button aria-label="Zoom out" onClick={()=>zoom(1/1.3,center())}><Minus/></button></div>
    </div>
    <div className="rf-info"><b>{name} · </b>{measured}/{edges.length} confirmed · <span>Orange is estimated</span>
      {stats&&<strong> · {stats.ready||measured===edges.length?'':'≈ '}{round(stats.area/10000)} m² · {round(stats.perimeter/100)} m perimeter</strong>}
      {stats?.rectangle&&!stats.ready&&' · Confirm width and depth to create a room'}
    </div>
    <div className="rf-row rf-tools">{(Object.keys(tools) as (keyof typeof tools)[]).map(t=>{
      const Icon=tools[t]
      return <button key={t} aria-pressed={tool===t} onClick={()=>setTool(t)}><Icon/>{t}</button>
    })}</div>
    {index>=0&&<Modal className="rf-entry" title="Set length" subtitle={(edges[index].locked?'Confirmed ':'Estimated ')+label(edges[index])} onClose={()=>edit(-1)}>
      <form className="modal-body" onSubmit={e=>{e.preventDefault();apply()}}>
        <div className="rf-value"><input autoFocus aria-label="Length" inputMode="none" placeholder="0" value={value} onChange={e=>enter(e.target.value)}/>
          {Object.keys(units).map(u=><button type="button" key={u} aria-pressed={u===unit} onClick={()=>{setUnit(u as keyof typeof units);enter('')}}>{u}</button>)}</div>
        <div className="rf-pad">{'789456123.0⌫'.split('').map(c=><button type="button" key={c} onClick={()=>{warn('');enter(c==='⌫'?value.slice(0,-1):value+c)}}>{c}</button>)}</div>
        {error&&<p role="alert">{error}</p>}
        <div className="rf-value"><button type="button" aria-label="Delete edge" onClick={()=>commit(edges.filter((_,i)=>i!==index))}><Trash2 size={18}/></button>
          {edges[index].locked&&<button type="button" onClick={()=>commit(edges.map((e,i)=>i===index?{...e,locked:false}:e))}>Unlock</button>}
          <button className="primary-button" type="submit">Apply</button></div>
      </form>
    </Modal>}
    {create&&<NewRoomModal initial={{...bounds(edges),name}} onCreate={onCreate} onClose={()=>room(false)}/>}
  </div>
}
