import test from 'node:test'
import assert from 'node:assert/strict'
import { activeLayout, createRoom, freshCopy, loadStudio, newDoor, newFurniture, newWindow, normalizeProject, saveStudio, STUDIO_KEY } from '../src/model.ts'
import { clampInside, fitOpenings, inside, mountNearest, placeNear, resizeRoom, warnings } from '../src/geometry.ts'
import { isStructural } from '../src/apartment/structure.ts'
import { freeStretch, openingClashes } from '../src/apartment/rooms.ts'
import { buildDims, ALL_INCLUDE } from '../src/measure.tsx'

const rect = (id, x, y, w, d, extra = {}) => ({ id, name: id, type: 'bedroom', ceiling: 280,
  pts: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }], wallIds: [0, 1, 2, 3].map(i => `${id}:w${i}`), ...extra })
/** Two rooms sharing the line x = 400. */
const spaces = () => [rect('a', 0, 0, 400, 300), rect('b', 400, 0, 300, 300, { type: 'kitchen', ceiling: 260 })]
const apartment = () => createRoom('Home', 'custom', { width: 700, depth: 300, ceiling: 280, spaces: spaces(), wallThickness: 10 })
const item = (x, y, patch = {}) => ({ ...newFurniture('custom', x, y), ...patch })
const json = v => JSON.parse(JSON.stringify(v))
const storage = () => {
  const map = new Map()
  globalThis.localStorage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) }
  return map
}

test('apartment rooms, finishes, openings and outlines survive reload and duplication', () => {
  const p = apartment()
  assert.equal(p.room.boundary, undefined)
  p.doors = [newDoor({ edge: 'a:w1', start: 100, width: 30, height: 120 })]
  p.windows = [newWindow({ edge: 'b:w0', start: 50, width: 100, sill: 80, height: 100 })]
  const outline = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 0, y: 20 }]
  activeLayout(p).furniture = [item(200, 150, { outline, width: 40, depth: 40 })]
  activeLayout(p).appearance.spaces = { b: { walls: '#abc', surface: 'finished', floor: { material: 'walnut', baseColor: '#795539', direction: 'vertical' } } }
  activeLayout(p).appearance.surface = 'brick'
  const q = normalizeProject(json(p))
  assert.deepEqual(q.room.spaces, p.room.spaces)
  assert.equal(q.room.wallThickness, 10)
  assert.equal(q.room.boundary, undefined)
  assert.equal(q.doors[0].width, 30)
  assert.equal(q.doors[0].height, 120)
  assert.deepEqual(json(q.windows), json(p.windows))
  assert.deepEqual(activeLayout(q).furniture[0].outline, outline)
  assert.deepEqual(activeLayout(q).appearance.spaces.b, { walls: '#aabbcc', surface: 'finished', floor: { material: 'walnut', baseColor: '#795539', direction: 'vertical' } })
  const c = freshCopy(q)
  assert.deepEqual(c.room, q.room)
  assert.equal(c.doors[0].edge, 'a:w1')
  assert.deepEqual(normalizeProject(json(c)).room.spaces, p.room.spaces)
})

test('unreadable rooms are kept and backed up, never dropped or squeezed', () => {
  const map = storage()
  const p = apartment()
  p.doors = [newDoor({ edge: 'a:w1', start: 100 })]
  const raw = json(p)
  raw.room.spaces[1].pts = [{ x: 0, y: 0 }]
  activeLayout(raw).furniture = [item(650, 200)]
  const original = JSON.stringify({ version: 3, kind: 'roomform-studio', name: 'H', rooms: [raw], activeRoomId: raw.id })
  map.set(STUDIO_KEY, original)
  const { studio, message } = loadStudio()
  assert.ok(message)
  assert.ok([...map].some(([k, v]) => k.startsWith(STUDIO_KEY + '-backup-') && v === original))
  const room = studio.rooms[0]
  assert.equal(room.room.spaces, undefined)
  assert.deepEqual(room.invalidSpaces.spaces, raw.room.spaces)
  assert.equal(room.invalidSpaces.doors.length, 1)
  assert.equal(activeLayout(room).furniture[0].x, 650)
  saveStudio(studio)
  assert.deepEqual(loadStudio().studio.rooms[0].invalidSpaces.spaces, raw.room.spaces)
  assert.throws(() => normalizeProject(raw, true))
})

test('accents and short hex colours survive a reload', () => {
  const p = createRoom('R', 'standard', { width: 400, depth: 400, ceiling: 270 })
  activeLayout(p).furniture = [item(200, 200, { color: '#222', accent: '#ff0000' }), item(100, 100, { accent: 'nonsense' })]
  const [a, b] = activeLayout(normalizeProject(json(p))).furniture
  assert.equal(a.color, '#222222')
  assert.equal(a.accent, '#ff0000')
  assert.equal(b.accent, undefined)
})

test('columns and walls from before the structural flag are recognised without rewriting them', () => {
  const full = item(0, 0, { height: 280 })
  for (const name of ['Column', 'Pillar 2', 'Wall', 'Wall line 3']) assert.ok(isStructural({ ...full, name }, 280), name)
  assert.ok(!isStructural({ ...full, name: 'Wall', height: 100 }, 280))
  assert.ok(!isStructural({ ...full, name: 'Wall unit' }, 280))
  assert.ok(isStructural({ ...full, name: 'x', structural: 'column', height: 10 }, 280))
})

