import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contacts, interiorOverlap, planWalls, wallOutline, holesOn, spacesOf, spaceAt, boundaryDistance } from '../src/apartment/walls.ts'
import { detectRooms } from '../src/apartment/detect.ts'
import { planApartment, planRoom, checkClosure } from '../src/draft/convert.ts'
import { applyReading } from '../src/draft/survey.ts'
import { applyStroke, defaultSmart } from '../src/draft/smart.ts'
import { newDoc, newPoly, newRect, meas } from '../src/draft/model.ts'
import { newOpening } from '../src/draft/ops.ts'
import { pointInPolygon } from '../src/draft/geom.ts'
import { frames, outerBoundary } from '../src/roomBoundary.ts'
import { createRoom, newDoor } from '../src/model.ts'

const P = a => a.map(([x, y]) => ({ x, y }))
const room = (pts, name, role = 'room') => newPoly(P(pts), true, role, name)
const line = (pts, name = 'Wall line 2', role = 'custom') => newPoly(P(pts), false, role, name)
const docOf = (...entities) => ({ ...newDoc('Flat', 'house'), entities })
const spaces = (...list) => list.map((pts, i) => ({ id: `r${i}`, name: `R${i}`, type: 'other', pts: P(pts), wallIds: pts.map((_, k) => `r${i}:w${k}`), ceiling: 280 }))
let seed = 11
const noise = a => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - .5) * 2 * a }
const stroke = (c, shake = 3, step = 6) => c.slice(1).flatMap((b, i) => {
  const a = c[i], n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
  const part = Array.from({ length: n }, (_, k) => ({ x: a[0] + (b[0] - a[0]) * k / n + noise(shake), y: a[1] + (b[1] - a[1]) * k / n + noise(shake) }))
  return i === c.length - 2 ? [...part, { x: b[0], y: b[1] }] : part
})
const draw = (doc, path) => applyStroke(doc, stroke(path), 1, defaultSmart())

const RECT = [[0, 0], [800, 0], [800, 500], [0, 500]]
// Wraps the top-right corner of RECT.
const WRAP = [[500, -300], [1100, -300], [1100, 300], [800, 300], [800, 0], [500, 0]]
const FIXTURES = {
  single: [RECT],
  twoRooms: [RECT, WRAP],
  three: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[400, 0], [700, 0], [700, 300], [400, 300]], [[0, 300], [700, 300], [700, 500], [0, 500]]],
  partial: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[400, 100], [700, 100], [700, 450], [400, 450]]],
  corridor: [[[0, 0], [300, 0], [300, 300], [0, 300]], [[300, 0], [600, 0], [600, 300], [300, 300]], [[0, 300], [600, 300], [600, 420], [0, 420]], [[0, 420], [250, 420], [250, 700], [0, 700]], [[250, 420], [600, 420], [600, 700], [250, 700]]],
  gap: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[415, 0], [800, 0], [800, 300], [415, 300]]],
  gapPartial: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[415, 100], [800, 100], [800, 450], [415, 450]]],
  gapThree: [[[0, 0], [400, 0], [400, 600], [0, 600]], [[415, 0], [800, 0], [800, 290], [415, 290]], [[415, 305], [800, 305], [800, 600], [415, 600]]],
  gapWrap: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[200, -200], [600, -200], [600, 200], [415, 200], [415, -15], [200, -15]]],
  gapWrapFirst: [[[200, -200], [600, -200], [600, 200], [415, 200], [415, -15], [200, -15]], [[0, 0], [400, 0], [400, 300], [0, 300]]],
  angled: [[[0, 0], [400, 0], [500, 300], [0, 300]], [[400, 0], [800, 0], [800, 300], [500, 300]]],
  corners: [[[0, 0], [400, 0], [400, 300], [0, 300]], [[400, 300], [800, 300], [800, 600], [400, 600]]],
  uRoom: [[[0, 0], [150, 0], [150, 200], [350, 200], [350, 0], [500, 0], [500, 350], [0, 350]], [[150, 0], [350, 0], [350, 200], [150, 200]]],
}

