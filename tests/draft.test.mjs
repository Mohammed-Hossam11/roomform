import test from 'node:test'
import assert from 'node:assert/strict'
import { box, resize, outline, lengthOf, snap } from '../src/draftGeometry.ts'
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