test('furniture stands in any room but never through a wall', () => {
  const p = apartment()
  assert.ok(inside(item(200, 150), p))
  assert.ok(inside(item(550, 150), p))
  assert.ok(!inside(item(400, 150), p), 'straddling the shared wall')
  // The 10 cm shared wall protrudes 5 cm into both rooms.
  assert.ok(!inside(item(358, 150), p))
  assert.ok(inside(item(355, 150), p))
  assert.equal(clampInside(item(365, 150), p).x, 355)
  const placed = placeNear(item(420, 150), [], p)
  assert.ok(placed.item.x >= 445, 'stays in its own room')
})

test('wall items mount on the face of a room wall, and openings use room edges', () => {
  const p = apartment()
  const mirror = { ...newFurniture('mirror-round', 0, 0), mount: 'wall', elevation: 100 }
  const left = mountNearest(mirror, p, { x: 390, y: 150 }), right = mountNearest(mirror, p, { x: 410, y: 150 })
  assert.equal(left.edge, 'a:w1')
  assert.equal(right.edge, 'b:w3')
  assert.ok(Math.abs(left.x - (400 - 5 - mirror.depth / 2)) < .01)
  assert.ok(Math.abs(right.x - (400 + 5 + mirror.depth / 2)) < .01)
  p.doors = [newDoor({ edge: 'a:w1', start: 105, width: 90 })]
  assert.equal(fitOpenings(p), null)
  assert.ok(warnings(right, [right], p).includes('Covers a door or window on this wall'), 'door hosted by the neighbour')
  p.doors[0].start = 250
  assert.match(fitOpenings(p), /does not fit/)
  p.doors[0].start = 0; p.doors[0].height = 270; p.doors[0].edge = 'b:w3'
  assert.match(fitOpenings(p), /does not fit/, 'taller than that room')
})

test('changing apartment structure keeps the rooms and moves only what must move', () => {
  const p = apartment()
  p.doors = []; p.windows = []
  activeLayout(p).furniture = [item(355, 150), item(400, 40, { name: 'Column', height: 280 })]
  const thicker = { ...p, room: { ...p.room, wallThickness: 30 } }
  const res = resizeRoom(thicker, { width: 700, depth: 300, ceiling: 280 })
  assert.ok(!('error' in res), res.error)
  assert.deepEqual(res.project.room.spaces, p.room.spaces)
  assert.equal(res.project.room.wallThickness, 30)
  assert.equal(activeLayout(res.project).furniture[0].x, 345)
  assert.equal(activeLayout(res.project).furniture[1].x, 400, 'structure is never moved')
  assert.match(resizeRoom(p, { width: 800, depth: 300, ceiling: 280 }).error, /Draft/)
})

test('plan dimensions cover each physical wall once', () => {
  const p = apartment()
  p.doors = []; p.windows = []
  const dims = buildDims(p, activeLayout(p), { mode: 'all', include: ALL_INCLUDE, detail: 'basic', k: 1 }).filter(d => d.kind === 'room')
  assert.equal(dims.length, 7)
})

test('columns and internal walls may stand in a shared wall and are never pushed out of it', () => {
  const p = apartment()
  for (const patch of [{ name: 'Column', height: 280, structural: 'column' }, { name: 'Wall line 2', height: 280, depth: 10, width: 200 }]) {
    const f = item(400, 150, patch)
    assert.ok(inside(f, p), patch.name)
    assert.equal(clampInside(f, p).x, 400)
    assert.deepEqual(warnings(f, [f], p).filter(w => /outside/.test(w)), [])
  }
})

test('a structure change reports lost ceiling height, re-hangs wall items and names new overlaps', () => {
  const base = apartment()
  base.doors = []; base.windows = []
  const lower = json(base); lower.room.spaces[1].ceiling = 220
  activeLayout(base).furniture = [item(550, 150, { name: 'Wardrobe', height: 250 })]
  activeLayout(lower).furniture = activeLayout(base).furniture
  assert.match(resizeRoom(lower, lower.room, base).error, /higher than the 220/)
  assert.ok(warnings(activeLayout(lower).furniture[0], activeLayout(lower).furniture, lower).includes('Taller than the ceiling in this room'))

  const thick = json(base); thick.room.wallThickness = 30
  const mirror = mountNearest({ ...newFurniture('mirror-round', 0, 0), mount: 'wall', elevation: 100 }, thick, { x: 390, y: 150 })
  activeLayout(base).furniture = [mirror]
  const thin = json(base); thin.room.wallThickness = 10
  const hung = activeLayout(resizeRoom(thin, thin.room, base).project).furniture[0]
  assert.ok(Math.abs(hung.x - (395 - mirror.depth / 2)) < .01, 'back on the face')

  activeLayout(base).furniture = [item(355, 150), item(270, 150, { name: 'Other' })]
  const wide = json(base); wide.room.wallThickness = 30
  assert.equal(resizeRoom(wide, wide.room, base).overlapping.length, 1)
})

test('openings from the two sides of a shared wall may not cut into each other', () => {
  const p = apartment()
  p.windows = []
  p.doors = [newDoor({ edge: 'a:w1', start: 50, width: 90 })]
  assert.deepEqual(freeStretch(p, 'b:w3'), { from: 0, to: 160 })
  p.doors.push(newDoor({ edge: 'b:w3', start: 200, width: 90 }))
  assert.equal(openingClashes(p).length, 1)
  p.doors[1].start = 160
  assert.equal(openingClashes(p).length, 0, 'the same doorway from the other side')
})