for (const [name, rooms] of Object.entries(FIXTURES)) {
  test(`walls: ${name} has closed joins without intruding into rooms`, () => {
    const list = spaces(...rooms), t = 9, walls = planWalls(list, t)
    assert.equal(new Set(walls.map(w => w.id)).size, walls.length)
    const solids = walls.map(w => wallOutline(w, walls, 0, Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y)))
    const solid = p => solids.some(s => pointInPolygon(p, s))
    const inRoom = p => list.some(s => pointInPolygon(p, s.pts))
    // Every point just outside a room is wall, right into the corners.
    for (const s of list) s.pts.forEach((a, i) => {
      const b = s.pts[(i + 1) % s.pts.length], l = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
      for (let d = .7; d < l; d += 3) {
        const n = [{ x: u.y, y: -u.x }, { x: -u.y, y: u.x }].find(n => !pointInPolygon({ x: a.x + u.x * l / 2 + n.x * .1, y: a.y + u.y * l / 2 + n.y * .1 }, s.pts))
        const q = { x: a.x + u.x * d + n.x * 2, y: a.y + u.y * d + n.y * 2 }
        if (!inRoom(q)) assert.ok(solid(q), `${s.id} edge ${i} at ${d}: (${q.x.toFixed(1)}, ${q.y.toFixed(1)}) is not wall`)
      }
    })
    // No wall reaches further into a room than half a shared wall (its mitred diagonal at an inner corner).
    for (let x = -350; x <= 1150; x += 1.7) for (let y = -350; y <= 750; y += 1.7) {
      const p = { x, y }, s = list.find(s => pointInPolygon(p, s.pts))
      if (s && boundaryDistance(p, s.pts) > t / 2 * Math.SQRT2 + .3) assert.ok(!solid(p), `wall inside ${s.id} at (${x.toFixed(1)}, ${y.toFixed(1)})`)
    }
  })
}
for (const [name, rooms] of Object.entries(FIXTURES)) {
  test(`walls: ${name} pieces are solid along their whole length and never reach two rooms`, () => {
    const walls = planWalls(spaces(...rooms), 9), list = spaces(...rooms)
    const solids = walls.map(w => wallOutline(w, walls, 0, 1e9))
    for (const w of walls) {
      const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), u = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }
      for (const k of [w.lo + .3, (w.lo + w.hi) / 2 + .01, w.hi - .3]) for (const d of [.4, ...Array.from({ length: Math.floor(l / 4) }, (_, i) => 2 + i * 4), l - .4]) {
        const p = { x: w.a.x + u.x * d + w.n.x * k, y: w.a.y + u.y * d + w.n.y * k }
        assert.ok(solids.some(s => pointInPolygon(p, s)), `${w.id} at ${d.toFixed(1)}/${l.toFixed(1)}, offset ${k.toFixed(1)}: (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) is hollow`)
      }
    }
    for (let x = -30; x <= 1130; x += 1.3) for (const s of list) for (const v of s.pts) for (const y of [v.y - 2.2, v.y + 2.2, v.y - 7, v.y + 7]) {
      const p = { x, y }, hit = solids.filter(o => pointInPolygon(p, o) && boundaryDistance(p, o) > .05)
      assert.ok(hit.length < 2, `overlapping walls at (${x.toFixed(1)}, ${y.toFixed(1)})`)
    }
  })
}
test('detect: a saved room a few cm off its neighbour is never dropped', () => {
  const shifted = (dx, dy) => WRAP.map(([x, y]) => [x + dx, y + dy])
  const base = () => newRect(0, 0, 800, 500, 'room', 'Room')
  for (const role of ['custom', 'furniture']) {
    const over = planApartment(docOf(base(), room(shifted(-4, 4), 'Object 2', role)))
    assert.equal(over.ok, false, role); assert.match(over.reason, /overlaps Room/)
    const apart = planApartment(docOf(base(), room(shifted(6, -6), 'Object 2', role)))
    assert.ok(apart.ok, apart.reason); assert.equal(apart.plan.spaces.length, 2)
  }
  const a = base(), third = room([[0, 500], [300, 500], [300, 800], [0, 800]], 'Office')
  const doc = docOf(a, third, room(shifted(-4, 4), 'Object 3', 'custom'))
  const r = planApartment(doc, { exclude: [a.id] })
  assert.ok(r.ok, r.reason); assert.equal(r.plan.spaces.length, 2)
  const lone = detectRooms(docOf(base(), line([[900, 0], [1200, 0]]), line([[1200, 0], [1200, 300]])))
  assert.equal(lone.issues.length, 1)
})
test('smart draw: wall lines are only absorbed where the room takes all of them', () => {
  const long = line([[800, 0], [1100, 0], [1100, 300], [1300, 300]])
  const r = draw(docOf(newRect(0, 0, 800, 500, 'room', 'Room'), long), [[1100, 300], [800, 300]])
  assert.ok(r.doc.entities.some(e => e.kind === 'poly' && e.pts.some(p => p.x === 1300)), 'the part outside the room survives')
})
test('walls: a shared stretch appears once, with both rooms and matching offsets', () => {
  const walls = planWalls(spaces(RECT, WRAP), 9)
  const shared = walls.filter(w => w.spaces.length === 2)
  assert.deepEqual(shared.map(w => Math.round(Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y))).sort(), [300, 300])
  for (const w of shared) {
    assert.deepEqual([w.lo, w.hi], [-4.5, 4.5])
    for (const r of w.refs) assert.equal(Math.round(Math.abs(r.t1 - r.t0)), 300)
    assert.ok(w.refs[1].t1 < w.refs[1].t0)
  }
  const gap = planWalls(spaces(...FIXTURES.gap), 9).filter(w => w.spaces.length === 2)
  assert.equal(gap.length, 1); assert.deepEqual([gap[0].lo, gap[0].hi], [0, 15])
})
test('walls: a single room matches the previous outer boundary', () => {
  const [s] = spaces([[0, 0], [500, 0], [500, 200], [300, 200], [300, 400], [0, 400]])
  const walls = planWalls([s], 12), b = { vertices: s.pts.map((p, i) => ({ ...p, id: String(i) })), wallIds: s.wallIds, thickness: 12 }
  const outer = outerBoundary(b, frames(b))
  walls.forEach((w, i) => {
    const pts = wallOutline(w, walls, 0, 1e9)
    for (const v of [s.pts[i], s.pts[(i + 1) % 6], outer[i], outer[(i + 1) % 6]]) assert.ok(pts.some(p => Math.hypot(p.x - v.x, p.y - v.y) < .01), `wall ${i}`)
  })
})
test('walls: holes are shared by both sides and legacy bottom/left offsets stay put', () => {
  const list = spaces(...FIXTURES.three), walls = planWalls(list, 9)
  const door = newDoor({ id: 'd', edge: 'r1:w3', start: 100, width: 90, height: 210 })
  const cut = walls.flatMap(w => holesOn(w, { doors: [door], windows: [] }).map(h => ({ w, h })))
  assert.equal(cut.length, 1); assert.equal(cut[0].w.spaces.length, 2)
  const legacy = createRoom('x', 'standard', { width: 400, depth: 350, ceiling: 270 })
  const rect = spacesOf(legacy)
  assert.deepEqual(rect[0].wallIds, ['top', 'right', 'bottom', 'left'])
  const lw = planWalls(rect, 9), D = legacy.room.depth
  const old = { ...newDoor({ id: 'l' }), edge: undefined, wall: 'left', start: 30, width: 90 }
  const [{ w, h }] = lw.flatMap(w => holesOn(w, { doors: [old], windows: [] }).map(h => ({ w, h })))
  assert.deepEqual([w.a.y, h.start], [D, D - 120])
  assert.equal(spaceAt(list, { x: 500, y: 100 }).id, 'r1'); assert.equal(spaceAt(list, { x: 900, y: 0 }), null)
})

