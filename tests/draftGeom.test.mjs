import test from 'node:test'
import assert from 'node:assert/strict'
import * as G from '../src/draft/geom.ts'
import { newDoc, newRect, newPoly, newCircle, newWardrobe } from '../src/draft/model.ts'

const P = (x, y) => ({ x, y })
const near = (a, b, eps = 1e-3, msg) => assert.ok(Math.abs(a - b) <= eps, msg ?? `expected ${a} ≈ ${b}`)
const nearP = (p, x, y, eps = 1e-3) => { near(p.x, x, eps, `x ${p.x} ≈ ${x}`); near(p.y, y, eps, `y ${p.y} ≈ ${y}`) }
const docOf = (...ents) => { const d = newDoc('t'); d.entities.push(...ents); return d }
const pathLen = pts => pts.slice(1).reduce((s, p, i) => s + G.dist(pts[i], p), 0)
const bbox = pts => { const xs = pts.map(p => p.x), ys = pts.map(p => p.y); return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } }
const L = [P(0, 0), P(600, 0), P(600, 250), P(400, 250), P(400, 400), P(0, 400)]
const RECT = [P(0, 0), P(100, 0), P(100, 50), P(0, 50)]

test('basics: dist, lerp, rotate, mirror, closest point', () => {
  assert.equal(G.dist(P(0, 0), P(3, 4)), 5)
  assert.deepEqual(G.lerp(P(0, 0), P(10, 20), 0.5), P(5, 10))
  assert.deepEqual(G.rotatePoint(P(10, 0), P(0, 0), 90), P(0, 10))
  assert.deepEqual(G.rotatePoint(P(20, 10), P(10, 10), 180), P(0, 10))
  assert.deepEqual(G.mirrorPoints([P(1, 2), P(3, 4)], 'v', 10), [P(19, 2), P(17, 4)])
  assert.deepEqual(G.mirrorPoints([P(1, 2)], 'h', 0), [P(1, -2)])
  const c = G.closestOnSegment(P(5, 7), P(0, 0), P(10, 0))
  assert.deepEqual(c.point, P(5, 0)); assert.equal(c.t, 0.5); assert.equal(c.d, 7)
  assert.equal(G.closestOnSegment(P(-5, 0), P(0, 0), P(10, 0)).t, 0)
})

test('segIntersect: crossing, touching, parallel, disjoint', () => {
  assert.deepEqual(G.segIntersect(P(0, 0), P(10, 10), P(0, 10), P(10, 0)), P(5, 5))
  assert.deepEqual(G.segIntersect(P(0, 0), P(10, 0), P(5, 0), P(5, 5)), P(5, 0))     // T junction
  assert.deepEqual(G.segIntersect(P(0, 0), P(10, 0), P(10, 0), P(10, 5)), P(10, 0))  // shared end
  assert.equal(G.segIntersect(P(0, 0), P(10, 0), P(0, 1), P(10, 1)), null)
  assert.equal(G.segIntersect(P(0, 0), P(10, 0), P(11, -5), P(11, 5)), null)
})

test('polygon area / perimeter / containment (concave L)', () => {
  near(G.polygonArea(L), 210000, 1e-6); near(G.polygonArea([...L].reverse()), 210000, 1e-6)
  near(G.polygonPerimeter(L), 2000, 1e-6)
  assert.equal(G.polygonArea(RECT), 5000)
  assert.equal(G.pointInPolygon(P(500, 300), L), false)   // inside the notch
  assert.equal(G.pointInPolygon(P(500, 100), L), true)
  assert.equal(G.pointInPolygon(P(200, 300), L), true)
  assert.equal(G.pointInPolygon(P(0, 200), L), true)      // on the boundary
})

test('isSimplePolygon rejects bow-tie, duplicates, too few points, accepts L', () => {
  assert.equal(G.isSimplePolygon(L), true)
  assert.equal(G.isSimplePolygon([P(0, 0), P(100, 100), P(100, 0), P(0, 100)]), false)      // bow-tie
  assert.equal(G.isSimplePolygon([P(0, 0), P(10, 0), P(10, 0), P(10, 10)]), false)
  assert.equal(G.isSimplePolygon([P(0, 0), P(10, 0)]), false)
  assert.equal(G.isSimplePolygon([P(0, 0), P(10, 0), P(20, 0)]), false)                      // zero area
})

