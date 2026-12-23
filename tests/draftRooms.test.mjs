import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectRooms } from '../src/apartment/detect.ts'
import { adoptRoom, buildPlan, handoffOf, isNewRoom, measureConnected, openingClash } from '../src/draft/rooms.ts'
import { dimItems } from '../src/draft/dimsLayout.ts'
import { applyReading } from '../src/draft/survey.ts'
import { newDoc, newPoly, newRect, meas } from '../src/draft/model.ts'
import { newOpening, openingGeometry } from '../src/draft/ops.ts'
import { createRoom, normalizeProject } from '../src/model.ts'
import { fitOpenings } from '../src/geometry.ts'

const P = a => a.map(([x, y]) => ({ x, y }))
const docOf = (...entities) => ({ ...newDoc('Flat', 'house'), entities })
const kitchen = () => newPoly(P([[0, 0], [400, 0], [400, 300], [0, 300]]), true, 'room', 'Kitchen')
const bedroom = () => newPoly(P([[400, 0], [700, 0], [700, 300], [400, 300]]), true, 'room', 'Bedroom')
const build = (doc, scope = 'all', selected = '', options = {}) => buildPlan(doc, detectRooms(doc), scope, selected, options)

test('two connected rooms hand over two spaces', () => {
  const a = kitchen(), b = bedroom(), out = build(docOf(a, b))
  assert.equal(out.ok, true, out.reason)
  const hand = handoffOf(out)
  assert.equal(hand.room.spaces.length, 2)
  assert.equal(hand.room.boundary, undefined)
  assert.equal(out.apartment.internalWalls, 1)
})

test('excluding down to one room hands over a boundary', () => {
  const a = kitchen(), b = bedroom(), hand = handoffOf(build(docOf(a, b), 'all', '', { exclude: [b.id] }))
  assert.equal(hand.room.spaces, undefined)
  assert.equal(hand.room.boundary.vertices.length, 4)
})

test('selected room keeps a door drawn on the neighbour side of the shared wall', () => {
  const a = kitchen(), b = bedroom(), door = newOpening('door', a.id, 1, 150, 300)
  const out = build(docOf(a, b, door), 'selected', b.id)
  assert.equal(out.ok, true, out.reason)
  assert.equal(handoffOf(out).content.doors.length, 1)
})

test('an unrelated open outline blocks the floor plan but not the selected room', () => {
  const a = kitchen(), open = newPoly(P([[900, 0], [1200, 0], [1200, 300]]), false, 'room', 'Unfinished')
  const doc = docOf(a, open)
  assert.equal(build(doc).ok, false)
  assert.equal(build(doc, 'all', '', { exclude: [open.id] }).ok, true)
  assert.equal(build(doc, 'selected', a.id).ok, true)
})

test('a second door from the other side of a shared wall is refused', () => {
  const a = kitchen(), b = bedroom(), door = newOpening('door', a.id, 1, 150, 300)
  const doc = docOf(a, b, door)
  assert.match(openingClash(doc, newOpening('door', b.id, 3, 150, 300)), /already in this wall/)
  assert.equal(openingClash(doc, newOpening('door', b.id, 1, 150, 300)), null)
})

test('a room made of wall lines becomes an outline and keeps readings and openings', () => {
  const a = kitchen()
  const line = newPoly(P([[400, 0], [700, 0], [700, 300], [400, 300]]), false, 'custom', 'Wall line 2')
  line.me = [meas(3000, 'cm'), null, null]
  const window = newOpening('window', line.id, 1, 150, 300)
  const doc = docOf(a, line, window)
  const room = detectRooms(doc).rooms.find(r => r.lines)
  const made = adoptRoom(doc, room)
  const poly = made.doc.entities.find(e => e.id === made.id)
  assert.equal(poly.closed, true)
  assert.equal(poly.me.filter(Boolean).length, 1)
  assert.ok(!made.doc.entities.some(e => e.id === line.id))
  assert.equal(made.doc.entities.find(e => e.kind === 'window').host, made.id)
  assert.equal(detectRooms(made.doc).rooms.length, 2)
})

