import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { newDoor, newWindow, type Door, type Project, type WindowSpec } from './model'
import { frames, boundaryStats, readBoundary } from './roomBoundary'
import { Collapsible, NumberField } from './ui'
import { holesOn, isApartment } from './apartment/walls'
import { findEdge, freeStretch, spaceFrames, thicknessOf, wallsOf } from './apartment/rooms'

type Update = (fn:(p:Project)=>void)=>void
export default function PolygonStructure(props: {project:Project;onOpenings:Update;onStructural:Update;spaceId?:string}) {
  return isApartment(props.project)?<RoomOpenings {...props}/>:<BoundaryStructure {...props}/>
}
/** Doors and windows of one apartment room, including those its neighbours host on a shared wall. */
function RoomOpenings({ project, onOpenings, spaceId }: {project:Project;onOpenings:Update;spaceId?:string}) {
  const spaces=project.room.spaces!, space=spaces.find(s=>s.id===spaceId)??spaces[0], fs=spaceFrames(space)
  const [selected,setSelected]=useState('')
  const id=space.wallIds[Math.max(0,space.wallIds.indexOf(selected))]
  const t=thicknessOf(project)
  // New openings go on the longest clear part of the wall, never over a neighbour's door or a wall junction.
  const free=freeStretch(project,id), room=free.to-free.from
  const add=(window:boolean)=>onOpenings(p=>{
    const width=Math.min(window?120:90,room-t)
    const start=free.from+(room-width)/2
    if(window)p.windows.push(newWindow({edge:id,width,start,height:Math.min(120,space.ceiling-85)}))
    else p.doors.push(newDoor({edge:id,width,start,height:Math.min(210,space.ceiling)}))
  })
  const here=new Set(wallsOf(project).filter(w=>w.spaces.includes(space.id)).flatMap(w=>holesOn(w,project).map(h=>h.id)))
  const shown=(o:Door|WindowSpec)=>space.wallIds.includes(o.edge??'')||here.has(o.id)
  const editor=(item:Door|WindowSpec,isDoor:boolean,i:number)=>{
    const host=findEdge(spaces,item.edge)
    return host&&shown(item)&&<OpeningEditor key={item.id} item={item} isDoor={isDoor} index={i} onOpenings={onOpenings} ceiling={host.space.ceiling}
      length={host.frame.length} walls={host.space.wallIds.map((w,i)=>({id:w,label:host.space.name+' · wall '+(i+1)}))}/>
  }
  return <>
    <Collapsible icon={<span className="wall-icon"/>} title="Doors and windows" summary={space.name} open>
      <label className="modal-text-field"><span>Room wall</span><select value={id} onChange={e=>setSelected(e.target.value)}>{space.wallIds.map((w,i)=><option key={w} value={w}>Wall {i+1} · {Math.round(fs[i].length*10)/10} cm</option>)}</select></label>
      <div className="modal-actions"><button className="ghost-button" type="button" disabled={room-t<30} onClick={()=>add(false)}><Plus size={14}/> Door</button><button className="ghost-button" type="button" disabled={room-t<30} onClick={()=>add(true)}><Plus size={14}/> Window</button></div>
      {room-t<30&&<small className="field-note">This wall has no clear space for another opening.</small>}
    </Collapsible>
    {project.doors.map((d,i)=>editor(d,true,i))}
    {project.windows.map((d,i)=>editor(d,false,i))}
  </>
}
function OpeningEditor({item,isDoor,index,walls,length,ceiling,onOpenings}:{item:Door|WindowSpec;isDoor:boolean;index:number;walls:{id:string;label:string}[];length:number;ceiling:number;onOpenings:Update}) {
  const update=(patch:Partial<Door & WindowSpec>)=>onOpenings(p=>{const o=(isDoor?p.doors:p.windows).find(o=>o.id===item.id);if(o)Object.assign(o,patch)})
  return <Collapsible icon={<span className="wall-icon"/>} title={item.name??(isDoor?'Door ':'Window ')+(index+1)} summary={item.width+' cm'}>
    <label className="modal-text-field"><span>Wall</span><select value={item.edge} onChange={e=>update({edge:e.target.value})}>{walls.map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</select></label>
    <div className="field-grid">
      <NumberField label="Width" value={item.width} min={10} max={length} step={.1} onChange={width=>update({width})}/>
      <NumberField label="Height" value={item.height} min={10} max={ceiling} step={.1} onChange={height=>update({height})}/>
      <NumberField label="Start offset" value={item.start} min={0} max={length} step={.1} onChange={start=>update({start})}/>
      {'sill' in item&&<NumberField label="Sill height" value={item.sill} max={ceiling} step={.1} onChange={sill=>update({sill})}/>}
    </div>
    {'hinge' in item&&<div className="field-grid">
      <label className="modal-text-field"><span>Hinge</span><select value={item.hinge} onChange={e=>update({hinge:e.target.value as Door['hinge']})}><option value="start">Start</option><option value="end">End</option></select></label>
      <label className="modal-text-field"><span>Swing</span><select value={item.swing} onChange={e=>update({swing:e.target.value as Door['swing']})}><option value="in">Inward</option><option value="out">Outward</option></select></label>
    </div>}
    <button type="button" className="ghost-button" onClick={()=>onOpenings(p=>{if(isDoor)p.doors=p.doors.filter(o=>o.id!==item.id);else p.windows=p.windows.filter(o=>o.id!==item.id)})}><Trash2 size={15}/> Delete opening</button>
  </Collapsible>
}
function BoundaryStructure({ project, onOpenings, onStructural }: {project:Project;onOpenings:Update;onStructural:Update}) {
  const b=project.room.boundary!, fs=frames(b), stats=boundaryStats(b)
  const [selected,setSelected]=useState('')
  const index=Math.max(0,b.wallIds.indexOf(selected)), id=b.wallIds[index], f=fs[index]
  const add=(window:boolean)=>onOpenings(p=>{
    const width=Math.min(window?120:90,Math.max(10,f.length-2*b.thickness))
    const start=(f.length-width)/2
    if(window)p.windows.push(newWindow({edge:id,width,start,height:Math.min(120,p.room.ceiling-85)}))
    else p.doors.push(newDoor({edge:id,width,start,height:Math.min(210,p.room.ceiling)}))
  })
  const open=(item:Door|WindowSpec,isDoor:boolean,i:number)=><OpeningEditor key={item.id} item={item} isDoor={isDoor} index={i} onOpenings={onOpenings} ceiling={project.room.ceiling}
    length={fs[b.wallIds.indexOf(item.edge??'')]?.length??0} walls={b.wallIds.map((w,i)=>({id:w,label:'Wall '+(i+1)}))}/>
  return <>
    <Collapsible icon={<span className="wall-icon"/>} title="Measured walls" summary={b.wallIds.length+' walls'} open>
      <p>{(stats.area/10000).toFixed(2)} m² · {(stats.perimeter/100).toFixed(2)} m perimeter</p>
      <label className="modal-text-field"><span>Boundary wall</span><select value={id} onChange={e=>setSelected(e.target.value)}>{b.wallIds.map((w,i)=><option key={w} value={w}>Wall {i+1} · {Math.round(fs[i].length*10)/10} cm</option>)}</select></label>
      <NumberField label="Wall thickness" value={b.thickness} min={2} max={60} step={.1} onChange={thickness=>onStructural(p=>{p.room.boundary={...b,thickness}})}/>
      <div className="modal-actions"><button className="ghost-button" type="button" onClick={()=>add(false)}><Plus size={14}/> Door</button><button className="ghost-button" type="button" onClick={()=>add(true)}><Plus size={14}/> Window</button></div>
    </Collapsible>
    {project.doors.map((d,i)=>open(d,true,i))}
    {project.windows.map((d,i)=>open(d,false,i))}
  </>
}
export const checkPolygonStructure=(project:Project)=>{
  if(!project.room.boundary)return null
  try{readBoundary(project.room.boundary);return null}catch(e){return e instanceof Error?e.message:'Invalid wall joins.'}
}