test('hitTest: priority vertex > edge > body, smallest body wins', () => {
  const room = newRect(0, 0, 500, 400, 'room', 'Room')
  const wd = { ...newWardrobe(100, 100), id: 'wd' }
  const d = docOf(room, wd)
  assert.deepEqual(G.hitTest(d, P(200, 130), 5), { id: 'wd', part: 'body', index: 0 })
  assert.deepEqual(G.hitTest(d, P(450, 350), 5), { id: room.id, part: 'body', index: 0 })
  assert.deepEqual(G.hitTest(d, P(102, 98), 5), { id: 'wd', part: 'vertex', index: 0 })
  assert.deepEqual(G.hitTest(d, P(340, 160), 3), { id: 'wd', part: 'vertex', index: 2 })
  assert.deepEqual(G.hitTest(d, P(200, 102), 5), { id: 'wd', part: 'edge', index: 0 })
  assert.deepEqual(G.hitTest(d, P(498, 200), 5), { id: room.id, part: 'edge', index: 1 })
  assert.equal(G.hitTest(d, P(1000, 1000), 5), null)
})

test('hitTest: circles, locked, ties go to later entity, text and freehand', () => {
  const c = newCircle(P(100, 100), 40); c.locked = true
  const d = docOf(c)
  assert.deepEqual(G.hitTest(d, P(100, 100), 5), { id: c.id, part: 'body', index: 0 })
  assert.deepEqual(G.hitTest(d, P(138, 100), 5), { id: c.id, part: 'edge', index: 0 })
  const a = newRect(0, 0, 100, 100), b = newRect(0, 0, 100, 100)
  assert.equal(G.hitTest(docOf(a, b), P(50, 50), 5).id, b.id)
  const txt = { kind: 'text', id: 'tx', name: 't', role: 'annotation', at: P(300, 300), text: 'Hello', size: 20 }
  assert.equal(G.hitTest(docOf(newRect(0, 0, 1000, 1000, 'room'), txt), P(310, 295), 3).id, 'tx')
  const fr = { kind: 'free', id: 'fr', name: 'f', role: 'custom', pts: [P(0, 0), P(100, 0)], width: 2 }
  assert.equal(G.hitTest(docOf(fr), P(50, 2), 4).id, 'fr')
  assert.equal(G.hitTest(docOf(fr), P(50, 20), 4), null)
})

test('snapPoint: each kind', () => {
  const r = newRect(0, 0, 200, 100)
  const d = docOf(r)
  let s = G.snapPoint(d, P(3, -2), { tol: 10 })
  assert.equal(s.kind, 'endpoint'); assert.deepEqual(s.point, P(0, 0))
  s = G.snapPoint(d, P(101, 2), { tol: 10 })
  assert.equal(s.kind, 'midpoint'); assert.deepEqual(s.point, P(100, 0))
  s = G.snapPoint(d, P(101, 49), { tol: 10 })
  assert.equal(s.kind, 'center'); assert.deepEqual(s.point, P(100, 50))
  const line = newPoly([P(50, -50), P(50, 150)], false)
  s = G.snapPoint(docOf(r, line), P(52, 1), { tol: 10 })
  assert.equal(s.kind, 'intersection'); assert.deepEqual(s.point, P(50, 0))
  s = G.snapPoint(d, P(61, 2), { tol: 10, from: P(60, -80), perpendicular: true })
  assert.equal(s.kind, 'perpendicular'); assert.deepEqual(s.point, P(60, 0)); assert.equal(s.guides.length, 1)
  s = G.snapPoint(d, P(203, 60), { tol: 5, align: true })
  assert.equal(s.kind, 'align-x'); assert.deepEqual(s.point, P(200, 60)); assert.deepEqual(s.guides[0].a, P(200, 100))
  s = G.snapPoint(d, P(150, 104), { tol: 5, align: true })
  assert.equal(s.kind, 'align-y'); assert.deepEqual(s.point, P(150, 100))
  s = G.snapPoint(newDoc('e'), P(100, 3), { tol: 5, from: P(0, 0), angle: true })
  assert.equal(s.kind, 'angle'); near(s.point.x, Math.hypot(100, 3), 1e-3); assert.equal(s.point.y, 0)
  s = G.snapPoint(newDoc('e'), P(100, 40), { tol: 5, from: P(0, 0), angle: true })
  assert.equal(s.kind, 'none')
  s = G.snapPoint(newDoc('e'), P(23, 47), { tol: 5, grid: true, gridSize: 10 })
  assert.equal(s.kind, 'grid'); assert.deepEqual(s.point, P(20, 50))
})

