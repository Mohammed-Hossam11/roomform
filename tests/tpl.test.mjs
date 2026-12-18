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