test('detect + plan: both rooms of the reported drawing are generated', () => {
  for (const role of ['room', 'custom', 'furniture']) {
    const doc = docOf(newRect(0, 0, 800, 500, 'room', 'Room'), room(WRAP, 'Object 2', role))
    const r = planApartment(doc)
    assert.ok(r.ok, r.reason)
    assert.equal(r.plan.spaces.length, 2)
    assert.deepEqual(r.plan.spaces.map(s => s.name), ['Room', role === 'room' ? 'Object 2' : 'Room 2'])
    assert.deepEqual([r.plan.width, r.plan.depth, r.plan.internalWalls], [1100, 800, 2])
    assert.equal(r.single, undefined)
    assert.ok(!r.plan.furniture.length && !r.plan.skipped.length)
  }
})
test('detect: open wall lines that close against a room become a room', () => {
  const doc = docOf(newRect(0, 0, 800, 500, 'room', 'Room'), line([[500, 0], [500, -300], [1100, -300], [1100, 300], [800, 300]]))
  const d = detectRooms(doc)
  assert.equal(d.rooms.length, 2); assert.ok(d.rooms[1].derived); assert.equal(d.rooms[1].pts.length, 6)
  assert.ok(planApartment(doc).ok)
})
test('detect: nothing room-like disappears silently, and overlaps block', () => {
  const base = newRect(0, 0, 800, 500, 'room', 'Room')
  const over = docOf(base, room([[600, 300], [1000, 300], [1000, 700], [600, 700]], 'Den'))
  const bad = planApartment(over)
  assert.equal(bad.ok, false); assert.match(bad.reason, /Den overlaps Room/)
  assert.ok(planApartment(over, { exclude: [over.entities[1].id] }).ok)
  assert.ok(planApartment(over, { exclude: [base.id] }).ok)
  const open = docOf(base, line([[900, 0], [1200, 0], [1200, 300]], 'Study', 'room'))
  assert.match(planApartment(open).reason, /Study is an open outline/)
  const crossed = docOf(base, room([[900, 0], [1200, 300], [1200, 0], [900, 300]], 'Twist'))
  assert.match(planApartment(crossed).reason, /Twist/)
  const sketch = detectRooms(docOf(base, line([[900, 0], [1200, 0], [1200, 300]])))
  assert.equal(sketch.issues.length, 1); assert.equal(sketch.issues[0].blocking, false)
})
test('plan: furniture, doors and windows land once, in apartment coordinates', () => {
  const a = newRect(0, 0, 400, 300, 'room', 'Bedroom'), b = newRect(400, 0, 300, 300, 'room', 'Kitchen')
  const bed = newRect(500, 50, 100, 150, 'furniture', 'Bed'), lost = newRect(2000, 2000, 50, 50, 'furniture', 'Chair')
  const at = (kind, host, side, offset) => ({ ...newOpening(kind, host, side, offset, 300), offset })
  const d1 = at('door', a.id, 'right', 100), d2 = at('door', b.id, 'left', 100), w = at('window', b.id, 'bottom', 20)
  const column = room([[50, 50], [110, 50], [110, 80], [80, 80], [80, 110], [50, 110]], 'Column', 'furniture')
  const r = planApartment(docOf(a, b, bed, lost, column, d1, d2, w))
  assert.ok(r.ok, r.reason)
  const p = r.plan
  assert.deepEqual(p.spaces.map(s => s.type), ['bedroom', 'kitchen'])
  assert.equal(p.doors.length, 1); assert.equal(p.windows.length, 1)
  assert.deepEqual(p.skipped, ['Chair (outside every room)'])
  const f = p.furniture.find(f => f.name === 'Bed'), c = p.furniture.find(f => f.name === 'Column')
  assert.deepEqual([f.x, f.y], [550, 125])
  assert.equal(c.structural, 'column'); assert.equal(c.outline.length, 6)
  const walls = planWalls(p.spaces, p.thickness), holes = walls.flatMap(x => holesOn(x, p).map(h => ({ x, h })))
  assert.equal(holes.filter(h => h.h.kind === 'door').length, 1)
  const win = holes.find(h => h.h.kind === 'window')
  // The window was 20 cm from the left end of the kitchen's bottom wall.
  const xs = [win.h.start, win.h.start + win.h.width].map(t => win.x.a.x + (win.x.b.x - win.x.a.x) * t / Math.hypot(win.x.b.x - win.x.a.x, win.x.b.y - win.x.a.y))
  assert.equal(Math.round(Math.min(...xs)), 420)
})
test('plan: one room stays an ordinary single-room plan', () => {
  const doc = docOf(room(RECT, 'Object 1', 'custom'))
  const r = planApartment(doc)
  assert.ok(r.ok, r.reason)
  assert.ok(r.single); assert.equal(r.single.boundary.vertices.length, 4); assert.equal(r.plan.spaces.length, 1)
  const marked = docOf(newRect(0, 0, 800, 500, 'room', 'Room'))
  const single = planApartment(marked).single, plain = planRoom(marked).plan
  assert.deepEqual(single.boundary.vertices.map(v => [v.x, v.y]), plain.boundary.vertices.map(v => [v.x, v.y]))
  assert.deepEqual([single.estimated, single.confirmed, single.room.kind], [plain.estimated, plain.confirmed, 'rect'])
})