test('snapPoint: priority, exclusion, disabled flags, determinism', () => {
  const r = newRect(0, 0, 200, 100)
  const d = docOf(r)
  // endpoint beats grid and midpoint when both are in reach
  assert.equal(G.snapPoint(d, P(2, 1), { tol: 10, grid: true }).kind, 'endpoint')
  assert.equal(G.snapPoint(d, P(3, -2), { tol: 10, exclude: [r.id] }).kind, 'none')
  assert.equal(G.snapPoint(d, P(3, -2), { tol: 10, endpoint: false }).kind, 'none')
  assert.equal(G.snapPoint(d, P(101, 2), { tol: 10, midpoint: false }).kind, 'none')
  assert.equal(G.snapPoint(d, P(101, 49), { tol: 10, center: false }).kind, 'none')
  assert.equal(G.snapPoint(d, P(61, 2), { tol: 10, from: P(60, -80) }).kind, 'none')       // perpendicular is opt-in
  assert.equal(G.snapPoint(d, P(203, 60), { tol: 5 }).kind, 'none')                          // align is opt-in
  assert.deepEqual(G.snapPoint(d, P(77, 33), { tol: 5 }).point, P(77, 33))
  assert.deepEqual(G.snapPoint(d, P(3, -2), { tol: 10, grid: true }), G.snapPoint(d, P(3, -2), { tol: 10, grid: true }))
  const far = G.snapPoint(d, P(300, 300), { tol: 10 })
  assert.equal(far.kind, 'none'); assert.deepEqual(far.guides, [])
})

test('gapAlongAxis: wall to wardrobe, nested, not facing', () => {
  const wall = newRect(0, 0, 20, 300, 'wall')
  const wd = newRect(60, 100, 240, 60)
  const g = G.gapAlongAxis(wd, wall, 'x')
  assert.equal(g.gap, 40); assert.equal(G.gapAlongAxis(wall, wd, 'x').gap, 40)
  assert.equal(g.from.x, 60); assert.equal(g.to.x, 20)
  assert.equal(G.gapAlongAxis(wd, wall, 'y'), null)                                      // wall does not face it vertically
  const room = newRect(0, 0, 500, 400, 'room')
  const inner = newRect(100, 100, 240, 60)
  assert.equal(G.gapAlongAxis(inner, room, 'x').gap, 100)                                 // 100 left, 160 right -> nearest
  assert.equal(G.gapAlongAxis(inner, room, 'y').gap, 100)                                 // 100 top, 240 bottom
  const above = newRect(80, 0, 100, 30), below = newRect(100, 100, 50, 50)
  assert.equal(G.gapAlongAxis(above, below, 'y').gap, 70)
  assert.equal(G.gapAlongAxis(newRect(0, 0, 10, 10), newRect(10, 0, 10, 10), 'x').gap, 0)   // touching
  assert.equal(G.gapAlongAxis(newRect(0, 0, 50, 50), newRect(25, 25, 50, 50), 'x'), null)    // overlapping
  assert.equal(G.gapAlongAxis(newPoly([P(0, 0), P(5, 5)], false), wall, 'x'), null)
})

test('measureBetween: edge, center, point, circle', () => {
  const a = newRect(0, 0, 100, 50), b = newRect(150, 20, 50, 50)
  const e = G.measureBetween(a, b, 'edge')
  assert.equal(e.dist, 50); assert.equal(e.dx, 50); near(e.pb.x - e.pa.x, 50)
  const c = G.measureBetween(a, b, 'center')
  assert.deepEqual(c.pa, P(50, 25)); assert.deepEqual(c.pb, P(175, 45))
  near(c.dist, Math.hypot(125, 20)); assert.equal(c.dx, 125); assert.equal(c.dy, 20)
  assert.equal(G.measureBetween(a, newRect(50, 25, 100, 100), 'edge').dist, 0)            // crossing outlines
  assert.equal(G.measureBetween(a, newRect(100, 0, 50, 50), 'edge').dist, 0)              // touching
  assert.equal(G.measureBetween(P(0, 0), P(3, 4), 'point').dist, 5)
  const circ = newCircle(P(0, 0), 10)
  near(G.measureBetween(circ, P(30, 0), 'edge').dist, 20)
  near(G.measureBetween(circ, newCircle(P(50, 0), 15), 'edge').dist, 25)
  near(G.measureBetween(circ, circ, 'center').dist, 0)
  // a wardrobe inside a room: clearance to the wall
  near(G.measureBetween(newRect(100, 100, 240, 60), newRect(0, 0, 500, 400, 'room'), 'edge').dist, 100)
})

