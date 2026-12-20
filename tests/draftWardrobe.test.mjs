import test from 'node:test'
import assert from 'node:assert/strict'
import { wardrobeFigures } from '../src/draft/wardrobeFigures.ts'
import { newWardrobe } from '../src/draft/model.ts'

test('reference wardrobe figures', () => {
  const f = wardrobeFigures(newWardrobe(0, 0))
  assert.equal(f.mainH, 210)
  assert.equal(f.upperDoorW, 60)
  assert.equal(f.lowerDoorW, 60)
  assert.equal(f.innerW, 236)
  assert.equal(f.innerD, 56)
  assert.equal(f.innerH, 276)
})

test('derived values follow the numbers', () => {
  const w = { ...newWardrobe(0, 0), h: 260, upperH: 60, upperDoors: 2, lowerDoors: 3, w: 300, panel: 1.8 }
  const f = wardrobeFigures(w)
  assert.equal(f.mainH, 200)
  assert.equal(f.upperDoorW, 150)
  assert.equal(f.lowerDoorW, 100)
  assert.equal(f.innerW, 296.4)
})

test('degenerate input never yields NaN/negative', () => {
  const f = wardrobeFigures({ ...newWardrobe(0, 0), upperH: 400, upperDoors: 0, panel: 100 })
  assert.equal(f.mainH, 0)
  assert.equal(f.upperDoorW, 240)
  assert.equal(f.innerD, 0)
})
