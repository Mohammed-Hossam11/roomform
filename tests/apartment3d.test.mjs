import test from 'node:test'
import assert from 'node:assert/strict'
import { apartmentWalls, faceSpace, isCutWall, openingSlab } from '../src/roomSurfaces.ts'

const room = (id, x, ceiling, w = 300) => ({ id, name: id, type: 'other', ceiling,
  pts: [{ x, y: 0 }, { x: x + w, y: 0 }, { x: x + w, y: 300 }, { x, y: 300 }], wallIds: ['t', 'r', 'b', 'l'].map(k => id + k) })
const door = (id, edge, start = 100) => ({ id, edge, wall: 'top', start, width: 90, height: 210, hinge: 'start', swing: 'in' })
/** Two rooms side by side; `gap` 0 shares a line, otherwise the gap is the wall. Both record the same doorway. */
const project = gap => ({ room: { width: 600 + gap, depth: 300, ceiling: 300, wallThickness: 10, spaces: [room('a', 0, 260), room('b', 300 + gap, 300)] },
  doors: [door('d1', 'ar'), door('d2', 'bl', 110)], windows: [], walls: {} })

for (const [label, gap, T, mid] of [['coincident', 0, 10, 0], ['gap', 20, 20, -10]]) {
  test(`${label} shared wall: one piece, one doorway, the taller height, a face per room`, () => {
    const shared = apartmentWalls(project(gap)).filter(b => b.wall.spaces.length === 2)
    assert.equal(shared.length, 1)
    const { wall, holes, parts, thresholds } = shared[0]
    assert.equal(wall.height, 300)
    assert.deepEqual(holes.map(h => h.id), ['d1'])
    assert.equal(thresholds.length, 1)
    assert.ok(parts.some(p => p.bottom === 210 && p.top === 300), 'lintel above the door')
    assert.equal(faceSpace(wall, -wall.n.x, -wall.n.y), wall.refs[0].space)
    assert.equal(faceSpace(wall, wall.n.x, wall.n.y), wall.refs[1].space)
    assert.ok(isCutWall(wall, { x: .64, y: .77 }))
    assert.deepEqual(openingSlab(project(gap), door('d1', 'ar'), true), { T, mid })
  })
}
test('outside walls are cut only on the camera side', () => {
  const outside = apartmentWalls(project(0)).filter(b => b.wall.spaces.length === 1).map(b => b.wall)
  assert.equal(outside.length, 6)
  const cut = outside.filter(w => isCutWall(w, { x: .64, y: .77 }))
  assert.ok(cut.length && cut.every(w => w.n.x > 0 || w.n.y > 0))
})