test('angleBetween', () => {
  near(G.angleBetween(P(1, 0), P(0, 0), P(0, 1)), 90)
  near(G.angleBetween(P(1, 0), P(0, 0), P(-1, 0)), 180)
  near(G.angleBetween(P(1, 0), P(0, 0), P(5, 0)), 0)
  near(G.angleBetween(P(1, 0), P(0, 0), P(1, 1)), 45)
})

test('splitSegment keeps total length and validates input', () => {
  const pts = [P(0, 0), P(100, 0), P(100, 50)]
  const out = G.splitSegment(pts, 0, 30)
  assert.equal(out.length, 4); assert.deepEqual(out[1], P(30, 0)); near(pathLen(out), 150)
  assert.equal(pts.length, 3)                                                              // input untouched
  assert.equal(G.splitSegment(pts, 0, 0), null)
  assert.equal(G.splitSegment(pts, 0, 100), null)
  assert.equal(G.splitSegment(pts, 2, 10), null)                                           // open: no wrap edge
  const closed = G.splitSegment(RECT, 3, 20, true)                                         // wrap edge (0,50)->(0,0)
  assert.equal(closed.length, 5); assert.deepEqual(closed[4], P(0, 30)); near(G.polygonPerimeter(closed), 300)
})

test('trimSegment: open line, closed polygon, no crossing', () => {
  const line = [P(0, 0), P(100, 0)], cut = [[P(40, -10), P(40, 10)]]
  const right = G.trimSegment(line, false, 0, P(80, 0), cut)
  assert.equal(right.length, 1); assert.deepEqual(right[0], [P(0, 0), P(40, 0)])
  const left = G.trimSegment(line, false, 0, P(10, 0), cut)
  assert.deepEqual(left, [[P(40, 0), P(100, 0)]])
  const two = G.trimSegment(line, false, 0, P(50, 0), [[P(40, -10), P(40, 10)], [P(70, -10), P(70, 10)]])
  assert.deepEqual(two, [[P(0, 0), P(40, 0)], [P(70, 0), P(100, 0)]])
  assert.equal(G.trimSegment(line, false, 0, P(50, 0), [[P(200, -10), P(200, 10)]]), null)
  const poly = G.trimSegment(RECT, true, 0, P(80, 0), [[P(50, -10), P(50, 10)]])           // top edge, cut at x=50, click right
  assert.equal(poly.length, 1); assert.deepEqual(poly[0][0], P(100, 0)); assert.deepEqual(poly[0].at(-1), P(50, 0))   // gap = (50,0)..(100,0)
  assert.equal(poly[0].length, 5)
})

test('extendSegment reaches the nearest target', () => {
  const wall = [[P(100, -50), P(100, 50)], [P(200, -50), P(200, 50)]]
  assert.deepEqual(G.extendSegment(P(0, 0), P(50, 0), 'b', wall), P(100, 0))
  assert.deepEqual(G.extendSegment(P(0, 0), P(50, 0), 'a', [[P(-30, -5), P(-30, 5)]]), P(-30, 0))
  assert.equal(G.extendSegment(P(0, 0), P(50, 0), 'a', wall), null)                        // targets are behind that end
  assert.equal(G.extendSegment(P(0, 0), P(50, 0), 'b', [[P(100, 10), P(100, 50)]]), null)  // miss
})

test('offsetPolygon: grow, shrink, either winding, collapse', () => {
  const up = G.offsetPolygon(RECT, 10)
  near(bbox(up).w, 120); near(bbox(up).h, 70); near(G.polygonArea(up), 8400, 1e-3)
  const down = G.offsetPolygon(RECT, -10)
  near(bbox(down).w, 80); near(bbox(down).h, 30); near(G.polygonArea(down), 2400, 1e-3)
  const rev = G.offsetPolygon([...RECT].reverse(), 10)
  near(bbox(rev).w, 120); near(bbox(rev).h, 70)
  assert.equal(G.offsetPolygon(RECT, -25), null)                                           // collapses to a line
  assert.equal(G.offsetPolygon(RECT, -30), null)                                           // inverted
  assert.equal(G.offsetPolygon([P(0, 0), P(100, 100), P(100, 0), P(0, 100)], 5), null)      // invalid input
  const grown = G.offsetPolygon(L, 10)
  assert.ok(grown && grown.length === 6 && G.polygonArea(grown) > 210000)
  assert.deepEqual(G.offsetPolygon(RECT, 0), RECT)
})

