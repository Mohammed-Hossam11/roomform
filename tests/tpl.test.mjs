import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeProject } from '../src/model.ts'
import { buildActualBedroom, ACTUAL_BEDROOM_ID } from '../src/template.ts'
import { warnings, inside } from '../src/geometry.ts'

test('actual bedroom template is valid and survives a save/load round trip', () => {
  const p = buildActualBedroom()
  assert.equal(p.room.width, 520); assert.equal(p.room.depth, 320)
  assert.equal(p.doors[0].start, 368); assert.equal(p.doors[0].width, 90)
  const q = normalizeProject(JSON.parse(JSON.stringify(p)))
  assert.equal(q.templateId, ACTUAL_BEDROOM_ID)
  const a = p.layouts[0], b = q.layouts[0]
  assert.equal(b.furniture.length, a.furniture.length, 'no item dropped')
  assert.equal(b.furniture.filter(f => f.groupId).length, a.furniture.filter(f => f.groupId).length, 'groups kept')
  assert.equal(b.furniture.filter(f => f.part).length, a.furniture.filter(f => f.part).length)
  assert.ok(b.appearance.finish?.bottom?.kind === 'stripes' && b.appearance.ceiling?.crown)
  assert.ok(q.windows[0].arch === 35)
  const bad = []
  for (const f of b.furniture) { if (!inside(f, q)) bad.push(['outside', f.name]); const w = warnings(f, b.furniture, q); if (w.length) bad.push([f.name, ...w]) }
  console.log(b.furniture.length, 'items; warnings:', JSON.stringify(bad, null, 1))
  assert.equal(bad.length, 0)
})

import { moveTo, resizeStart, resizeTo } from '../src/dragMove.ts'
import { groupOf } from '../src/sofa.ts'
import { freshCopy } from '../src/model.ts'

test('3D drag placement never leaves the room and keeps groups together', () => {
  const p = buildActualBedroom(), all = p.layouts[0].furniture
  const bed = all.find(f => f.name === 'Bed 2 (right)')
  const res = moveTo(bed, [bed], all, p, { x: 5000, y: 100 }, true)
  assert.ok(res && res[0].x + res[0].width / 2 <= p.room.width, 'bed stays inside the right wall')
  const door = all.find(f => f.part?.role === 'door' && f.groupId)
  const members = groupOf(door, all)
  assert.ok(members.length > 20)
  const moved = moveTo(door, members, all, p, { x: door.x + 10, y: door.y }, false)
  if (moved) { assert.equal(moved.length, members.length); assert.ok(Math.abs(moved[0].x - members[0].x - 10) < 1e-6) }
})

test('3D corner resize keeps the opposite corner fixed and stops at walls', () => {
  const p = buildActualBedroom(), all = p.layouts[0].furniture
  const bed = all.find(f => f.name === 'Bed 2 (right)')
  const rs = resizeStart(bed, 1, 1)
  const out = resizeTo(rs, bed, p, { x: 9000, y: 9000 }, true, false)
  assert.ok(out && out.x + out.width / 2 <= p.room.width + 0.01 && out.y + out.depth / 2 <= p.room.depth + 0.01)
  const small = resizeTo(rs, bed, p, { x: rs.anchor.x - 40, y: rs.anchor.y - 40 }, true, false)
  assert.ok(small && small.width >= 10)
})

test('a duplicated template room is an independent copy (not the template original)', () => {
  const p = buildActualBedroom(), c = freshCopy(p, 'Copy')
  assert.equal(c.templateId, undefined)
  assert.notEqual(c.id, p.id)
  assert.equal(c.layouts[0].furniture.length, p.layouts[0].furniture.length)
  assert.equal(new Set(c.layouts[0].furniture.map(f => f.id)).size, c.layouts[0].furniture.length)
  assert.ok(c.layouts[0].furniture.filter(f => f.groupId).every(f => !p.layouts[0].furniture.some(o => o.groupId === f.groupId)), 'group ids are remapped')
})

test('bottom wall order is DESK -> BED -> DESK -> BED, inside the room, no overlaps', () => {
  const p = buildActualBedroom(), all = p.layouts[0].furniture
  const row = all.filter(f => (f.kind === 'desk' || f.kind === 'bed')).sort((a, b) => a.x - b.x)
  assert.deepEqual(row.map(f => f.kind), ['desk', 'bed', 'desk', 'bed'])
  for (let i = 1; i < row.length; i++) assert.ok(row[i - 1].x + row[i - 1].width / 2 <= row[i].x - row[i].width / 2 + 0.01, 'units do not overlap')
  assert.ok(row[0].x - row[0].width / 2 >= 0 && row[3].x + row[3].width / 2 <= p.room.width)
  assert.equal(p.doors[0].start, 368); assert.equal(p.doors[0].width, 90)
})

import { upgradeBedroomLayout, hasOldBedroomLayout } from '../src/template.ts'
test('rooms saved with the old Bed-Desk-Bed layout are upgraded safely with a backup', () => {
  const fresh = buildActualBedroom()
  assert.equal(hasOldBedroomLayout(fresh), false)
  assert.equal(upgradeBedroomLayout(fresh), null)
  const old = JSON.parse(JSON.stringify(fresh))
  // the pre-correction template had ONE desk (no Desk 2 / its overhead unit)
  old.layouts[0].furniture = old.layouts[0].furniture.filter(i => i.name !== 'Desk 2' && !['Desk 2', 'Desk 2 Overhead Unit'].includes(i.part?.section))
  const f = old.layouts[0].furniture
  f.find(i => i.name === 'Bed 1 (left)').name = 'West Single Bed'; f.find(i => i.name === 'Bed 2 (right)').name = 'East Single Bed'; f.find(i => i.name === 'Desk 1 (left)').name = 'Study Desk'
  const keepIds = f.filter(i => i.kind === 'part' && i.part.section === 'Top Trim').map(i => i.id)
  const up = upgradeBedroomLayout(old)
  assert.ok(up && up.designs === 1)
  const nf = up.project.layouts[0].furniture
  assert.deepEqual(nf.filter(i => i.kind === 'desk' || i.kind === 'bed').sort((a, b) => a.x - b.x).map(i => i.kind), ['desk', 'bed', 'desk', 'bed'])
  assert.ok(keepIds.every(id => nf.some(i => i.id === id)), 'unrelated items kept')
  assert.equal(up.project.layouts.length, 2); assert.ok(up.project.layouts[1].name.startsWith('Backup '))
  assert.equal(hasOldBedroomLayout(up.project), false, 'backup design does not re-trigger the offer')
  assert.equal(upgradeBedroomLayout(up.project), null, 'idempotent')
})

import { hostOf, attachedTo } from '../src/geometry.ts'
test('a desk owns its glass top: picking the top resolves to the desk, deleting the desk carries it', () => {
  const f = buildActualBedroom().layouts[0].furniture
  for (const n of ['Desk 1 (left)', 'Desk 2']) {
    const desk = f.find(i => i.name === n), top = f.find(i => i.name === `${n} · Glass Top`)
    assert.equal(hostOf(top, f)?.id, desk.id)
    assert.deepEqual(attachedTo(desk, f).map(i => i.id), [top.id])
  }
  assert.equal(hostOf(f.find(i => i.name === 'Bed 1 (left)'), f), undefined)
  assert.equal(f.filter(i => hostOf(i, f)).length, 2, 'only the two glass tops are attached trim')
})
