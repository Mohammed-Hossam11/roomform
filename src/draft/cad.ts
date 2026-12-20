import { byId, corners, tidyPt, uid, type Arc, type Doc, type Entity, type Point } from './model'
import { dist } from './geom'
import type { Result } from './ops'

export type EdgeRef = { id: string; index: number }
export type Rule = 'horizontal' | 'vertical' | 'equal' | 'parallel' | 'perpendicular' | 'coincident'
export type Constraint = { rule: Rule; a: EdgeRef; b?: EdgeRef }
export function edge(doc: Doc, ref: EdgeRef): [Point, Point] | null {
  const e=byId(doc,ref.id)
  const pts=e?.kind==='poly'?e.pts:e?.kind==='rect'||e?.kind==='wardrobe'?corners(e):null
  if (!pts?.[ref.index] || e?.kind==='poly'&&!e.closed&&ref.index>=pts.length-1) return null
  return [pts[ref.index],pts[(ref.index+1)%pts.length]]
}
const tangent = (e:[Point,Point]) => ({x:e[1].x-e[0].x,y:e[1].y-e[0].y})
export function edgeAngle(doc:Doc,a:EdgeRef,b:EdgeRef) {
  const A=edge(doc,a),B=edge(doc,b)
  if(!A||!B)return null
  const u=tangent(A),v=tangent(B)
  return Math.atan2(Math.abs(u.x*v.y-u.y*v.x),u.x*v.x+u.y*v.y)*180/Math.PI
}
export function arcThrough(a:Point,b:Point,c:Point): Arc | null {
  const x=b.x-a.x,y=b.y-a.y,u=c.x-a.x,v=c.y-a.y,den=2*(x*v-y*u)
  if (Math.abs(den)<.001) return null
  const origin=tidyPt({x:a.x+((x*x+y*y)*v-(u*u+v*v)*y)/den,y:a.y+(x*(u*u+v*v)-u*(x*x+y*y))/den})
  const angle=(p:Point)=>(Math.atan2(p.y-origin.y,p.x-origin.x)*180/Math.PI+360)%360
  const [s,m,t]=[angle(a),angle(b),angle(c)]
  const forward=(m-s+360)%360<(t-s+360)%360
  return { id:uid(),kind:'arc',c:origin,r:dist(origin,a),a0:forward?s:t,a1:forward?t:s,name:'Arc',role:'reference' }
}
export function conflictingRule(doc:Doc) {
  return doc.constraints?.find(c=>{
    const a=edge(doc,c.a),b=c.b&&edge(doc,c.b)
    if(!a)return true
    const u=tangent(a)
    if(c.rule==='horizontal')return Math.abs(u.y)>.05
    if(c.rule==='vertical')return Math.abs(u.x)>.05
    if(!b)return true
    if(c.rule==='equal')return Math.abs(dist(...a)-dist(...b))>.05
    if(c.rule==='coincident')return dist(a[0],b[0])>.05
    const angle=edgeAngle(doc,c.a,c.b!)
    return angle===null|| (c.rule==='parallel'?Math.min(angle,180-angle)>.05:Math.abs(angle-90)>.05)
  })
}
export function constrain(doc:Doc,rule:Rule,a:EdgeRef,b?:EdgeRef, degrees?:number):Result {
  const A=edge(doc,a),B=b&&edge(doc,b),e=byId(doc,a.id)
  const err=(message:string):Result=>({ok:false,message,ids:[a.id]})
  if(!A||!e||e.kind!=='poly'||e.closed||e.pts.length!==2||e.locked) return err('Use an unlocked single line as the edge to change.')
  if(b&&(!B||b.id===a.id))return err('Choose a different reference edge.')
  const len=dist(...A),u=tangent(A),heading=Math.atan2(u.y,u.x),v=B&&tangent(B)
  const base=v?Math.atan2(v.y,v.x):0
  const angle=degrees!==undefined?base+degrees*Math.PI/180:rule==='horizontal'?Math.cos(heading)>=0?0:Math.PI:rule==='vertical'?Math.sin(heading)>=0?Math.PI/2:-Math.PI/2:
    rule==='parallel'?base+(Math.cos(heading-base)<0?Math.PI:0):rule==='perpendicular'?base+(Math.sin(heading-base)<0?-Math.PI/2:Math.PI/2):heading
  const length=rule==='equal'&&B?dist(...B):len
  const start=rule==='coincident'&&B?B[0]:A[0]
  const end=tidyPt({x:start.x+length*Math.cos(angle),y:start.y+length*Math.sin(angle)})
  if(e.me[0]&&Math.abs(dist(start,end)-e.me[0].mm/10)>.05)return err('The change would alter a confirmed length.')
  const entity:Entity={...e,pts:[start,end]}
  const next={...doc,updated:Date.now(),entities:doc.entities.map(x=>x.id===e.id?entity:x),constraints:degrees!==undefined?doc.constraints:[...(doc.constraints??[]),{rule,a,b}]}
  const conflict=conflictingRule(next)
  return conflict?err('Conflicts with an existing '+conflict.rule+' constraint. Remove it before editing.'):{ok:true,doc:next}
}