test('offsetLine sides', () => {
  const r = G.offsetLine(P(0, 0), P(100, 0), 10, 1), l = G.offsetLine(P(0, 0), P(100, 0), 10, -1)
  assert.deepEqual(r, { a: P(0, 10), b: P(100, 10) }); assert.deepEqual(l, { a: P(0, -10), b: P(100, -10) })
  assert.equal(G.offsetLine(P(1, 1), P(1, 1), 5, 1), null)
})

test('filletCorner / chamferCorner', () => {
  const f = G.filletCorner(P(100, 0), P(0, 0), P(0, 100), 10)
  nearP(f.t0, 10, 0); nearP(f.t1, 0, 10); nearP(f.center, 10, 10); near(Math.abs(f.sweep), 90)
  near(G.dist(f.t0, P(0, 0)), 10); near(G.dist(f.t1, P(0, 0)), 10)
  const f60 = G.filletCorner(P(100, 0), P(0, 0), P(50, 86.6025), 10)                        // 60 degree corner
  near(G.dist(f60.t0, P(0, 0)), 10 / Math.tan(Math.PI / 6), 0.01); near(Math.abs(f60.sweep), 120, 0.01)
  assert.equal(G.filletCorner(P(100, 0), P(0, 0), P(0, 100), 200), null)                    // too big for the edges
  assert.equal(G.filletCorner(P(100, 0), P(0, 0), P(-100, 0), 10), null)                    // straight
  assert.equal(G.filletCorner(P(100, 0), P(0, 0), P(0, 100), 0), null)
  const c = G.chamferCorner(P(100, 0), P(0, 0), P(0, 100), 5, 8)
  assert.deepEqual(c, { p0: P(5, 0), p1: P(0, 8) })
  assert.equal(G.chamferCorner(P(100, 0), P(0, 0), P(0, 100), 500, 8), null)
})

test('joinPolylines: all four end pairings, tolerance', () => {
  const a = [P(0, 0), P(10, 0)]
  assert.deepEqual(G.joinPolylines(a, [P(10, 0), P(20, 0)], 0.5), [P(0, 0), P(10, 0), P(20, 0)])
  const ee = G.joinPolylines(a, [P(20, 0), P(10.5, 0)], 1)                                   // end-end -> b reversed
  assert.deepEqual(ee, [P(0, 0), P(10, 0), P(20, 0)])
  const ss = G.joinPolylines(a, [P(0, 0.2), P(-10, 0)], 1)                                   // start-start -> a reversed
  assert.equal(ss.length, 3); assert.deepEqual(ss[0], P(10, 0)); assert.deepEqual(ss[2], P(-10, 0))
  const se = G.joinPolylines(a, [P(-20, 0), P(0, 0)], 1)                                     // a.start meets b.end
  assert.deepEqual(se, [P(-20, 0), P(0, 0), P(10, 0)])
  assert.equal(G.joinPolylines(a, [P(50, 0), P(60, 0)], 1), null)
  assert.equal(G.joinPolylines(a, [P(10, 0)], 1), null)
})

test('projectOnWall', () => {
  const r = G.projectOnWall(RECT, true, P(30, 3), 5)
  assert.deepEqual(r, { edge: 0, offset: 30, distance: 3 })
  assert.deepEqual(G.projectOnWall(RECT, true, P(97, 20), 5), { edge: 1, offset: 20, distance: 3 })
  assert.deepEqual(G.projectOnWall(RECT, true, P(40, 48), 5), { edge: 2, offset: 60, distance: 2 })   // edge 2 runs right -> left
  assert.equal(G.projectOnWall(RECT, true, P(50, 25), 5), null)
  assert.equal(G.projectOnWall([P(0, 0), P(100, 0), P(100, 50)], false, P(0, 40), 5), null)           // no closing edge
  assert.deepEqual(G.projectOnWall([P(0, 0), P(100, 0), P(100, 50)], false, P(100, 20), 5), { edge: 1, offset: 20, distance: 0 })
})
