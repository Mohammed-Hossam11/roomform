import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, solids, freePoint, BODY } from '../src/walk.ts'
import { normalizeStudio, initialProject, activeLayout } from '../src/model.ts'

const wall = { ax: 0, ay: 100, bx: 400, by: 100, r: 5 }

test('a wall stops the walker, including in one very long move', () => {
  for (const y of [130, 2000]) assert.ok(Math.abs(walk({ x: 200, y: 0 }, { x: 200, y }, [wall]).y - (100 - 5 - BODY)) < .01)
})
test('walking diagonally slides along the wall', () => {
  const at = walk({ x: 100, y: 60 }, { x: 200, y: 140 }, [wall])
  assert.ok(at.x > 190 && at.y < 100 - BODY)
})
test('only open doors leave a gap', () => {
  const project = initialProject()
  const door = project.doors[0]
  assert.ok(door, 'starter room has a door')
  const closed = solids(project, {}), open = solids(project, { [door.id]: true })
  assert.ok(open.length >= closed.length)
  assert.notDeepEqual(open, closed)
})
test('the construction preset survives a reload and unknown values are dropped', () => {
  const project = initialProject()
  activeLayout(project).appearance.surface = 'brick'
  const reload = p => activeLayout(normalizeStudio({ kind: 'roomform-studio', rooms: [JSON.parse(JSON.stringify(p))], activeRoomId: p.id }).rooms[0]).appearance.surface
  assert.equal(reload(project), 'brick')
  activeLayout(project).appearance.surface = 'marble'
  assert.equal(reload(project), undefined)
})

/* ---- apartments and furniture ---- */
const P = a => a.map(([x, y]) => ({ x, y }))
const space = (id, pts) => ({ id, name: id, type: 'other', ceiling: 280, pts: P(pts), wallIds: pts.map((_, k) => `${id}:w${k}`) })
const flat = (spaces, doors = []) => ({ ...initialProject(), doors, windows: [], room: { width: 815, depth: 300, ceiling: 280, spaces } })
const door = (edge, start, width, extra = {}) => ({ id: 'd', edge, kind: 'hinged', wall: 'right', start, width, height: 210, hinge: 'start', swing: 'in', ...extra })
const item = (kind, x, y, width, depth, height, extra = {}) => ({ id: `${kind}-${x}-${y}`, kind, name: kind, x, y, width, depth, height, rotation: 0, color: '#999999', material: 'white', ...extra })
const rooms = gap => [space('a', [[0, 0], [400, 0], [400, 300], [0, 300]]), space('b', [[400 + gap, 0], [800 + gap, 0], [800 + gap, 300], [400 + gap, 300]])]
/** Walk in frame-sized steps, as the camera does. */
const stroll = (from, to, list, n = 200) => { let at = from; for (let i = 0; i < n; i++) { const dx = to.x - at.x, dy = to.y - at.y, l = Math.hypot(dx, dy); if (l < 1) break; at = walk(at, { x: at.x + dx / Math.max(1, l / 4), y: at.y + dy / Math.max(1, l / 4) }, list) } return at }

