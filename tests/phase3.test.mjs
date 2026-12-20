import test from 'node:test'
import assert from 'node:assert/strict'
import { newDoc, newPoly, newRect, newWardrobe, meas } from '../src/draft/model.ts'
import { planRoom } from '../src/draft/convert.ts'
import { newOpening, gapDim } from '../src/draft/ops.ts'
import { inside, fitOpenings, clampInside } from '../src/geometry.ts'
import { createRoom, initialStudio, loadStudio, normalizeProject, saveStudio, STUDIO_KEY } from '../src/model.ts'
import { containsFootprint, frames, readBoundary } from '../src/roomBoundary.ts'
import { polygonWalls } from '../src/roomSurfaces.ts'
import { dimItems } from '../src/draft/dimsLayout.ts'
import { arcThrough, constrain, edgeAngle } from '../src/draft/cad.ts'
import { defaultExportOptions, docToSvg } from '../src/draft/exporter.ts'
import { convertToPoly } from '../src/draft/edit.ts'

const pts = pairs => pairs.map(([x,y])=>({x,y}))
const lShape = [[0,0],[600,0],[600,250],[400,250],[400,400],[0,400]]
const docWith = (...entities) => ({ ...newDoc('Fixture','room'), entities })
const convert = (doc, options) => {
  const r=planRoom(doc,undefined,options)
  assert.ok(r.ok,r.reason)
  return r.plan
}
const roomOf = p => ({ width:p.width, depth:p.depth, ceiling:p.ceiling, boundary:p.boundary })

test('rectangular 520 × 320 bedroom preserves the 368 / 90 / 62 opening and saved IDs',()=>{
  const host = newRect(8,20,520,320,'room','Bedroom')
  const door = {...newOpening('door',host.id,'top',368,520),offset:368,width:90}
  const p = convert(docWith(host,door))
  assert.deepEqual([p.area,p.perimeter,p.ceiling],[166400,1680,280])
  const d=p.doors[0], f=frames(p.boundary)[0]
  assert.deepEqual([d.start,d.width,f.length-d.start-d.width],[368,90,62])
  const room=createRoom('Fixture','bedroom',roomOf(p))
  room.doors=p.doors;room.windows=p.windows
  assert.equal(fitOpenings(room),null)
  const loaded=normalizeProject(JSON.parse(JSON.stringify(room)),true)
  assert.deepEqual(loaded.room.boundary,p.boundary)
  assert.equal(loaded.doors[0].edge,d.edge)
  assert.equal(createRoom('Ordinary','bedroom',{width:520,depth:320,ceiling:280}).windows.length,1)
})

test('L room uses exact 21 m² and 20 m, partitions walls around true holes, excludes the notch',()=>{
  for(const ring of [lShape,[...lShape].reverse()]){
    const host=newPoly(pts(ring),true,'room','L room')
    const door={...newOpening('door',host.id,0,150,600),offset:45,width:90}
    const good=newRect(50,60,80,55,'furniture','Desk')
    const bad=newRect(460,310,90,45,'furniture','Side table')
    const p=convert(docWith(host,door,good,bad))
    assert.deepEqual([p.area,p.perimeter,p.boundary.wallIds.length],[210000,2000,6])
    assert.deepEqual(p.furniture.map(f=>f.name),['Desk'])
    assert.match(p.skipped[0],/Side table.*outside/)
    const room={...createRoom('L','custom',roomOf(p)),doors:p.doors,windows:p.windows}
    const parts=polygonWalls(room)[0].parts
    assert.deepEqual(parts.map(({start,end,bottom,top})=>[start,end,bottom,top]),[[0,45,0,280],[45,135,210,280],[135,frames(p.boundary)[0].length,0,280]])
    assert.equal(clampInside({...p.furniture[0],x:490,y:335},room),null)
  }
})