test('smart draw: a loop around the corner of a room becomes its own room', () => {
  for (let s = 1; s <= 8; s++) {
    seed = s * 77
    const first = docOf(newRect(0, 0, 800, 500, 'room', 'Room'))
    const r = draw(first, [...WRAP, WRAP[0]].map(([x, y]) => [x + noise(5), y + noise(5)]))
    assert.ok(r.room, r.note)
    const made = r.doc.entities[1]
    assert.deepEqual([made.role, made.name, made.closed], ['room', 'Room 2', true])
    assert.ok(!interiorOverlap(P(RECT), made.pts, .01), JSON.stringify(made.pts))
    assert.equal(contacts(P(RECT), made.pts, 0).length, 2, JSON.stringify(made.pts))
  }
})
test('smart draw: an open stroke from wall to wall closes along the neighbour', () => {
  for (let s = 1; s <= 8; s++) {
    seed = s * 131
    const r = draw(docOf(newRect(0, 0, 800, 500, 'room', 'Room')), [[500, 6], [500, -300], [1100, -300], [1100, 300], [795, 300]])
    assert.ok(r.room, r.note)
    assert.equal(r.doc.entities.length, 2)
    const made = r.doc.entities[1]
    assert.equal(made.pts.length, 6, JSON.stringify(made.pts))
    assert.ok(!interiorOverlap(P(RECT), made.pts, .01))
    assert.equal(planApartment(r.doc).plan.internalWalls, 2)
  }
})
test('smart draw: two strokes, then a third room against both', () => {
  let doc = docOf(newRect(0, 0, 400, 300, 'room', 'Room'))
  let r = draw(doc, [[400, 0], [700, 0], [700, 180]]); assert.equal(r.room, false)
  r = draw(r.doc, [[700, 184], [700, 300], [402, 300]]); assert.ok(r.room, r.note)
  r = draw(r.doc, [[2, 298], [0, 500], [700, 500], [698, 303]]); assert.ok(r.room, r.note)
  assert.deepEqual(r.doc.entities.map(e => e.name), ['Room', 'Room 2', 'Room 3'])
  const plan = planApartment(r.doc)
  assert.ok(plan.ok, plan.reason); assert.equal(plan.plan.spaces.length, 3)
})
test('smart draw: objects stay furniture and overlaps stay editable input', () => {
  const base = docOf(newRect(0, 0, 800, 500, 'room', 'Room'))
  const inner = draw(base, [[10, 10], [210, 10], [210, 160], [10, 160], [10, 12]])
  assert.equal(inner.doc.entities[1].role, 'furniture')
  assert.ok(Math.abs(inner.doc.entities[1].pts[0].x - 10) <= 3)
  const over = draw(base, [[600, 300], [1000, 300], [1000, 700], [600, 700], [600, 303]])
  assert.equal(over.doc.entities[1].role, 'custom'); assert.match(over.note, /overlaps Room/)
  assert.equal(planApartment(over.doc).ok, false)
  const partition = draw(base, [[400, 4], [400, 496]])
  assert.equal(partition.room, false); assert.equal(partition.doc.entities.length, 2)
})

