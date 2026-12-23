import { docToJson, parseDraftJson } from '../src/draft/exporter.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recognize, applyStroke, defaultSmart } from '../src/draft/smart.ts'
import { applyReading, derivedWalls } from '../src/draft/survey.ts'
import { newDoc, newPoly } from '../src/draft/model.ts'
import { planRoom } from '../src/draft/convert.ts'

let seed = 7
const noise = a => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - .5) * 2 * a }
/** A shaky hand-drawn path through the corners, z = 1 px per cm. */
const stroke = (corners, shake = 4, step = 6) => corners.slice(1).flatMap((b, i) => {
  const a = corners[i], n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
  return Array.from({ length: n }, (_, k) => ({ x: a[0] + (b[0] - a[0]) * k / n + noise(shake), y: a[1] + (b[1] - a[1]) * k / n + noise(shake) }))
})
const rect = [[0, 0], [400, 6], [405, 300], [-3, 296], [2, 4]]
const lShape = [[0, 0], [500, 0], [500, 200], [300, 205], [300, 400], [0, 395], [0, 3]]
const uShape = [[0, 0], [150, 0], [150, 200], [350, 200], [350, 0], [500, 0], [500, 350], [0, 350], [3, 6]]
const axis = pts => pts.every((a, i) => { const b = pts[(i + 1) % pts.length]; return a.x === b.x || a.y === b.y })
const go = (c, o = {}) => recognize(stroke(c), 1, { ...defaultSmart(), ...o })

for (const [name, path, n] of [['rectangle', rect, 4], ['L room', lShape, 6], ['U room', uShape, 8]]) {
  test(`smart draw: shaky ${name} becomes ${n} square corners`, () => {
    for (let s = 1; s <= 12; s++) {
      seed = s * 101
      const r = go(path)
      assert.ok(r && r.closed && r.certain, 'recognised')
      assert.equal(r.pts.length, n, JSON.stringify(r.pts))
      assert.ok(axis(r.pts), 'axis aligned')
    }
  })
}
test('smart draw: nearly closed and overshooting outlines close', () => {
  for (const end of [[2, 45], [2, -30]]) assert.equal(go([...rect.slice(0, 4), end]).closed, true)
})
test('smart draw: a deliberate diagonal wall stays diagonal', () => {
  const r = go([[0, 0], [400, 0], [400, 200], [280, 320], [0, 320], [0, 0]], { angle45: false })
  assert.equal(r.pts.length, 5)
  assert.ok(r.pts.some((a, i) => { const b = r.pts[(i + 1) % 5]; return Math.abs(a.x - b.x) > 40 && Math.abs(a.y - b.y) > 40 }))
})
test('smart draw: snapping disabled keeps the drawn tilt', () => {
  const r = go([[0, 0], [400, 30], [380, 320], [-20, 300], [0, 0]], { snap: false })
  assert.ok(!axis(r.pts))
})
test('smart draw: connected strokes join into one closed room', () => {
  let doc = newDoc('t')
  for (const s of [[[0, 0], [400, 0], [400, 300]], [[404, 296], [0, 300]], [[3, 303], [0, 4]]]) doc = applyStroke(doc, stroke(s, 2), 1, defaultSmart()).doc
  assert.equal(doc.entities.length, 1)
  const room = doc.entities[0]
  assert.equal(room.closed, true); assert.equal(room.role, 'room'); assert.equal(room.pts.length, 4); assert.ok(axis(room.pts), JSON.stringify(room.pts))
})
test('smart draw: a scribble is kept as a sketch, not turned into wrong walls', () => {
  const scribble = Array.from({ length: 260 }, (_, i) => ({ x: 100 + Math.cos(i / 7) * (40 + i / 3), y: 100 + Math.sin(i / 5) * (30 + i / 4) }))
  const r = applyStroke(newDoc('t'), scribble, 1, defaultSmart())
  assert.ok(r.doc.entities.every(e => e.kind === 'free' || (e.kind === 'poly' && e.closed)))
  assert.equal(applyStroke(newDoc('t'), [{ x: 0, y: 0 }, { x: 2, y: 1 }], 1, defaultSmart()), null)
})