test('4 cm by 2 cm closure conflict, confirmed values and reviewable two-axis correction',()=>{
  const host=newPoly(pts([[0,0],[300,0],[450,0],[450,160],[360,160],[360,290],[0,290]]),true,'room','Recessed')
  host.me=[meas(3000,'cm'),null,null,meas(860,'cm'),meas(1320,'cm'),meas(3600,'cm'),meas(2900,'cm')]
  const door={...newOpening('door',host.id,0,30,300),width:90,offset:30}
  const wardrobe=newRect(20,220,300,60,'furniture','Wardrobe')
  const table=newRect(250,60,65,45,'furniture','Table')
  const doc=docWith(host,door,wardrobe,table)
  const r=planRoom(doc)
  assert.equal(r.ok,false)
  assert.deepEqual([r.closure.dx,r.closure.dy],[4,2])
  assert.deepEqual(r.closure.proposal.edges,[{index:1,cm:146},{index:2,cm:158}])
  assert.equal(host.pts[2].x,450)
  const reviewed=r.closure.proposal.doc
  const p=convert(reviewed)
  assert.deepEqual(p.room.me,host.me)
  assert.equal(p.furniture.length,2)
  assert.equal(p.doors.length,1)
})

test('preserves usable angled boundaries, rejects crossings, bad joins and footprints over narrow U notches',()=>{
  const valid=newPoly(pts([[0,0],[410,15],[500,320],[280,390],[0,300]]),true,'room')
  assert.equal(convert(docWith(valid)).boundary.vertices.length,5)
  assert.match(planRoom(docWith(newPoly(pts([[0,0],[400,400],[400,0],[0,400]]),true,'room'))).reason,/intersect|overlap/)
  const u=pts([[0,0],[450,0],[450,400],[300,400],[300,120],[280,120],[280,400],[0,400]])
  assert.equal(containsFootprint(u,pts([[250,180],[340,180],[340,230],[250,230]])),false)
  const acute=pts([[500,370],[420,570],[310,370],[310,350],[90,310]])
  assert.throws(()=>readBoundary({vertices:acute.map((p,i)=>({...p,id:String(i)})),wallIds:acute.map((_,i)=>String(i)),thickness:40}),/corner join/)
})

test('furnished conversion preserves names, measured dimensions, rotation, and 80 × 45 counter cutout',()=>{
  const host=newRect(0,0,650,500,'room','Furnished')
  const bedA=newRect(20,100,120,180,'furniture','Bed 1'),bedB=newRect(230,95,105,195,'furniture','Bed 2');bedB.rot=12
  const deskA=newRect(370,50,80,60,'furniture','Desk 1'),deskB=newRect(490,50,80,60,'furniture','Desk 2')
  const wardrobe=newWardrobe(20,380);wardrobe.compartments=[{width:60,shelves:2,drawers:1,hanging:true},...Array.from({length:3},()=>({width:60,shelves:0,drawers:0,hanging:false}))]
  const side=newRect(164,105,40,45,'furniture','Side table')
  const counter=newRect(310,333,300,65,'furniture','Countertop')
  const sink={...newRect(370,343,80,45,'cutout','Sink'),parent:counter.id}
  const window={...newOpening('window',host.id,'left',310,500),offset:310}
  const door={...newOpening('door',host.id,'top',520,650),offset:520}
  const p=convert(docWith(host,bedA,bedB,deskA,deskB,wardrobe,side,counter,sink,door,window))
  assert.deepEqual(p.furniture.map(f=>f.name), ['Bed 1','Bed 2','Desk 1','Desk 2','Wardrobe','Side table','Countertop'])
  assert.deepEqual([p.doors.length,p.windows.length],[1,1])
  assert.deepEqual(p.furniture.slice(0,4).map(f=>[f.kind,f.rotation]),[['bed',0],['bed',12],['desk',0],['desk',0]])
  assert.equal(p.furniture[4].draftWardrobe.compartments[0].drawers,1)
  assert.deepEqual(p.furniture[6].draftCutouts[0],pts([[-90,-22.5],[-10,-22.5],[-10,22.5],[-90,22.5]]))
  assert.ok(p.furniture.every(f=>inside(f,{room:roomOf(p)})))
})

