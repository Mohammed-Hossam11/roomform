import test from 'node:test'
import assert from 'node:assert/strict'
import { box, resize, outline, lengthOf, snap, shapesOf, roomOf, conflicts, bounds } from '../src/draftGeometry.ts'
const rect=box({x:5,y:10},{x:130,y:110})
test('measured bedroom, area, perimeter and lock conflict',()=>{
 const wide=resize(rect,0,520)
 assert.equal(outline(wide).ready,false)
 const room=resize(wide,1,320)
 assert.deepEqual(room.map(lengthOf),[520,320,520,320])
 assert.deepEqual(outline(room),{area:166400,perimeter:1680,rectangle:true,ready:true})
 assert.equal(resize(room,2,490),null)
 assert.ok(resize(room,2,520))
 assert.equal(lengthOf(rect[0]),125)
})
test('mm precision, angled lengths and rigid neighbours',()=>{
 const line=[{a:{x:0,y:0},b:{x:3,y:4}},{a:{x:3,y:4},b:{x:4,y:4},locked:true}]
 const result=resize(line,0,324.1)
 assert.ok(Math.abs(lengthOf(result[0])-324.1)<1e-6)
 assert.deepEqual(result[0].b,result[1].a)
 assert.equal(lengthOf(result[1]),1)
 assert.equal(outline(result),null)
 for(const n of [0,-1,Infinity,NaN])assert.equal(resize(line,0,n),null)
})
test('snap and reject self-intersecting shapes',()=>{
 assert.deepEqual(snap({x:6,y:11},rect,4),rect[0].a)
 assert.deepEqual(snap({x:100,y:11},rect,4,rect[0].a),{x:100,y:10})
 const [a,b,c,d]=rect.map(e=>e.a)
 assert.equal(outline([{a,b:c},{a:c,b},{a:b,b:d},{a:d,b:a}]),null)
})

test('a table or wardrobe next to the room never hides the room area',()=>{
 const room=resize(resize(box({x:0,y:0},{x:125,y:100}),0,520),1,320)
 const wardrobe=box({x:700,y:0},{x:940,y:60})
 const open=[{a:{x:1000,y:0},b:{x:1300,y:0}},{a:{x:1300,y:0},b:{x:1300,y:200}}]
 const shapes=shapesOf([...room,...wardrobe,...open])
 assert.equal(shapes.length,3)
 const main=roomOf(shapes)
 assert.equal(main.stats.area,166400)
 assert.equal(main.stats.ready,true)
 assert.deepEqual([main.bounds.width,main.bounds.depth],[520,320])
 assert.equal(shapes.filter(s=>s.closed).length,2)
 assert.equal(shapes.find(s=>!s.closed).length,500)
})
test('irregular L-shaped room has exact area but is not a rectangle',()=>{
 const pts=[[0,0],[600,0],[600,250],[400,250],[400,400],[0,400],[0,0]]
 const l=pts.slice(1).map((p,i)=>({a:{x:pts[i][0],y:pts[i][1]},b:{x:p[0],y:p[1]}}))
 const o=outline(l)
 assert.equal(o.area,210000)
 assert.equal(o.rectangle,false)
 assert.equal(o.ready,false)
})
test('conflicts names the confirmed edges that block a change and drift never leaks',()=>{
 const room=resize(resize(box({x:3.3,y:7.7},{x:128.1,y:111.9}),0,520),1,320)
 assert.deepEqual(conflicts(room,2,490),[0])
 const b=bounds(room)
 assert.equal(b.width,520);assert.equal(b.depth,320)
 for(const e of room)for(const v of [e.a.x,e.a.y,e.b.x,e.b.y])assert.equal(v,Math.round(v*1e4)/1e4)
})
test('unit conversion: 5.2 m, 520 cm and 5200 mm are one length',()=>{
 const f={mm:.1,cm:1,m:100}
 assert.equal(Math.round(5.2*f.m*10)/10,520)
 assert.equal(Math.round(5200*f.mm*10)/10,520)
 assert.equal(Math.round(3.205*f.m*10)/10,320.5)
 assert.equal(Math.round(3205*f.mm*10)/10,320.5)
})

test('a wardrobe drawn from a room corner stays a separate shape and never blocks the room',()=>{
 const grouped=(edges,group)=>edges.map(e=>({...e,group}))
 const room=grouped(resize(resize(box({x:0,y:0},{x:125,y:100}),0,520),1,320),1)
 const wardrobe=grouped(box({x:0,y:0},{x:240,y:60}),2)          // shares the top-left vertex
 const all=[...room,...wardrobe.map((e,i)=>i===0?{...e,locked:true}:e)]
 const shapes=shapesOf(all)
 assert.equal(shapes.length,2)
 assert.equal(roomOf(shapes).stats.area,166400)
 const wider=resize(all,0,500)                                  // room width 500 with a confirmed wardrobe
 assert.ok(wider)
 assert.equal(lengthOf(wider[0]),500)
 assert.equal(lengthOf(wider[4]),240)
 assert.deepEqual(wider[4].a,{x:0,y:0})
 assert.equal(roomOf(shapesOf(wider)).stats.area,160000)
})
