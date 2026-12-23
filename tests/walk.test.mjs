import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, solids, BODY } from '../src/walk.ts'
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
