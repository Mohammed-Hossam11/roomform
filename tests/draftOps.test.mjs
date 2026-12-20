import test from 'node:test'
import assert from 'node:assert/strict'
import {parseMm,formatMm,newDoc,newRect,newPoly,newCircle,newWardrobe,areaOf,perimeterOf,migrateV1,corners} from '../src/draft/model.ts'
import {setMeasurement,addOpening,openingRemain,gapDim,setDim,evalDim,cutoutOffsets,setCutoutOffset,netArea,cutoutIssues,roomSummaries,deleteEntities,rotateEntity,duplicateEntities,measurables,validateOpening} from '../src/draft/ops.ts'
const must=r=>{assert.equal(r.ok,true,r.message);return r.doc}
const mm=(t,u)=>parseMm(t,u)
test('TEST 6: 3.240 m = 324 cm = 3240 mm exactly, and formatting round-trips',()=>{
 assert.equal(mm('3.240','m'),3240);assert.equal(mm('3,24','m'),3240);assert.equal(mm('324','cm'),3240);assert.equal(mm('3240','mm'),3240)
 assert.equal(mm('324.5','cm'),3245);assert.equal(mm('0.001','m'),1);assert.equal(mm('3.2405','m'),null);assert.equal(mm('324.55','cm'),null);assert.equal(mm('12.5','mm'),null);assert.equal(mm('','cm'),null);assert.equal(mm('abc','cm'),null)
 assert.equal(formatMm(3240,'m'),'3.24');assert.equal(formatMm(3240,'cm'),'324');assert.equal(formatMm(3245,'cm'),'324.5');assert.equal(formatMm(3240,'mm'),'3240');assert.equal(formatMm(5,'m'),'0.005')
 for(const v of [1,9,10,999,1000,3240,5200,123456])for(const u of ['mm','cm','m']){const t=formatMm(v,u);if(u!=='cm'||v%1===0)assert.equal(mm(t,u),v,`${v} ${u}`)}
 // 0.1+0.2 style drift must never appear
 assert.equal(mm('0.3','m'),300);assert.equal(mm('4.35','m'),4350)
})
test('TEST 1: 520x320 bedroom with a 90 cm door at 368 cm leaves 62 cm',()=>{
 let doc=newDoc('Bedroom','room');const room=newRect(0,0,520,320,'room','Bedroom');room.h=280;doc.entities.push(room)
 assert.equal(areaOf(room),166400);assert.equal(perimeterOf(room),1680)
 const {rooms,combined}=roomSummaries(doc);assert.equal(rooms.length,1);assert.equal(combined,166400);assert.equal(rooms[0].volume/1e6,16.64*2.8)
 const door={kind:'door',id:'d1',name:'Door',role:'opening',host:room.id,side:'top',offset:368,width:90,height:210,sill:0,hinge:'start',swing:'in'}
 doc=must(addOpening(doc,door))
 assert.equal(openingRemain(doc,doc.entities.find(e=>e.id==='d1')),62)
 // moving the door by its remaining distance
 doc=must(setMeasurement(doc,{kind:'opRemain',id:'d1'},mm('62','cm'),{unit:'cm'}));assert.equal(doc.entities.find(e=>e.id==='d1').offset,368)
 // widening the door past the wall is refused with an explanation
 const r=setMeasurement(doc,{kind:'opWidth',id:'d1'},mm('160','cm'));assert.equal(r.ok,false);assert.match(r.message,/does not fit/)
 // shrinking the room under the door is refused too
 const r2=setMeasurement(doc,{kind:'rectW',id:room.id},mm('400','cm'));assert.equal(r2.ok,false);assert.match(r2.message,/no longer fit/)
 // furniture added later never changes the room
 doc={...doc,entities:[...doc.entities,newRect(10,10,160,200,'furniture','Bed')]}
 assert.equal(areaOf(doc.entities[0]),166400)
})
test('TEST 3: irregular L room 600x400 minus 200x150 = 21 m2, 20 m perimeter',()=>{
 const l=newPoly([{x:0,y:0},{x:600,y:0},{x:600,y:250},{x:400,y:250},{x:400,y:400},{x:0,y:400}],true,'room','L room')
 assert.equal(areaOf(l),210000);assert.equal(perimeterOf(l),2000)
 let doc={...newDoc('L'),entities:[l]}
 // confirming an edge grows the shape consistently and stays a valid outline
 doc=must(setMeasurement(doc,{kind:'polyEdge',id:l.id,index:0},mm('620','cm')))
 const p=doc.entities[0];assert.equal(p.pts[1].x,620);assert.equal(p.me[0].mm,6200);assert.ok(areaOf(p)>210000)
})
test('TEST 4: countertop 300x65 with 80x45 sink, offsets and areas',()=>{
 const top=newRect(100,100,300,65,'furniture','Countertop');const sink=newRect(160,110,80,45,'cutout','Sink');sink.parent=top.id
 let doc={...newDoc('Kitchen','countertop'),entities:[top,sink]}
 const o=cutoutOffsets(doc,sink);assert.deepEqual(o,{left:60,right:160,rear:10,front:10})
 const n=netArea(doc,top.id);assert.equal(n.gross/1e4,1.95);assert.equal(Math.round(n.net)/1e4,1.59)
 assert.deepEqual(cutoutIssues(doc),[])
 // set the left offset: the sink moves, its size and the countertop stay
 doc=must(setMeasurement(doc,{kind:'cutout',id:sink.id,side:'left'},mm('100','cm')))
 const s2=doc.entities[1];assert.equal(s2.x,200);assert.equal(s2.w,80);assert.deepEqual(cutoutOffsets(doc,s2),{left:100,right:120,rear:10,front:10})
 // outside the countertop is refused
 const bad=setCutoutOffset(doc,sink.id,'left',230);assert.equal(bad.ok,false);assert.match(bad.message,/sticks out/)
 // a round hob next to it must not overlap
 const hob=newCircle({x:265,y:132},20,'cutout','Hob');hob.parent=top.id;doc={...doc,entities:[...doc.entities,hob]}
 assert.ok(cutoutIssues(doc).length>0);assert.ok(cutoutIssues(doc)[0].message.includes('overlap'))
 // deleting the countertop deletes its cutouts
 assert.equal(deleteEntities(doc,[top.id]).entities.length,0)
})
test('TEST 5: a 32 cm wall gap moves only the wardrobe; undo is a plain snapshot',()=>{
 const room=newRect(0,0,520,320,'room','Room'),w=newWardrobe(50,100);w.mw=null
 const doc0={...newDoc('R','room'),entities:[room,w]}
 // pin the gap between the wardrobe's top edge and the room's top wall
 const dim=gapDim(doc0,w.id,0,room.id,0,'a');const doc1={...doc0,dims:[dim]}
 assert.equal(evalDim(doc1,dim).value,100)
 const r=setDim(doc1,dim.id,mm('32','cm'));const doc2=must(r)
 const w2=doc2.entities[1];assert.equal(w2.y,32);assert.equal(w2.x,50);assert.equal(w2.w,240);assert.equal(w2.d,60);assert.equal(w2.h,280)
 assert.deepEqual(doc2.entities[0],doc1.entities[0]);assert.equal(doc2.dims[0].meas.mm,320);assert.match(r.note,/Wardrobe moved/)
 assert.equal(evalDim(doc2,doc2.dims[0]).value,32)
 assert.equal(doc1.entities[1].y,100)               // the previous snapshot is untouched (undo)
 // locked mover is refused with an explanation
 const locked={...doc1,entities:[room,{...w,locked:true}]};const rl=setDim(locked,dim.id,320);assert.equal(rl.ok,false);assert.match(rl.message,/locked/)
 // pin the other object instead: now the room would move, wardrobe stays
 const rev={...dim,moves:'b'};const doc3=must(setDim({...doc1,dims:[rev]},rev.id,320))
 assert.equal(doc3.entities[1].y,100);assert.equal(doc3.entities[0].y,68)
 // a rotated room still measures perpendicular to its wall
 const rr={...room,rot:90};const rot={...doc0,entities:[rr,{...w,rot:90,x:420,y:50}],};assert.ok(evalDim({...rot,dims:[dim]},dim).value>0)
})
test('rect size, rotate, duplicate, measurables and conflict states',()=>{
 let doc={...newDoc('x'),entities:[newRect(0,0,125,100,'room','Room')]};const id=doc.entities[0].id
 doc=must(setMeasurement(doc,{kind:'rectW',id},mm('520','cm')));doc=must(setMeasurement(doc,{kind:'rectD',id},mm('3.200','m'),{unit:'m'}))
 assert.equal(areaOf(doc.entities[0]),166400);assert.equal(doc.entities[0].mw.mm,5200);assert.equal(doc.entities[0].md.unit,'m')
 const ms=measurables(doc);assert.equal(ms.length,2);assert.ok(ms.every(m=>m.status==='confirmed'&&m.mm>0))
 const rot=must(rotateEntity(doc,id,90));const c=corners(rot.entities[0]);assert.equal(c[1].x,rot.entities[0].x);assert.equal(areaOf(rot.entities[0]),166400)
 const dup=duplicateEntities(doc,[id]);assert.equal(dup.doc.entities.length,2);assert.notEqual(dup.ids[0],id)
 assert.equal(setMeasurement(doc,{kind:'rectW',id},0).ok,false);assert.equal(setMeasurement(doc,{kind:'rectW',id:'nope'},100).ok,false)
 assert.equal(validateOpening(doc,{kind:'door',id:'q',name:'D',role:'opening',host:id,side:'top',offset:0,width:5,height:210,sill:0,hinge:'start',swing:'in'}),'The opening is too narrow (minimum 10 cm).')
})
test('rooms combine without double counting overlapping spaces',()=>{
 const a=newRect(0,0,500,300,'room','A'),b=newRect(400,0,300,300,'room','B')
 const s=roomSummaries({...newDoc('x'),entities:[a,b]});assert.equal(s.combined,150000+90000-30000);assert.equal(s.overlap,true)
 const c=newRect(600,0,100,100,'room','C');assert.equal(roomSummaries({...newDoc('x'),entities:[a,c]}).overlap,false)
})
test('v1 sketches migrate with confirmations preserved and no data loss',()=>{
 const rect=(x,y,w,d,g,lockW,lockD)=>[{a:{x,y},b:{x:x+w,y},group:g,locked:lockW},{a:{x:x+w,y},b:{x:x+w,y:y+d},group:g,locked:lockD},{a:{x:x+w,y:y+d},b:{x,y:y+d},group:g},{a:{x,y:y+d},b:{x,y},group:g}]
 const docs=migrateV1([{name:'Bedroom',edges:[...rect(0,0,520,320,1,true,true),...rect(10,10,240,60,2)]},{name:'L',edges:[{a:{x:0,y:0},b:{x:600,y:0}},{a:{x:600,y:0},b:{x:600,y:250}},{a:{x:600,y:250},b:{x:400,y:250}},{a:{x:400,y:250},b:{x:400,y:400}},{a:{x:400,y:400},b:{x:0,y:400}},{a:{x:0,y:400},b:{x:0,y:0}}]},{name:'empty',edges:[]}])
 assert.equal(docs.length,3);const [bed,l,e]=docs
 assert.equal(bed.entities.length,2);const room=bed.entities.find(x=>x.role==='room');assert.equal(room.w,520);assert.equal(room.mw.mm,5200);assert.equal(room.md.mm,3200);assert.equal(bed.entities.find(x=>x!==room).mw,null)
 assert.equal(l.entities.length,1);assert.equal(l.entities[0].kind,'poly');assert.equal(l.entities[0].closed,true);assert.equal(areaOf(l.entities[0]),210000);assert.equal(l.entities[0].role,'room')
 assert.equal(e.entities.length,0)
})