const P = (pts) => { const room = newPoly(pts.map(([x, y]) => ({ x, y })), true, 'room', 'Room'); return { doc: { ...newDoc('t'), entities: [room] }, id: room.id } }
const lengths = p => p.pts.map((a, i) => Math.hypot(p.pts[(i + 1) % p.pts.length].x - a.x, p.pts[(i + 1) % p.pts.length].y - a.y))
function survey(shape, truth, order) {
  let { doc, id } = P(shape)
  const done = new Map()
  for (const i of order) {
    const r = applyReading(doc, id, i, truth[i] * 10, 'cm')
    assert.ok(r.ok, `wall ${i + 1}: ${r.message}`)
    doc = r.doc; done.set(i, truth[i])
    const len = lengths(doc.entities[0])
    for (const [k, v] of done) assert.ok(Math.abs(len[k] - v) < .02, `confirmed wall ${k + 1} kept`)
  }
  return doc
}
test('quick measure: rectangle width moves the opposite wall and marks it derived', () => {
  const { doc, id } = P([[0, 0], [400, 0], [400, 300], [0, 300]])
  const next = applyReading(doc, id, 0, 4500, 'cm').doc.entities[0]
  assert.deepEqual(lengths(next).map(Math.round), [450, 300, 450, 300])
  assert.deepEqual([...derivedWalls(next)], [2])
})
const L = [[0, 0], [500, 0], [500, 200], [300, 200], [300, 400], [0, 400]]
const Lt = [520, 210, 215, 190, 305, 400]
for (const [name, order] of [['forward', [0, 1, 2, 3, 4, 5]], ['reverse', [5, 4, 3, 2, 1, 0]], ['skipped', [0, 3, 1, 4, 2, 5]]]) {
  test(`quick measure: L room, ${name} order`, () => { survey(L, Lt, order) })
}
test('quick measure: U room in skipped order keeps every reading', () => {
  const U = [[0, 0], [150, 0], [150, 200], [350, 200], [350, 0], [500, 0], [500, 350], [0, 350]]
  survey(U, [160, 190, 210, 190, 140, 345, 510, 345], [6, 0, 2, 4, 1, 5, 3, 7])
})
test('quick measure: a conflicting reading is refused and names the wall to clear', () => {
  const { doc, id } = P([[0, 0], [400, 0], [400, 300], [0, 300]])
  const a = applyReading(doc, id, 0, 4500, 'cm').doc
  const bad = applyReading(a, id, 2, 4000, 'cm')
  assert.equal(bad.ok, false); assert.deepEqual(bad.unlock.edges, [0])
  const forced = applyReading(a, id, 2, 4000, 'cm', true)
  assert.ok(forced.ok); assert.equal(forced.doc.entities[0].me[0], null); assert.equal(forced.doc.entities[0].me[2].mm, 4000)
})
test('quick measure: impossible lengths never produce a crossed outline', () => {
  const { doc, id } = P(L)
  const a = applyReading(doc, id, 0, 1000, 'cm')
  assert.ok(!a.ok || lengths(a.doc.entities[0]).every(l => l >= 1))
  assert.equal(applyReading(doc, id, 0, 0, 'cm').ok, false)
})
test('quick measure: angled room closes with every confirmed length, then converts to 3D', () => {
  const shape = [[0, 0], [400, 0], [400, 200], [280, 320], [0, 320]]
  const truth = [410, 205, 169.7, 290, 325]
  let { doc, id } = P(shape)
  for (const i of [0, 1, 3, 4, 2]) {
    if (i === 2) assert.equal(applyReading(doc, id, 2, 1720, 'cm').ok, false, 'a slanted wall the other readings already fix cannot be 2 cm longer')
    const r = applyReading(doc, id, i, truth[i] * 10, 'cm'); assert.ok(r.ok, `${i} ${r.message}`); doc = r.doc
  }
  lengths(doc.entities[0]).forEach((l, i) => assert.ok(Math.abs(l - truth[i]) < .05, `${i}: ${l}`))
  const plan = planRoom(doc, id)
  assert.ok(plan.ok, plan.reason)
  assert.equal(plan.plan.boundary.vertices.length, 5)
})

test('a wall angle stored against a wall that no longer has that heading is ignored', () => {
  const room = newPoly([{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }], true, 'room', 'Room')
  room.angles = { 0: 45 }
  const doc = { ...newDoc('t', 'room'), entities: [room] }
  const r = applyReading(doc, room.id, 0, 5000, 'cm')
  assert.ok(r.ok, r.message)
  const next = r.doc.entities[0]
  assert.ok(Math.abs(next.pts[1].y - next.pts[0].y) < .01, 'wall 1 stays horizontal')
  assert.equal(next.angles, undefined)
  const kept = newPoly([{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }], true, 'room', 'Room')
  kept.angles = { 0: 0 }
  const back = parseDraftJson(docToJson([{ ...newDoc('t', 'room'), entities: [kept] }])).docs[0].entities[0]
  assert.deepEqual(back.angles, { 0: 0 })
})