test('a reading accepted within tolerance is shown as entered, not as a conflict', () => {
  const a = kitchen()
  a.me = [meas(4000, 'cm'), null, meas(4004, 'cm'), null]
  const top = tolerance => dimItems(docOf(a), 'all', [], 'cm', '', tolerance).find(i => i.key === `${a.id}:e2`)
  assert.equal(top(.5).status, 'confirmed')
  assert.match(top(.5).text, /^400\.4/)
  assert.equal(top(.05).status, 'conflict')
})

test('resizing a rectangle room keeps its neighbour attached', () => {
  const a = { ...newRect(0, 0, 400, 300, 'room', 'Kitchen') }, b = bedroom()
  const r = measureConnected(docOf(a, b), { kind: 'rectW', id: a.id }, 4500)
  assert.equal(r.ok, true, r.message)
  assert.equal(Math.min(...r.doc.entities.find(e => e.id === b.id).pts.map(p => p.x)), 450)
})

test('a measured wall in Quick Measure keeps the neighbour attached', () => {
  const a = kitchen(), b = bedroom()
  const r = applyReading(docOf(a, b), a.id, 0, 4500, 'cm', false, .5)
  assert.equal(r.ok, true, r.message)
  assert.equal(Math.min(...r.doc.entities.find(e => e.id === b.id).pts.map(p => p.x)), 450)
})

test('a second shape beside a room is a new room; one inside it is not', () => {
  const doc = docOf(kitchen())
  assert.equal(isNewRoom(doc, P([[400, 0], [700, 0], [700, 300], [400, 300]])), true)
  assert.equal(isNewRoom(doc, P([[10, 10], [200, 10], [200, 200], [10, 200]])), false)
})

test('a door moved onto a new outline keeps its physical swing', () => {
  // Drawn anticlockwise as a wall line, so the open line's inward side differs from the closed room's.
  const a = kitchen()
  for (const pts of [[[400, 0], [700, 0], [700, 300], [400, 300]], [[400, 300], [700, 300], [700, 0], [400, 0]]]) {
    const line = newPoly(P(pts), false, 'custom', 'Wall line 2'), door = newOpening('door', line.id, 1, 150, 300)
    const doc = docOf(a, line, door)
    const physical = (d, o) => { const n = openingGeometry(d, o).normal, k = o.swing === 'in' ? 1 : -1; return [Math.round(n.x * k) + 0, Math.round(n.y * k) + 0] }
    const made = adoptRoom(doc, detectRooms(doc).rooms.find(r => r.lines))
    assert.deepEqual(physical(made.doc, made.doc.entities.find(e => e.id === door.id)), physical(doc, door))
  }
})

test('selected room: a neighbour-hosted door still swings to the same physical side', () => {
  const a = kitchen(), b = bedroom(), door = newOpening('door', a.id, 1, 150, 300)
  const doc = docOf(a, b, door)
  // Swinging into the kitchen is swinging out of the bedroom.
  assert.equal(handoffOf(build(doc, 'selected', b.id)).content.doors[0].swing, 'out')
  assert.equal(handoffOf(build(doc, 'selected', a.id)).content.doors[0].swing, 'in')
  assert.equal(handoffOf(build(doc)).content.doors[0].swing, 'in')
})

test('the two-room hand-off survives the way App creates and reloads the project', () => {
  const a = kitchen(), b = bedroom(), door = newOpening('door', a.id, 1, 150, 300)
  const hand = handoffOf(build(docOf(a, b, door)))
  const project = createRoom('Flat', 'custom', hand.room)
  project.doors = hand.content.doors; project.windows = hand.content.windows
  project.annotations = hand.content.annotations; project.layouts[0].furniture = hand.content.furniture
  assert.equal(fitOpenings(project), null)
  const loaded = normalizeProject(JSON.parse(JSON.stringify(project)), true)
  assert.equal(loaded.room.spaces.length, 2)
  assert.equal(loaded.doors.length, 1)
})