test('room opening location remains unchanged when changing a rect to a polygon',()=>{
  const r=newRect(0,0,520,320,'room'), o={...newOpening('door',r.id,'bottom',52,520),offset:52,width:90,hinge:'start'}
  const d=docWith(r,o), direct=convert(d), converted=convertToPoly(d,r.id)
  assert.ok(converted.ok)
  assert.deepEqual(convert(converted.doc).doors,direct.doors)
})

test('dimension modes retain equal-length walls, aligned gaps and exact projected lengths',()=>{
  const host=newPoly(pts(lShape),true,'room'), desk=newRect(40,32,70,35,'furniture','Desk')
  const doc=docWith(host,desk)
  doc.dims=[gapDim(doc,desk.id,0,host.id,0)]
  assert.equal(dimItems(doc,'hidden',[],'cm').length,0)
  assert.equal(dimItems(doc,'minimal',[],'cm').length,6)
  assert.equal(dimItems(doc,'selected',[],'cm').length,0)
  assert.equal(dimItems(doc,'selected',[desk.id],'cm').length,3)
  const gap=dimItems(doc,'all',[],'cm').find(i=>i.key.startsWith('dim:'))
  assert.deepEqual([gap.a.x,gap.b.x,gap.text],[75,75,'32 cm'])
  assert.equal(dimItems(doc,'hidden',[],'cm',gap.key).length,1)
})

test('three-point arc and constraints preserve confirmed line lengths',()=>{
  const arc=arcThrough(...pts([[0,0],[40,40],[80,0]]))
  assert.deepEqual([arc.c.x,arc.c.y,arc.r],[40,0,40])
  const a=newPoly(pts([[0,0],[30,40]]),false),b=newPoly(pts([[10,60],[110,60]]),false)
  a.me[0]=meas(500,'cm')
  const d=docWith(a,b), A={id:a.id,index:0},B={id:b.id,index:0}
  assert.equal(constrain(d,'equal',A,B).ok,false)
  const r=constrain(d,'perpendicular',A,B);assert.ok(r.ok)
  assert.equal(edgeAngle(r.doc,A,B),90)
})

test('compact print keeps room dimensions and emits valid opening markup',()=>{
  const room=newRect(0,0,520,320,'room','Bedroom'), desk=newRect(90,110,113,61,'furniture','Desk')
  const opening={...newOpening('door',room.id,'top',360,520),offset:360}
  const doc=docWith(room,desk,opening)
  const opts={...defaultExportOptions(),furnitureDimensions:false}
  const {svg}=docToSvg(doc,opts)
  assert.match(svg,/>520 cm<\/text>/)
  assert.doesNotMatch(svg,/>113 cm<\/text>/)
  assert.match(svg,/<line [^>]*stroke-linecap="butt"\/>/)
  assert.doesNotMatch(svg,/<line [^>]*stroke-linecap=[^>]*stroke-linecap=/)
})

test('malformed geometry is backed up before partially recovered studio is persisted',()=>{
  const old=globalThis.localStorage, memory=new Map()
  globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}
  try {
    const original=initialStudio()
    const broken={...original.rooms[0],id:'bad',room:{...original.rooms[0].room,boundary:{vertices:[]}}}
    original.rooms.push(broken)
    const raw=JSON.stringify(original)
    memory.set(STUDIO_KEY,raw)
    const loaded=loadStudio()
    assert.equal(loaded.studio.rooms.length,1)
    assert.ok([...memory].some(([k,v])=>k.startsWith(STUDIO_KEY+'-backup-')&&v===raw))
    assert.equal(saveStudio(loaded.studio),true)
    assert.equal(loadStudio().studio.rooms.length,1)
  } finally { if(old===undefined)delete globalThis.localStorage;else globalThis.localStorage=old }
})