test('tolerance: one value rules both Quick Measure and Generate 3D', () => {
  const make = () => { const r = room([[0, 0], [400, 0], [400, 300], [0, 300]], 'Room'); r.me = [meas(4000, 'cm'), null, meas(4008, 'cm'), null]; return r }
  const r = make()
  assert.ok(planRoom(docOf(r), undefined, { tolerance: 1 }).ok)
  assert.equal(planRoom(docOf(r), undefined, { tolerance: .5 }).ok, false)
  const fresh = room([[0, 0], [400, 0], [400, 300], [0, 300]], 'Room')
  const one = applyReading(docOf(fresh), fresh.id, 0, 4000, 'cm').doc
  assert.equal(applyReading(one, fresh.id, 2, 4012, 'cm').ok, false)
  const loose = applyReading(one, fresh.id, 2, 4012, 'cm', false, 1)
  assert.ok(loose.ok, loose.message)
  const next = loose.doc.entities[0]
  assert.deepEqual([next.me[0].mm, next.me[2].mm], [4000, 4012])
  assert.deepEqual(checkClosure(loose.doc, next, 1).conflicts, [])
  assert.ok(planRoom(loose.doc, undefined, { tolerance: 1 }).ok)
})
const flat = () => {
  const a = room([[0, 0], [400, 0], [400, 300], [0, 300]], 'Hall'), b = room([[400, 0], [700, 0], [700, 300], [400, 300]], 'Kitchen')
  const c = room([[700, 0], [900, 0], [900, 300], [700, 300]], 'Bath'), sofa = newRect(750, 50, 50, 50, 'furniture', 'Chair')
  return { a, b, c, sofa, doc: docOf(a, b, c, sofa) }
}
test('quick measure: connected rooms move rigidly with their contents', () => {
  const { a, doc, sofa } = flat()
  const r = applyReading(doc, a.id, 0, 4500, 'cm')
  assert.ok(r.ok, r.message)
  const [, b, c, s] = r.doc.entities
  assert.deepEqual([b.pts[0].x, b.pts[1].x, c.pts[0].x, c.pts[1].x, s.x], [450, 750, 750, 950, sofa.x + 50])
  assert.equal(planApartment(r.doc).plan.internalWalls, 2)
})
test('quick measure: rect rooms work and a loop that cannot agree is named', () => {
  const rect = newRect(0, 0, 400, 300, 'room', 'Hall'), next = newRect(400, 0, 300, 300, 'room', 'Kitchen')
  const r = applyReading(docOf(rect, next), rect.id, 0, 4500, 'cm')
  assert.ok(r.ok, r.message); assert.equal(r.doc.entities[1].x, 450)
  // A room filling a U-shaped notch touches both of its sides: widening the notch cannot keep both.
  const [u, n] = FIXTURES.uRoom
  const hall = room(u, 'Hall'), nook = room(n, 'Nook')
  const stuck = applyReading(docOf(hall, nook), hall.id, 2, 2600, 'cm')
  assert.equal(stuck.ok, false); assert.match(stuck.message, /Hall and Nook|Nook and Hall/)
})
test('quick measure: edits made by other tools can keep rooms connected', async () => {
  const { setMeasurement } = await import('../src/draft/ops.ts')
  const { keepRoomsConnected } = await import('../src/draft/survey.ts')
  const a = newRect(0, 0, 400, 300, 'room', 'Hall'), b = newRect(400, 0, 300, 300, 'room', 'Kitchen'), before = docOf(a, b)
  const edit = setMeasurement(before, { kind: 'rectW', id: a.id }, 4500)
  const r = keepRoomsConnected(before, edit.doc, a.id)
  assert.ok(r.ok, r.message); assert.equal(r.doc.entities[1].x, 450)
})