test('TEST 3b: typing every wall of an L room keeps it a clean L (21 m2 / 20 m), confirmed walls never change silently',()=>{
 const l=newPoly([{x:0,y:0},{x:300,y:0},{x:300,y:125},{x:200,y:125},{x:200,y:200},{x:0,y:200}],true,'room','L')
 let doc={...newDoc('x'),entities:[l]}
 for(const [i,v] of [[0,'600'],[1,'250'],[2,'200'],[3,'150'],[4,'400']]){doc=must(setMeasurement(doc,{kind:'polyEdge',id:l.id,index:i},mm(v,'cm')))}
 const p=doc.entities[0]
 assert.equal(areaOf(p),210000);assert.equal(perimeterOf(p),2000);assert.equal(p.me.filter(Boolean).length,5)
 const lens=p.pts.map((a,i)=>{const b=p.pts[(i+1)%6];return Math.hypot(b.x-a.x,b.y-a.y)});assert.deepEqual(lens,[600,250,200,150,400,400])
 // every wall is axis-aligned still
 assert.ok(p.pts.every((a,i)=>{const b=p.pts[(i+1)%6];return a.x===b.x||a.y===b.y}))
 // changing a confirmed wall that would drag another confirmed wall along is refused with the walls named
 const r=setMeasurement(doc,{kind:'polyEdge',id:l.id,index:0},mm('700','cm'));assert.equal(r.ok,false);assert.match(r.message,/confirmed/)
 // unlocking applies it explicitly
 const u=must(setMeasurement(doc,{kind:'polyEdge',id:l.id,index:0},mm('700','cm'),{unlock:true}));assert.equal(u.entities[0].me[0].mm,7000)
})
test('rectangles drawn as outlines keep opposite walls equal',()=>{
 const r=newPoly([{x:0,y:0},{x:520,y:0},{x:520,y:320},{x:0,y:320}],true,'room','R')
 let doc={...newDoc('x'),entities:[r]};doc=must(setMeasurement(doc,{kind:'polyEdge',id:r.id,index:0},mm('500','cm')))
 assert.equal(areaOf(doc.entities[0]),160000);const bad=setMeasurement(doc,{kind:'polyEdge',id:r.id,index:2},mm('480','cm'));assert.equal(bad.ok,false)
})