for (const gap of [0, 15, 40]) test(`a shared wall (gap ${gap}) blocks with the door closed and passes with it open`, () => {
  // Edge 1 of room a runs down x = 400; the 80 cm door is at y 100..180.
  const project = flat(rooms(gap), [door('a:w1', 100, 80)])
  const start = { x: 300, y: 140 }, goal = { x: 500 + gap, y: 140 }
  assert.ok(stroll(start, goal, solids(project, {})).x < 400 - BODY + 6)
  assert.ok(stroll(start, goal, solids(project, { d: true })).x > 490 + gap)
  // Away from the doorway the wall still blocks.
  assert.ok(stroll({ x: 300, y: 250 }, { x: 500 + gap, y: 250 }, solids(project, { d: true })).x < 400)
  assert.ok(stroll({ x: 100, y: 150 }, { x: -100, y: 150 }, solids(project, { d: true })).x > 0)
})
test('a sliding door hosted on the far side of a shared wall clears only its open half', () => {
  // Edge 3 of room b runs up the shared line (from y 300 to 0); the panel leaves y 140..200 free.
  const project = flat(rooms(0), [door('b:w3', 100, 120, { kind: 'sliding', hinge: 'start' })])
  const list = solids(project, { d: true })
  assert.ok(stroll({ x: 300, y: 110 }, { x: 500, y: 110 }, list).x > 490)
  assert.ok(stroll({ x: 300, y: 170 }, { x: 500, y: 170 }, list).x < 400)
})
test('major furniture blocks; rugs, chairs, wall items and high parts do not', () => {
  const project = flat(rooms(0))
  const at = (extra) => stroll({ x: 100, y: 150 }, { x: 350, y: 150 }, solids(project, {}, [extra])).x
  for (const solid of [item('bed', 220, 150, 100, 200, 50), item('wardrobe', 220, 150, 60, 120, 220), item('custom', 220, 150, 30, 30, 280, { structural: 'column' })])
    assert.ok(at(solid) < 220 - solid.width / 2 - 10, solid.kind)
  for (const soft of [item('rug', 220, 150, 100, 200, 2), item('chair', 220, 150, 60, 60, 90), item('part', 220, 150, 100, 40, 40, { lift: 180 }), item('mirror-rect', 220, 150, 80, 3, 100, { mount: 'wall' })])
    assert.ok(at(soft) > 340, soft.kind)
})
test('a rotated footprint blocks along its turned shape', () => {
  const list = solids(flat(rooms(0)), {}, [item('sofa', 200, 150, 200, 60, 80, { rotation: 90 })])
  assert.ok(stroll({ x: 100, y: 70 }, { x: 350, y: 70 }, list).x < 170)
})
test('furniture close to a wall never pushes the walker through it', () => {
  const project = flat(rooms(0))
  // The top wall face is y = 0; 24.5 cm to the wardrobe is narrower than the body needs.
  const list = solids(project, {}, [item('wardrobe', 200, 54.5, 120, 60, 220)])
  const walls = solids(project, {})
  for (const [x, y] of [[100, 40], [100, 100], [140, 120], [320, 30], [200, 150]]) for (const goal of [{ x: 200, y: -200 }, { x: 320, y: 0 }, { x: 80, y: 0 }, { x: 200, y: 20 }]) {
    let at = { x, y }
    if (y < 110 && x > 120 && x < 280) continue
    for (let i = 0; i < 150; i++) {
      const l = Math.hypot(goal.x - at.x, goal.y - at.y) || 1
      at = walk(at, { x: at.x + (goal.x - at.x) / l * 8, y: at.y + (goal.y - at.y) / l * 8 }, list)
      assert.ok(at.y > BODY - 1.5, `through the wall at ${at.x.toFixed(1)}, ${at.y.toFixed(1)} from ${x},${y}`)
    }
    assert.deepEqual(walk(at, at, walls), at)
  }
})
test('someone who starts inside a footprint can walk out', () => {
  const list = solids(flat(rooms(0)), {}, [item('bed', 200, 150, 160, 200, 50)])
  assert.ok(stroll({ x: 200, y: 150 }, { x: 350, y: 150 }, list).x > 340)
})
test('freePoint finds a clear spot inside an L-shaped furnished room', () => {
  const room = space('l', [[0, 0], [400, 0], [400, 200], [200, 200], [200, 400], [0, 400]])
  const list = solids(flat([room, space('b', [[400, 0], [700, 0], [700, 200], [400, 200]])]), {}, [item('bed', 100, 100, 180, 190, 50)])
  for (const preferred of [{ x: 100, y: 100 }, { x: 350, y: 350 }]) {
    const at = freePoint(room, list, preferred)
    assert.ok(at.x > 20 && at.y > 20 && !(at.x > 180 && at.y > 180) && !(at.x < 200 && at.y < 205), JSON.stringify(at))
    const moved = walk(at, at, list)
    assert.ok(Math.hypot(moved.x - at.x, moved.y - at.y) <= 1)
  }
})
test('a narrow column saved before the structural flag still blocks', () => {
  const list = solids(flat(rooms(0)), {}, [item('custom', 220, 150, 30, 30, 280, { name: 'Column 2' })])
  assert.ok(stroll({ x: 100, y: 150 }, { x: 350, y: 150 }, list).x < 200)
})
