import { bboxOf, entityPoints, type Doc, type Point } from './model'
import { openingGeometry } from './ops'
import type { Placed } from './dimsLayout'

export default function ObjectLabels({ doc, selected, tx, size, dims }: {
  doc: Doc; selected: Set<string>; tx: (p: Point) => Point; size: { w:number; h:number }; dims: Placed[]
}) {
  const occupied = dims.map(d => ({ x:d.x, y:d.y, w:d.rot ? 26 : d.w, h:d.rot ? d.w : 25 }))
  return <g className="rf-object-labels" aria-label="Object names">{[...doc.entities].sort((a,b) => Number(selected.has(b.id))-Number(selected.has(a.id))).map(e => {
    const opening = e.kind==='door'||e.kind==='window'
    if (!opening && e.role!=='furniture' && e.role!=='cutout' && e.role!=='wall') return null
    const text = e.name
    const width = Math.max(30, Array.from(text).length*7.3+12), height=20
    const candidates: Point[] = []
    if (opening) {
      const o=openingGeometry(doc,e)
      if (!o) return null
      const a=tx(o.a), b=tx(o.b), mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2}
      const sign=e.kind==='door' && e.swing==='out' ? -1 : 1
      for (const gap of [13,28,43,57,74]) for (const along of [0,-22,22,-44,44]) {
        candidates.push({x:mid.x-o.normal.x*sign*gap+o.dir.x*along,y:mid.y-o.normal.y*sign*gap+o.dir.y*along})
      }
    } else {
      const points=entityPoints(e).map(tx)
      if (!points.length) return null
      const b=bboxOf(points)
      if (b.w >= width && b.d >= height) candidates.push({x:b.x+b.w/2,y:b.y+b.d/2})
      if (selected.has(e.id)) candidates.push({x:b.x+b.w/2,y:b.y+b.d/2},{x:b.x+b.w/2,y:b.y-14},{x:b.x+b.w/2,y:b.y+b.d+14})
    }
    const p=candidates.find(c => c.x-width/2>=2&&c.y-height/2>=2&&c.x+width/2<=size.w-2&&c.y+height/2<=size.h-2 &&
      !occupied.some(o => Math.abs(o.x-c.x)<(o.w+width)/2+2 && Math.abs(o.y-c.y)<(o.h+height)/2+2))
    if (!p) return null
    occupied.push({...p,w:width,h:height})
    return <text key={e.id} x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" style={{unicodeBidi:'plaintext'}}>{text}</text>
  })}</g>
}
