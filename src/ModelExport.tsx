import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { activeLayout, type Project } from './model'
import { Modal } from './ui'
import { isApartment, spaceAt } from './apartment/walls'
import { AppErrorBoundary } from './ErrorBoundary'
import type { Scene } from 'three'

const Room3D = lazy(() => import('./Room3D'))
type Format = 'glb' | 'gltf' | 'usdz' | 'obj'
type Scope = 'room' | 'structure' | 'furniture' | 'selected'
const apple = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1

export default function ModelExport({ project, selectedId, onClose }: { project: Project; selectedId: string | null; onClose: () => void }) {
  const [format,setFormat]=useState<Format>('glb'),[scope,setScope]=useState<Scope>('room')
  const [ceiling,setCeiling]=useState(false),[openings,setOpenings]=useState(true),[materials,setMaterials]=useState(true)
  const [area,setArea]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[ready,setReady]=useState<{ url:string; name:string } | null>(null)
  const alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const spaces=isApartment(project)?project.room.spaces!:undefined
  // A selection is exported wherever it is.
  const space=scope==='selected'?undefined:spaces?.find(s=>s.id===area)
  const all=activeLayout(project).furniture
  const furniture=useMemo(() => {
    return scope==='structure'?[]:scope==='selected'?all.filter(f=>f.id===selectedId||!!all.find(a=>a.id===selectedId)?.groupId&&f.groupId===all.find(a=>a.id===selectedId)?.groupId):all
  },[scope,all,selectedId])
  // Room3D narrows the scene to the chosen room; this only tells whether there is anything in it.
  const empty=!furniture.some(f=>!space||spaceAt([space],f))
  useEffect(()=>()=>{if(ready)URL.revokeObjectURL(ready.url)},[ready])
  useEffect(()=>{
    if(!busy) return
    const timer = window.setTimeout(()=>{setBusy(false);setError('Model preparation timed out. Try a smaller export scope.')},60000)
    return ()=>window.clearTimeout(timer)
  },[busy])
  const capture=async (scene:Scene)=>{
    try {
      const { encodeModel }=await import('./modelExportFormats')
      const result=await encodeModel(scene,format,materials)
      const name=(project.name.trim().replace(/[^\p{L}\p{N}_-]+/gu,'-')||'room')+(space?'-'+(space.name.trim().replace(/[^\p{L}\p{N}_-]+/gu,'-')||'room'):'')+'-'+scope+'.'+result.ext
      if(alive.current)setReady({url:URL.createObjectURL(result.blob),name})
    } catch (e) { if(alive.current)setError(e instanceof Error?e.message:'Export failed.') }
    finally { if(alive.current)setBusy(false) }
  }
  const structure=scope==='room'||scope==='structure'
  return <Modal title="Export 3D model" subtitle={project.name} onClose={onClose} className="model-export-modal">
    <div className="modal-body">
      <div className="modal-fields">
        {spaces&&<label className="modal-text-field"><span>Area</span><select value={space?area:''} disabled={busy||scope==='selected'} onChange={e=>{setArea(e.target.value);setReady(null);setError('')}}>
          <option value="">Entire apartment</option>{spaces.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>}
        <label className="modal-text-field"><span>File format</span><select value={format} disabled={busy} onChange={e=>{setFormat(e.target.value as Format);setReady(null)}}>
          <option value="glb">GLB</option><option value="gltf">glTF</option><option value="usdz">USDZ</option><option value="obj">OBJ + MTL (.zip)</option>
        </select></label>
        <label className="modal-text-field"><span>Include</span><select value={scope} disabled={busy} onChange={e=>{setScope(e.target.value as Scope);setReady(null)}}>
          <option value="room">{spaces?'Structure and furniture':'Entire room'}</option><option value="structure">{spaces?'Structure only':'Room structure'}</option><option value="furniture">Furniture only</option><option value="selected" disabled={!selectedId}>Selected objects</option>
        </select></label>
      </div>
      <div className="check-grid" style={{marginBlock:12}}>
        <label className="check-row"><input type="checkbox" checked={structure&&ceiling} disabled={busy||!structure} onChange={e=>{setCeiling(e.target.checked);setReady(null)}}/> Ceiling</label>
        <label className="check-row"><input type="checkbox" checked={structure&&openings} disabled={busy||!structure} onChange={e=>{setOpenings(e.target.checked);setReady(null)}}/> Door and window assemblies</label>
        <label className="check-row"><input type="checkbox" checked={materials} disabled={busy} onChange={e=>{setMaterials(e.target.checked);setReady(null)}}/> Materials</label>
      </div>
      <p className="modal-text">{format==='obj'?'OBJ includes material colors. Scene units are metres.':'The exported model uses metres.'} Use Project JSON to keep an editable RoomForm design.</p>
      {error&&<p role="alert" className="modal-error">{error}</p>}
      <div className="modal-actions">
        {ready ? <><a className="primary-button" href={ready.url} download={ready.name}><Download size={16}/> Download {format.toUpperCase()}</a>
          {format==='usdz'&&apple()&&<a className="ghost-button" rel="ar" href={ready.url}><img alt="Preview in AR" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="/>Preview in AR</a>}</>
          : <button type="button" className="primary-button" disabled={busy||!structure&&empty} onClick={()=>{setError('');setBusy(true)}}>{busy?'Preparing model…':'Prepare model'}</button>}
      </div>
    </div>
    {busy&&<div aria-hidden="true" style={{position:'fixed',width:32,height:32,opacity:0,pointerEvents:'none',left:0,top:0}}><AppErrorBoundary onRecover={()=>{setBusy(false);setError('3D rendering is unavailable in this browser.')}}><Suspense fallback={null}>
      <Room3D mode="overview" project={project} furniture={furniture} modelExport={{ structure, ceiling, openings, capture }} exportScope={spaces?{spaceId:space?.id,furnitureOnly:scope==='furniture'}:undefined} />
    </Suspense></AppErrorBoundary></div>}
  </Modal>
}
