import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { newDoor, newWindow, type Door, type Project, type WindowSpec } from './model'
import { frames, boundaryStats, readBoundary } from './roomBoundary'
import { Collapsible, NumberField } from './ui'

type Update = (fn:(p:Project)=>void)=>void
export default function PolygonStructure({ project, onOpenings, onStructural }: {project:Project;onOpenings:Update;onStructural:Update}) {
  const b=project.room.boundary!, fs=frames(b), stats=boundaryStats(b)
  const [selected,setSelected]=useState('')
  const index=Math.max(0,b.wallIds.indexOf(selected)), id=b.wallIds[index], f=fs[index]
  const add=(window:boolean)=>onOpenings(p=>{
    const width=Math.min(window?120:90,Math.max(10,f.length-2*b.thickness))
    const start=(f.length-width)/2
    if(window)p.windows.push(newWindow({edge:id,width,start,height:Math.min(120,p.room.ceiling-85)}))
    else p.doors.push(newDoor({edge:id,width,start,height:Math.min(210,p.room.ceiling)}))
  })
  const open=(item:Door|WindowSpec,isDoor:boolean,i:number)=>{
    const update=(patch:Partial<Door & WindowSpec>)=>onOpenings(p=>{const o=(isDoor?p.doors:p.windows).find(o=>o.id===item.id);if(o)Object.assign(o,patch)})
    const length=fs[b.wallIds.indexOf(item.edge??'')]?.length??0
    return <Collapsible icon={<span className="wall-icon"/>} key={item.id} title={item.name??(isDoor?'Door ':'Window ')+(i+1)} summary={item.width+' cm'}>
      <label className="modal-text-field"><span>Wall</span><select value={item.edge} onChange={e=>update({edge:e.target.value})}>{b.wallIds.map((w,i)=><option key={w} value={w}>Wall {i+1}</option>)}</select></label>
      <div className="field-grid">
        <NumberField label="Width" value={item.width} min={10} max={length} step={.1} onChange={width=>update({width})}/>
        <NumberField label="Height" value={item.height} min={10} max={project.room.ceiling} step={.1} onChange={height=>update({height})}/>
        <NumberField label="Start offset" value={item.start} min={0} max={length} step={.1} onChange={start=>update({start})}/>
        {'sill' in item&&<NumberField label="Sill height" value={item.sill} max={project.room.ceiling} step={.1} onChange={sill=>update({sill})}/>}
      </div>
      {'hinge' in item&&<div className="field-grid">
        <label className="modal-text-field"><span>Hinge</span><select value={item.hinge} onChange={e=>update({hinge:e.target.value as Door['hinge']})}><option value="start">Start</option><option value="end">End</option></select></label>
        <label className="modal-text-field"><span>Swing</span><select value={item.swing} onChange={e=>update({swing:e.target.value as Door['swing']})}><option value="in">Inward</option><option value="out">Outward</option></select></label>
      </div>}
      <button type="button" className="ghost-button" onClick={()=>onOpenings(p=>{if(isDoor)p.doors=p.doors.filter(o=>o.id!==item.id);else p.windows=p.windows.filter(o=>o.id!==item.id)})}><Trash2 size={15}/> Delete opening</button>
    </Collapsible>
  }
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