test('quick measure: any wall of any fixture either keeps every contact or says which rooms cannot follow', () => {
  let moved = 0
  for (const [name, list] of Object.entries(FIXTURES)) {
    if (name === 'single') continue
    const made = list.map((pts, i) => room(pts, `R${i}`))
    const before = docOf(...made)
    for (const [i, edited] of made.entries()) for (let e = 0; e < edited.pts.length; e++) {
      const a = edited.pts[e], b = edited.pts[(e + 1) % edited.pts.length]
      const r = applyReading(before, edited.id, e, Math.round((Math.hypot(b.x - a.x, b.y - a.y) + 10) * 10), 'cm')
      const where = `${name} room ${i} wall ${e}`
      if (!r.ok) { assert.match(r.message, /R\d|cross|close/, where); continue }
      moved++
      const after = r.doc.entities
      after.forEach((x, k) => {
        if (k === i) return
        x.pts.forEach((p, n) => assert.ok(Math.abs(Math.hypot(x.pts[(n + 1) % x.pts.length].x - p.x, x.pts[(n + 1) % x.pts.length].y - p.y) - Math.hypot(made[k].pts[(n + 1) % x.pts.length].x - made[k].pts[n].x, made[k].pts[(n + 1) % x.pts.length].y - made[k].pts[n].y)) < .02, `${where}: R${k} kept its size`))
      })
      for (let x = 0; x < after.length; x++) for (let y = x + 1; y < after.length; y++) {
        assert.ok(!interiorOverlap(after[x].pts, after[y].pts), `${where}: overlap R${x} R${y}`)
        for (const c of contacts(made[x].pts, made[y].pts)) {
          const now = contacts(after[x].pts, after[y].pts).find(n => n.i === c.i && n.j === c.j)
          assert.ok(now && Math.abs(now.gap - c.gap) < .1, `${where}: contact R${x}/${c.i} R${y}/${c.j}`)
        }
      }
      const plan = planApartment(r.doc)
      assert.ok(plan.ok, `${where}: ${plan.reason}`)
    }
  }
  assert.ok(moved > 40, `${moved}`)
})
test('detect: saved open lines that stop short of or overshoot the wall still make the second room', () => {
  for (const role of ['room', 'custom']) for (const [start, end] of [[-8, 8], [8, -8], [-8, -8], [8, 8]]) {
    // Positive runs past the wall into the rectangle, negative stops short of it.
    const saved = line([[500, start], [500, -300], [1100, -300], [1100, 300], [800 - end, 300]])
    const doc = docOf(newRect(0, 0, 800, 500, role, 'Room'), saved), copy = JSON.stringify(saved)
    const r = planApartment(doc)
    assert.ok(r.ok, r.reason)
    assert.deepEqual([r.plan.spaces.length, r.plan.internalWalls], [2, 2], `${role} ${start} ${end}`)
    assert.equal(JSON.stringify(saved), copy)
  }
})
test('smart draw: rooms saved as custom are respected', () => {
  const base = () => docOf(newRect(0, 0, 800, 500, 'custom', 'Object 1'))
  const r = draw(base(), [[500, 6], [500, -300], [1100, -300], [1100, 300], [795, 300]])
  assert.ok(r.room, r.note); assert.equal(planApartment(r.doc).plan.internalWalls, 2)
  assert.equal(draw(base(), [[10, 10], [210, 10], [210, 160], [10, 160], [10, 12]]).doc.entities[1].role, 'furniture')
})
test('an L-shaped object at an inner corner stays with the room that holds it', () => {
  const a = room(RECT, 'Room'), b = room(WRAP, 'Room 2')
  const counter = room([[800, -100], [900, -100], [900, 100], [860, 100], [860, -60], [800, -60]], 'Column', 'furniture')
  const doc = docOf(a, b, counter)
  const r = planApartment(doc)
  assert.ok(r.ok, r.reason); assert.equal(r.plan.furniture.length, 1); assert.deepEqual(r.plan.skipped, [])
  const moved = applyReading(doc, a.id, 0, 8500, 'cm')
  assert.ok(moved.ok, moved.message)
  assert.equal(moved.doc.entities[2].pts[0].x - 800, moved.doc.entities[1].pts[0].x - 500)
})
