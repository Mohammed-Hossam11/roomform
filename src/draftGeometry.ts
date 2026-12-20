export type Point = { x:number; y:number }
/** `group` ties together the four edges of one drawn rectangle, so a wardrobe sharing a room corner stays a separate shape. */
export type Edge = { a:Point; b:Point; locked?:boolean; group?:number }
export const distance = (a:Point,b:Point)=>Math.hypot(b.x-a.x,b.y-a.y)
export const lengthOf = ({a,b}:Edge)=>distance(a,b)
const same = (a:Point,b:Point)=>distance(a,b)<1e-6
export function box(a:Point,b:Point):Edge[]{
  const corners=[a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}]
  return corners.map((p,i)=>({a:p,b:corners[(i+1)%4]}))
}
export function snap(p:Point,edges:Edge[],radius:number,start?:Point){
  let best=p
  for(const {a,b} of edges) for(const q of [a,b]){
    const d=distance(p,q)
    if(d<radius){best=q;radius=d}
  }
  if(best!==p||!start)return best
  const dx=Math.abs(p.x-start.x),dy=Math.abs(p.y-start.y)
  if(dx<dy*.14)return {...p,x:start.x}
  if(dy<dx*.14)return {...p,y:start.y}
  return p
}
// Propagate each coordinate through aligned walls and rigid, confirmed edges.
// Only the connected component on the moving end is translated.
export function resize(edges:Edge[],index:number,cm:number):Edge[]|null{
  const edge=edges[index], k=cm/lengthOf(edge)-1
  if(!Number.isFinite(k)||cm<.1||cm>100000)return null
  let next=edges
  for(const axis of ['x','y'] as const){
    const delta=(edge.b[axis]-edge.a[axis])*k
    if(Math.abs(delta)<1e-8)continue
    const moving=[edge.b]
    const has=(p:Point)=>moving.some(q=>same(p,q))
    for(let j=0;j<moving.length;j++)edges.forEach(({a,b,locked},i)=>{
      if(i===index||edges[i].group!==edge.group||(!locked&&a[axis]!==b[axis]))return
      if(same(a,moving[j])&&!has(b))moving.push(b)
      if(same(b,moving[j])&&!has(a))moving.push(a)
    })
    if(has(edge.a))return null
    const move=(p:Point,original:Point,i:number)=>edges[i].group===edge.group&&has(original)?{...p,[axis]:p[axis]+delta}:p
    next=next.map((e,i)=>({...e,a:move(e.a,edges[i].a,i),b:move(e.b,edges[i].b,i)}))
  }
  if(next.some((e,i)=>lengthOf(e)<.099999 || (i!==index&&e.locked&&Math.abs(lengthOf(e)-lengthOf(edges[i]))>1e-6)))return null
  return tidy(next).map((e,i)=>i===index?{...e,locked:true}:e)
}
// Float drift from repeated scaling (e.g. 519.9999999999999) must never reach the UI or a created room.
const r4=(v:number)=>Math.round(v*1e4)/1e4
export const tidy=(edges:Edge[]):Edge[]=>edges.map(e=>({...e,a:{x:r4(e.a.x),y:r4(e.a.y)},b:{x:r4(e.b.x),y:r4(e.b.y)}}))
/** Locked edges that stop `index` from becoming `cm` (empty when the problem is the outline itself). */
export function conflicts(edges:Edge[],index:number,cm:number):number[]{
  const free=resize(edges.map((e,i)=>i===index?e:{...e,locked:false}),index,cm)
  if(!free)return []
  return edges.flatMap((e,i)=>i!==index&&e.locked&&Math.abs(lengthOf(free[i])-lengthOf(e))>1e-6?[i]:[])
}
export function bounds(edges:Edge[]){
  const xs=edges.flatMap(e=>[e.a.x,e.b.x]),ys=edges.flatMap(e=>[e.a.y,e.b.y])
  const x=Math.min(...xs),y=Math.min(...ys)
  return {x,y,width:r4(Math.max(...xs)-x),depth:r4(Math.max(...ys)-y)}
}
export type Shape={indices:number[];closed:boolean;length:number;bounds:ReturnType<typeof bounds>;stats:NonNullable<ReturnType<typeof outline>>|null}
/** Split a sketch into connected shapes so a wardrobe, a table or a stray line never hides the room. */
export function shapesOf(edges:Edge[]):Shape[]{
  const parent=edges.map((_,i)=>i)
  const find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]))
  edges.forEach((e,i)=>{for(let j=0;j<i;j++){const f=edges[j];if(f.group===e.group&&[f.a,f.b].some(p=>same(p,e.a)||same(p,e.b)))parent[find(i)]=find(j)}})
  const groups=new Map<number,number[]>()
  edges.forEach((_,i)=>{const r=find(i);groups.set(r,[...(groups.get(r)??[]),i])})
  return [...groups.values()].map(indices=>{
    const list=indices.map(i=>edges[i])
    const stats=outline(list)
    return {indices,closed:!!stats,stats,bounds:bounds(list),length:list.reduce((s,e)=>s+lengthOf(e),0)}
  })
}
/** The room is the largest valid closed shape; the others are furniture, counters or notes. */
export const roomOf=(shapes:Shape[])=>shapes.filter(s=>s.stats).sort((a,b)=>b.stats!.area-a.stats!.area)[0]??null
export function outline(edges:Edge[]){
  if(edges.length<3)return null
  const rest=edges.slice(1),points=[edges[0].a,edges[0].b]
  while(rest.length){
    const p=points[points.length-1]
    const i=rest.findIndex(e=>same(e.a,p)||same(e.b,p))
    if(i<0||same(p,points[0]))return null
    const [e]=rest.splice(i,1)
    points.push(same(e.a,p)?e.b:e.a)
  }
  if(!same(points[0],points[points.length-1]))return null
  const cross=(a:Point,b:Point,c:Point)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
  for(let i=0;i<edges.length;i++)for(let j=i+2;j<edges.length;j++){
    if(!i&&j===edges.length-1)continue
    const [a,b,c,d]=[points[i],points[i+1],points[j],points[j+1]]
    if(Math.max(a.x,b.x)<Math.min(c.x,d.x)||Math.max(c.x,d.x)<Math.min(a.x,b.x)||
       Math.max(c.y,d.y)<Math.min(a.y,b.y)||Math.max(a.y,b.y)<Math.min(c.y,d.y))continue
    if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return null
  }
  const area=Math.abs(points.slice(1).reduce((s,p,i)=>s+p.x*points[i].y-p.y*points[i].x,0))/2
  const axes=new Set(edges.filter(e=>e.locked).map(e=>e.a.x===e.b.x?'y':'x'))
  const rectangle=edges.length===4&&edges.every(e=>e.a.x===e.b.x||e.a.y===e.b.y)
  return {area,perimeter:edges.reduce((s,e)=>s+lengthOf(e),0),rectangle,ready:rectangle&&axes.size===2&&area>0}
}
