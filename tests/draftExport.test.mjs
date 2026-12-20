import test from 'node:test'
import assert from 'node:assert/strict'
import { docToSvg, docToDxf, parseDxfBasic, docToJson, parseDraftJson, defaultExportOptions, exportFileName } from '../src/draft/exporter.ts'
import { newDoc, newRect, newPoly, newCircle, meas, corners } from '../src/draft/model.ts'

const count = (s, sub) => s.split(sub).length - 1
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} !~ ${b}`)
const opts = (o = {}) => ({ ...defaultExportOptions(), date: '2026-01-01', ...o })

function roomDoc(confirmed = true) {
  const d = newDoc('Bedroom', 'room')
  const r = newRect(0, 0, 520, 320, 'room', 'غرفة النوم')
  if (confirmed) { r.mw = meas(5200, 'cm'); r.md = meas(3200, 'cm') }
  d.entities.push(r)
  return d
}

test('SVG: confirmed 520x320 room shows each dimension exactly once', () => {
  const { svg } = docToSvg(roomDoc(), opts())
  assert.ok(svg.startsWith('<?xml') && svg.includes('xmlns="http://www.w3.org/2000/svg"') && svg.includes('viewBox="'))
  assert.ok(svg.includes('>520 cm</text>'))
  assert.ok(svg.includes('>320 cm</text>'))
  assert.ok(count(svg, '520 cm') > 0)
  assert.equal(count(svg, '520 cm'), 1)
  assert.equal(count(svg, '320 cm'), 1)
  assert.ok(count(svg, '<polygon') > 0)
  assert.ok(!svg.includes('#64E7FA') && !svg.includes('#FFBD6F'), 'no cyan/amber on white')
})

test('SVG: estimated:false hides unconfirmed dimensions, confirmed:false hides confirmed ones', () => {
  const est = docToSvg(roomDoc(false), opts({ estimated: false })).svg
  assert.ok(count(est, '<polygon') > 0)
  assert.equal(count(est, '520 cm'), 0)
  assert.equal(count(est, '320 cm'), 0)
  const shown = docToSvg(roomDoc(false), opts()).svg
  assert.equal(count(shown, '520 cm'), 1)
  const noConf = docToSvg(roomDoc(true), opts({ confirmed: false })).svg
  assert.equal(count(noConf, '520 cm'), 0)
  assert.equal(count(docToSvg(roomDoc(true), opts({ dimensions: false })).svg, '520 cm'), 0)
})

test('SVG: dark background uses cyan for confirmed and amber for estimated', () => {
  const d = roomDoc(true)
  const e = newRect(600, 0, 100, 50, 'furniture', 'Table'); d.entities.push(e)
  const { svg } = docToSvg(d, opts({ background: 'dark' }))
  assert.ok(count(svg, '#64E7FA') > 0)
  assert.ok(count(svg, '#FFBD6F') > 0)
})

test('SVG: unit follows options (m and mm)', () => {
  assert.equal(count(docToSvg(roomDoc(), opts({ unit: 'm' })).svg, '5.2 m<'), 1)
  assert.equal(count(docToSvg(roomDoc(), opts({ unit: 'mm' })).svg, '5200 mm<'), 1)
})

test('SVG: escapes XML and keeps Arabic intact', () => {
  const d = roomDoc()
  d.entities.push({ kind: 'text', id: 't1', name: 'n', role: 'annotation', at: { x: 10, y: 10 }, text: '<&>"', size: 12 })
  const { svg } = docToSvg(d, opts({ projectName: 'A<B & "C"', notes: '<script>' }))
  assert.ok(svg.includes('&lt;&amp;&gt;&quot;'))
  assert.ok(!svg.includes('<script>') && svg.includes('&lt;script&gt;'))
  assert.ok(svg.includes('A&lt;B &amp; &quot;C&quot;'))
  assert.ok(svg.includes('غرفة النوم'))
  assert.ok(svg.includes('direction="rtl"'))
})

test('SVG: scale text is honest', () => {
  const a4 = docToSvg(roomDoc(), opts({ paper: 'A4', orientation: 'landscape' }))
  assert.match(a4.scaleText, /^1:\d+$/)
  const n = Number(a4.scaleText.slice(2))
  assert.ok(Number.isInteger(n) && n > 0)
  assert.ok(a4.svg.includes(`Scale: 1:${n}`))
  assert.ok(a4.svg.includes('Printed accuracy must be verified'))
  // 520 cm must fit in the printable width at that scale: 5200 mm / n <= 277 mm
  assert.ok(5200 / n <= 277 + 1e-6)
  const a3 = docToSvg(roomDoc(), opts({ paper: 'A3' }))
  assert.ok(Number(a3.scaleText.slice(2)) < n || Number(a3.scaleText.slice(2)) === n)
  const fit = docToSvg(roomDoc(), opts({ paper: 'fit' }))
  assert.equal(fit.scaleText, 'Fit to page - not to scale')
  assert.ok(fit.svg.includes('Fit to page - not to scale'))
  assert.ok(!fit.svg.includes('Printed accuracy must be verified'))
  assert.ok(a4.width > 0 && a4.height > 0 && a4.width > a4.height)
  const portrait = docToSvg(roomDoc(), opts({ orientation: 'portrait' }))
  assert.ok(portrait.height > portrait.width)
})

test('SVG: poly edges, openings, wardrobe, grid and areas render', () => {
  const d = newDoc('L', 'room')
  const room = newRect(0, 0, 400, 300, 'room', 'Room'); d.entities.push(room)
  d.entities.push({ kind: 'door', id: 'dr', name: 'Door', role: 'opening', host: room.id, side: 'bottom', offset: 50, width: 90, height: 210, sill: 0, hinge: 'start', swing: 'in' })
  d.entities.push({ kind: 'window', id: 'wn', name: 'Win', role: 'opening', host: room.id, side: 'top', offset: 100, width: 120, height: 120, sill: 90, hinge: 'start', swing: 'in' })
  d.entities.push({ kind: 'wardrobe', id: 'wd', name: 'Wardrobe', role: 'furniture', x: 0, y: 0, rot: 0, w: 240, d: 60, h: 280, upperH: 70, upperDoors: 4, lowerDoors: 4, panel: 2, shelves: 0, drawers: 0 })
  const L = newPoly([{ x: 500, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 100 }, { x: 650, y: 100 }, { x: 650, y: 300 }, { x: 500, y: 300 }], true, 'room', 'L')
  L.me[0] = meas(3000, 'cm'); d.entities.push(L)
  const { svg } = docToSvg(d, opts({ grid: true, areas: true }))
  assert.ok(count(svg, '<path') > 0 && count(svg, '<line') > 0)
  assert.ok(svg.includes('A90 90 0 0 '), 'door arc present')
  assert.equal(count(svg, '>300 cm</text>'), 3, 'poly edges 0 and 5 plus the rect depth')
  assert.ok(count(svg, 'm²') > 0)
})

function dxfDoc() {
  const d = newDoc('dxf', 'room')
  d.entities.push(newRect(10, 20, 520, 320, 'room', 'Room'))
  d.entities.push(newPoly([{ x: 700, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 100 }, { x: 850, y: 100 }, { x: 850, y: 300 }, { x: 700, y: 300 }], true, 'furniture', 'L'))
  d.entities.push(newCircle({ x: 300, y: 500 }, 40.5, 'furniture', 'Round'))
  d.entities.push({ kind: 'arc', id: 'a1', name: 'arc', role: 'annotation', c: { x: 100, y: 600 }, r: 75, a0: 30, a1: 120 })
  d.entities.push({ kind: 'text', id: 't1', name: 't', role: 'annotation', at: { x: 5, y: 7 }, text: 'Hello غرفة', size: 12 })
  return d
}

test('DXF: structure and round trip', () => {
  const doc = dxfDoc()
  const dxf = docToDxf(doc)
  assert.ok(dxf.includes('AC1009') && dxf.includes('$INSUNITS'))
  for (const l of ['ROOM', 'WALLS', 'FURNITURE', 'CUTOUT', 'OPENING', 'ANNOTATION']) assert.ok(dxf.includes('\n' + l + '\n'), l)
  assert.ok(/^[\x00-\x7f]*$/.test(dxf), 'ASCII only')
  const p = parseDxfBasic(dxf)
  assert.equal(p.lines.length, 4 + 6)
  assert.ok(p.lines.length > 0)
  assert.equal(p.circles.length, 1)
  assert.equal(p.arcs.length, 1)
  assert.equal(p.texts.length, 1)
  // rect: 4 lines on ROOM matching the corners
  const c = corners(doc.entities[0])
  const roomLines = p.lines.filter(l => l.layer === 'ROOM')
  assert.equal(roomLines.length, 4)
  roomLines.forEach((l, i) => { near(l.a.x, c[i].x); near(l.a.y, c[i].y); near(l.b.x, c[(i + 1) % 4].x); near(l.b.y, c[(i + 1) % 4].y) })
  const polyLines = p.lines.filter(l => l.layer === 'FURNITURE')
  assert.equal(polyLines.length, 6)
  polyLines.forEach((l, i) => { const a = doc.entities[1].pts[i], b = doc.entities[1].pts[(i + 1) % 6]; near(l.a.x, a.x); near(l.a.y, a.y); near(l.b.x, b.x); near(l.b.y, b.y) })
  near(p.circles[0].c.x, 300); near(p.circles[0].c.y, 500); near(p.circles[0].r, 40.5)
  assert.equal(p.circles[0].layer, 'FURNITURE')
  near(p.arcs[0].c.x, 100); near(p.arcs[0].c.y, 600); near(p.arcs[0].r, 75); near(p.arcs[0].a0, 30); near(p.arcs[0].a1, 120)
  near(p.texts[0].at.x, 5); near(p.texts[0].at.y, 7)
  assert.equal(p.texts[0].text, 'Hello غرفة')
  assert.equal(p.texts[0].layer, 'ANNOTATION')
})

test('DXF: Y axis is flipped in the raw file', () => {
  const raw = parseDxfBasic(docToDxf(dxfDoc()), { flipY: false })
  assert.ok(raw.circles.length > 0)
  near(raw.circles[0].c.y, -500)
  near(raw.circles[0].c.x, 300)
  near(raw.arcs[0].a0, 240); near(raw.arcs[0].a1, 330)
})

test('DXF: openings export as OPENING layer lines and arcs', () => {
  const d = newDoc('o', 'room'); const r = newRect(0, 0, 400, 300, 'room', 'R'); d.entities.push(r)
  d.entities.push({ kind: 'door', id: 'dr', name: 'D', role: 'opening', host: r.id, side: 'bottom', offset: 50, width: 90, height: 210, sill: 0, hinge: 'start', swing: 'in' })
  const p = parseDxfBasic(docToDxf(d))
  assert.ok(p.lines.filter(l => l.layer === 'OPENING').length > 0)
  assert.equal(p.arcs.filter(a => a.layer === 'OPENING').length, 1)
})

test('JSON: round trip gives fresh doc ids and identical content', () => {
  const doc = dxfDoc(); doc.dims.push({ id: 'd1', a: { id: doc.entities[0].id, at: 'v0' }, b: { id: doc.entities[0].id, at: 'v1' }, mode: 'dist', moves: 'a' })
  doc.entities[0].mw = meas(5200, 'cm')
  const text = docToJson([doc])
  assert.equal(JSON.parse(text).kind, 'roomform-draft'); assert.equal(JSON.parse(text).version, 2)
  const { docs, warnings } = parseDraftJson(text)
  assert.deepEqual(warnings, [])
  assert.equal(docs.length, 1)
  assert.notEqual(docs[0].id, doc.id)
  assert.equal(docs[0].entities.length, 5); assert.ok(docs[0].entities.length > 0)
  assert.deepEqual(docs[0].entities, doc.entities)
  assert.deepEqual(docs[0].dims, doc.dims)
  assert.equal(docs[0].name, doc.name)
  // importing twice always yields different ids
  assert.notEqual(parseDraftJson(text).docs[0].id, docs[0].id)
})

test('JSON: bare doc accepted; malformed, wrong kind and non-doc input handled', () => {
  const bare = parseDraftJson(JSON.stringify(dxfDoc()))
  assert.equal(bare.docs.length, 1)
  const bad = parseDraftJson('{not json')
  assert.equal(bad.docs.length, 0); assert.ok(bad.warnings.length > 0)
  const wrong = parseDraftJson(JSON.stringify({ kind: 'something-else', docs: [] }))
  assert.equal(wrong.docs.length, 0); assert.ok(wrong.warnings.length > 0)
  for (const t of ['null', '42', '"x"', '[]', '{}', '{"kind":"roomform-draft"}', '']) {
    const r = parseDraftJson(t); assert.equal(r.docs.length, 0, t); assert.ok(r.warnings.length > 0, t)
  }
})

test('JSON: invalid entities are dropped with warnings, absurd numbers clamped, duplicate ids replaced', () => {
  const good = { kind: 'rect', id: 'dup', name: 'ok', role: 'room', x: 0, y: 0, w: 1e12, d: 100, rot: 0 }
  const payload = { kind: 'roomform-draft', version: 2, docs: [{ v: 2, id: 'x', name: 'N', type: 'bogus', entities: [
    good, { ...good, name: 'second' },
    { kind: 'rect', id: 'b1', x: 'a', y: 0, w: 1, d: 1 },
    { kind: 'poly', id: 'b2', pts: [{ x: 0, y: 0 }], closed: true },
    { kind: 'poly', id: 'b3', pts: [{ x: 0, y: 0 }, { x: 1, y: 'z' }] },
    { kind: 'laser', id: 'b4' }, 5, null,
    { kind: 'circle', id: 'c', c: { x: 1, y: 2 }, r: 10, mr: { mm: 'x', unit: 'cm' } },
    { kind: 'door', id: 'dd', host: 'dup', side: 'weird', offset: 1, width: 90 },
  ], dims: [{ id: 'q', a: 5, b: 6 }] }] }
  const { docs, warnings } = parseDraftJson(JSON.stringify(payload))
  assert.equal(docs.length, 1)
  const d = docs[0]
  assert.equal(d.type, 'free')
  assert.equal(d.entities.length, 3)
  assert.ok(warnings.length >= 7, warnings.join('|'))
  assert.equal(d.entities[0].w, 1e6)
  assert.equal(new Set(d.entities.map(e => e.id)).size, 3)
  assert.equal(d.entities[0].id, 'dup'); assert.notEqual(d.entities[1].id, 'dup')
  assert.equal(d.entities[2].kind, 'circle'); assert.equal(d.entities[2].mr, null)
  assert.equal(d.dims.length, 0)
  assert.ok(warnings.some(w => w.includes('laser')))
})

test('exportFileName is safe with a fallback', () => {
  const d = newDoc('My: Room/1?', 'room')
  assert.equal(exportFileName(d, '.SVG'), 'My-Room-1.svg')
  assert.equal(exportFileName(newDoc('   ', 'room'), 'png'), 'draft.png')
  assert.equal(exportFileName(newDoc('غرفة النوم', 'room'), 'json'), 'غرفة-النوم.json')
  assert.ok(!/[\\/:*?"<>|]/.test(exportFileName(newDoc('a\\b|c', 'room'), 'dxf')))
})
