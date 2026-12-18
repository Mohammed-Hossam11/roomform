import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, newFurniture, normalizeProject, CATEGORIES } from '../src/model.ts'
import { PRESETS } from '../src/library.ts'
import { buildActualBedroom } from '../src/template.ts'
import { resolvePlacement, placeClass } from '../src/placement.ts'
import { hasModel } from '../src/Models3D.tsx'

const room = () => buildActualBedroom()
const lay = p => p.layouts.find(l => l.id === p.activeLayoutId) ?? p.layouts[0]

test('library: at least 60 new presets, unique ids, valid categories and recipes', () => {
  assert.ok(PRESETS.length >= 60, `only ${PRESETS.length}`)
  const ids = PRESETS.map(p => p.id); assert.equal(new Set(ids).size, ids.length)
  for (const p of PRESETS) {
    assert.ok(CATEGORIES.includes(p.category), `${p.id} category ${p.category}`)
    assert.ok(p.width > 0 && p.depth > 0 && p.height > 0, p.id)
    if (p.extra?.model) assert.ok(hasModel(p.extra.model), `${p.id} recipe ${p.extra.model}`)
    const f = newFurniture(p.kind, 0, 0, p.id)
    assert.equal(f.name, p.name); assert.equal(f.model, p.extra?.model)
  }
  assert.ok(catalog.length > PRESETS.length)
})

test('floor items land exactly where dropped and wall/ceiling/tabletop rules hold', () => {
  const p = normalizeProject(JSON.parse(JSON.stringify(room()))), all = lay(p).furniture
  const chair = newFurniture('gaming', 0, 0, 'gaming-blue')
  // a free spot (the room is 520 x 320)
  const free = resolvePlacement(p, all, chair, { x: 300, y: 160, h: 0, surface: 'floor' }, 0, false)
  if (free.valid) { assert.equal(Math.round(free.item.x), 300); assert.equal(Math.round(free.item.y), 160) }
  // outside the room is clamped inside, never beyond the walls
  const out = resolvePlacement(p, all, chair, { x: -500, y: 900, h: 0, surface: 'floor' }, 0, false)
  assert.ok(out.item.x >= 0 && out.item.y <= p.room.depth)
  // on top of a desk
  const desk = all.find(f => f.kind === 'desk')
  const lamp = newFurniture('decor', 0, 0, 'lamp-desk'); assert.equal(placeClass(lamp), 'tabletop')
  const onDesk = resolvePlacement(p, all.filter(f => f.supportId !== desk.id), lamp, { x: desk.x, y: desk.y, h: desk.height, surface: 'top', supportId: desk.id }, 0, false)
  assert.ok(onDesk.valid, onDesk.reason); assert.equal(onDesk.item.supportId, desk.id); assert.equal(onDesk.base, desk.height)
  // mirror on a wall keeps the wall + height; ceiling light stays at the ceiling
  const mirror = newFurniture('mirror-rect', 0, 0, 'mirror-wall-rect'); assert.equal(placeClass(mirror), 'wall')
  const wall = resolvePlacement(p, all, mirror, { x: 260, y: 5, h: 140, surface: 'wall' }, 0, false)
  assert.equal(wall.item.mount, 'wall'); assert.ok(wall.item.wall)
  const fan = newFurniture('fan-classic', 0, 0); assert.equal(placeClass(fan), 'ceiling')
  const c = resolvePlacement(p, all, fan, { x: 260, y: 160, h: p.room.ceiling, surface: 'ceiling' }, 0, false)
  assert.equal(c.base, p.room.ceiling - fan.height)
})

test('overlapping furniture is rejected and nothing is created by the resolver', () => {
  const p = normalizeProject(JSON.parse(JSON.stringify(room()))), all = lay(p).furniture, before = all.length
  const bed = all.find(f => f.kind === 'bed')
  const dup = newFurniture('bed', 0, 0, 'bed-king')
  const r = resolvePlacement(p, all, dup, { x: bed.x, y: bed.y, h: 0, surface: 'floor' }, 0, false)
  assert.equal(r.valid, false); assert.match(r.reason, /Overlap/i); assert.equal(all.length, before)
})

test('wall decorations are rejected behind furniture, accepted on a clear wall', () => {
  const p = normalizeProject(JSON.parse(JSON.stringify(room()))), all = lay(p).furniture
  const mirror = newFurniture('mirror-rect', 0, 0, 'mirror-wall-rect')
  // the actual bedroom's top wall is covered by the wardrobe: never hang a mirror there
  const blocked = resolvePlacement(p, all, mirror, { x: 215, y: 4, h: 140, surface: 'wall' }, 0, false)
  assert.equal(blocked.valid, false); assert.match(blocked.reason, /in front of|Overlaps/)
  // same wall with the furniture removed is fine and keeps the wall + height
  const clear = resolvePlacement(p, [], mirror, { x: 215, y: 4, h: 140, surface: 'wall' }, 0, false)
  assert.ok(clear.valid, clear.reason); assert.equal(clear.item.wall, 'top'); assert.ok(Math.abs((clear.item.elevation ?? 0) + mirror.height / 2 - 140) < 1)
})
