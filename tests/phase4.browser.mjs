// Run with a production preview running: npx tsx tests/phase4.browser.mjs
// Uses isolated browser contexts only. Set ROOMFORM_WEBKIT_EXECUTABLE to reuse a WebKit binary.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium, webkit } from 'playwright'
import { newDoc, newPoly, newRect, meas } from '../src/draft/model.ts'
import { newOpening } from '../src/draft/ops.ts'

const base = process.env.ROOMFORM_TEST_URL ?? 'http://127.0.0.1:4173/roomform/'
// ROOMFORM_SWAP=1 runs the drafting checks in Chromium and the 3D checks in WebKit.
const swap = !!process.env.ROOMFORM_SWAP
const shots = path.resolve(swap ? 'test-results/phase4-swapped' : 'Roomform-Visual-Review/Draft-Phase-4')
await fs.mkdir(shots, { recursive: true })
const webkitPath = process.env.ROOMFORM_WEBKIT_EXECUTABLE
const gpu = { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }
const errors = [], passed = []
const ok = name => { passed.push(name); console.log('ok', name) }

async function open(browser, width, height, { docs, studio, touch = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 })
  await context.addInitScript(([docs, studio]) => {
    if (sessionStorage.getItem('p4')) return
    sessionStorage.setItem('p4', '1')
    localStorage.setItem('roomform-splash', '{"loads":1}')
    localStorage.setItem('roomform-onboarding', 'true')
    if (docs) localStorage.setItem('roomform-drafts-v2', JSON.stringify(docs))
    if (studio) localStorage.setItem('roomform-studio', JSON.stringify(studio))
  }, [docs ?? null, studio ?? null])
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  return { context, page }
}
async function shot(page, name) {
  const png = path.join(shots, name + '.png'), webp = path.join(shots, name + '.webp')
  await page.screenshot({ path: png, animations: 'disabled' })
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', png, '-quality', '88', webp])
  await fs.rm(png)
}
const enterDraft = async p => { await p.getByRole('button', { name: 'Draft', exact: true }).first().click(); await p.locator('.rf-svg').waitFor() }
const stored = (p, key) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
const draft = async p => (await stored(p, 'roomform-drafts-v2'))[0]
const screen = (p, x, y) => p.locator('.rf-svg').evaluate((el, [x, y]) => { const b = el.getBoundingClientRect(), [u, v, z] = el.dataset.view.split(',').map(Number); return [b.left + u + x * z, b.top + v + y * z] }, [x, y])
const tapWall = async (p, room, i, t = .5) => { const a = room.pts[i], b = room.pts[(i + 1) % room.pts.length]; await p.mouse.click(...await screen(p, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) }
const tool = (p, name) => p.locator('.rf-palette').getByRole('button', { name, exact: true }).click()
const mode = (p, v) => p.getByLabel('Dimension visibility').selectOption(v)
const type = async (p, value) => { for (const c of value) await p.locator('.rf-kp-grid').getByRole('button', { name: c === '.' ? 'Decimal point' : c, exact: true }).click() }
const lengths = room => room.pts.map((a, i) => Math.hypot(room.pts[(i + 1) % room.pts.length].x - a.x, room.pts[(i + 1) % room.pts.length].y - a.y))

/** The element's centre must receive the tap, even while a notice is on screen. */
async function hittable(p, selector) {
  const covered = await p.locator(selector).evaluateAll(list => list.filter(e => { const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !e.contains(hit) }).map(e => e.textContent))
  assert.deepEqual(covered, [], selector + ' is covered')
}
/** Draw one shaky continuous stroke through the given points (canvas pixels). */
async function sketch(p, corners, during) {
  const box = await p.locator('.rf-svg').boundingBox()
  let seed = 3
  const noise = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 * 7 - 3.5 }
  await p.mouse.move(box.x + corners[0][0], box.y + corners[0][1]); await p.mouse.down()
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1], z = corners[i]
    for (let k = 1; k <= 28; k++) await p.mouse.move(box.x + a[0] + (z[0] - a[0]) * k / 28 + noise(), box.y + a[1] + (z[1] - a[1]) * k / 28 + noise())
    if (during && i === corners.length - 2) { await p.waitForTimeout(150); await p.mouse.move(box.x + z[0] + 1, box.y + z[1]); await during() }
  }
  await p.mouse.up(); await p.waitForTimeout(250)
}
/** Nothing in the chrome may be clipped, covered or make the page scroll. */
async function layout(p, label) {
  const r = await p.evaluate(() => {
    const seen = [...document.querySelectorAll('.rf-head button,.rf-head input,.rf-palette .rf-tool,.rf-display button,.rf-display select,.rf-zoom button')].filter(e => e.getClientRects().length)
    const clipped = seen.filter(e => { const b = e.getBoundingClientRect(); return b.left < -1 || b.right > innerWidth + 1 || b.top < -1 || b.bottom > innerHeight + 1 }).map(e => e.ariaLabel || e.textContent)
    const small = seen.filter(e => { const b = e.getBoundingClientRect(); return b.height < 38 || b.width < 40 }).map(e => e.ariaLabel || e.textContent)
    const spill = [...document.querySelectorAll('.rf-tool span')].filter(s => s.scrollWidth > s.parentElement.clientWidth + 1).map(s => s.textContent)
    return { clipped, small, spill, count: seen.length, scroll: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight] }
  })
  assert.ok(r.count >= 15, label + ': toolbar controls are present')
  assert.deepEqual(r.clipped, [], label + ': clipped'); assert.deepEqual(r.small, [], label + ': small targets')
  assert.deepEqual(r.spill, [], label + ': overflowing labels'); assert.ok(r.scroll[0] <= 0 && r.scroll[1] <= 0, label + ': page scroll ' + r.scroll)
}

const L = [[300, 170], [820, 166], [823, 360], [610, 366], [606, 570], [298, 566], [303, 178]]

const webkitBrowser = await webkit.launch(webkitPath ? { executablePath: webkitPath } : {})
const chromiumBrowser = await chromium.launch(gpu)
const [wk, cr] = swap ? [chromiumBrowser, webkitBrowser] : [webkitBrowser, chromiumBrowser]
try {
  /* ---------- 2D: sketch, measure, openings, dimensions ---------- */
  const a = await open(wk, 1194, 834)
  let p = a.page
  await enterDraft(p)
  await shot(p, '01-ipad-main-workspace'); await layout(p, '1194 landscape')
  await sketch(p, L, () => shot(p, '02-smart-draw-rough-sketch'))
  let room = (await draft(p)).entities.find(e => e.role === 'room')
  assert.ok(room, 'a room was created'); assert.equal(room.pts.length, 6); assert.equal(room.closed, true)
  assert.ok(room.pts.every((q, i) => { const n = room.pts[(i + 1) % 6]; return q.x === n.x || q.y === n.y }), 'walls are square')
  assert.ok(await p.locator('.toast').count(), 'the notice is showing')
  await hittable(p, '.rf-quick')
  await shot(p, '03-smart-draw-snapped-outline'); ok('smart draw makes a square L room from one shaky stroke')
  await p.getByRole('button', { name: 'Undo', exact: true }).click(); assert.equal((await draft(p)).entities.length, 0)
  await p.getByRole('button', { name: 'Redo', exact: true }).click(); assert.equal((await draft(p)).entities.length, 1); ok('smart draw undo and redo')

  await p.getByRole('button', { name: 'Quick Measure', exact: true }).click(); await p.locator('.rf-keypad').waitFor()
  for (const [i, v] of ['520', '190', '210'].entries()) {
    await type(p, v); if (i === 2) await shot(p, '04-quick-measure')
    await p.getByRole('button', { name: 'Apply & next' }).click(); await p.waitForTimeout(150)
  }
  room = (await draft(p)).entities.find(e => e.role === 'room')
  const len = lengths(room)
  assert.deepEqual(room.me.slice(0, 3).map(m => m.mm), [5200, 1900, 2100])
  for (const [i, v] of [520, 190, 210].entries()) assert.ok(Math.abs(len[i] - v) < .05, `wall ${i + 1} is ${len[i]}`)
  ok('quick measure keeps sequential readings exactly')
  assert.equal(await p.locator('input:focus').count(), 0, 'custom keypad never focuses a text input')
  await p.getByRole('button', { name: 'Finish', exact: true }).click()

  await tool(p, 'Door'); await tapWall(p, room, 4)
  await tool(p, 'Window'); await tapWall(p, room, 0)
  let d = await draft(p)
  assert.deepEqual(d.entities.filter(e => e.kind === 'door' || e.kind === 'window').map(e => e.name), ['Door 1', 'Window 1'])
  await mode(p, 'selected'); await shot(p, '08-door-window-placement'); ok('door and window placement with automatic labels')
  await p.getByRole('button', { name: 'Fit drawing' }).click()
  await p.mouse.click(...await screen(p, 9000, 9000))
  await mode(p, 'hidden'); assert.equal(await p.locator('[data-dim]').count(), 0); await shot(p, '07-clean-dimensions')
  await mode(p, 'minimal'); const essential = await p.locator('[data-dim]').count()
  await mode(p, 'all'); const all = await p.locator('[data-dim]').count()
  assert.ok(essential >= 4 && all > essential, `essential ${essential}, all ${all}`)
  const boxes = await p.locator('[data-dim]').evaluateAll(n => n.map(e => e.getBoundingClientRect().toJSON()))
  const overlaps = boxes.flatMap((x, i) => boxes.slice(i + 1).filter(y => x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1))
  assert.equal(overlaps.length, 0, 'measurement labels never overlap'); ok('four dimension modes, no overlapping labels')
  await mode(p, 'minimal')

  await tool(p, 'Select'); await shot(p, '05-main-toolbar')
  await tool(p, 'More tools')
  for (const name of ['Freehand', 'Dimension', 'Angle', 'Split', 'Trim', 'Extend', 'Offset', 'Join', 'Rotate', 'Constraint', 'Fillet', 'Chamfer', 'Pan', 'Eraser']) assert.equal(await p.locator('.rf-more').getByRole('button', { name, exact: true }).isVisible(), true, name)
  await layout(p, 'more menu'); await shot(p, '06-advanced-tools')
  await p.keyboard.press('Escape'); assert.equal(await p.locator('.rf-more').count(), 0)
  await tool(p, 'Shapes')
  for (const name of ['Rectangle', 'Circle', 'Polyline', 'Arc']) assert.equal(await p.locator('.rf-more').getByRole('button', { name, exact: true }).isVisible(), true, name)
  await p.locator('.rf-scrim').click({ position: { x: 700, y: 500 } }); ok('primary toolbar and grouped menus')
  await p.reload(); await enterDraft(p)
  assert.deepEqual((await draft(p)).entities.find(e => e.role === 'room').me.slice(0, 3).map(m => m.mm), [5200, 1900, 2100]); ok('save and reload keeps readings')
  d = await draft(p)
  const doorBefore = d.entities.find(e => e.kind === 'door')
  await tool(p, 'Select'); await tapWall(p, d.entities.find(e => e.role === 'room'), 4)
  const info = p.locator('.rf-opening-info')
  await info.getByRole('button', { name: 'Hinge side' }).click(); await info.getByRole('button', { name: /^Opens/ }).click()
  const doorAfter = (await draft(p)).entities.find(e => e.kind === 'door')
  assert.notEqual(doorAfter.hinge, doorBefore.hinge); assert.notEqual(doorAfter.swing, doorBefore.swing); ok('door hinge and opening direction are editable')
  await hittable(p, '.rf-opening-info button')
  const plain = newPoly([{ x: 0, y: 0 }, { x: 520, y: 0 }, { x: 520, y: 320 }, { x: 0, y: 320 }], true, 'room', 'Plain room')
  const narrow = await open(wk, 1194, 834, { docs: [{ ...newDoc('Door fit', 'room'), entities: [plain, { ...newOpening('door', plain.id, 0, 345, 520), offset: 300, width: 90 }] }] })
  await enterDraft(narrow.page)
  await narrow.page.getByRole('button', { name: 'Quick Measure', exact: true }).click(); await narrow.page.locator('.rf-keypad').waitFor()
  await type(narrow.page, '100'); await narrow.page.locator('.rf-keypad').getByRole('button', { name: 'Apply', exact: true }).click()
  await narrow.page.locator('.rf-keypad [role=alert]').waitFor()
  assert.equal(await narrow.page.getByRole('button', { name: /Clear the conflicting|Unlock/ }).count(), 0, 'a wall too short for its door is not a reading conflict')
  assert.equal((await draft(narrow.page)).entities[0].pts[1].x, 520)
  await narrow.context.close(); ok('the unlock action appears only for real conflicts')
  await tool(p, 'Text'); await p.mouse.click(...await screen(p, room.pts[0].x + 80, room.pts[0].y + 80))
  await p.getByRole('dialog').locator('textarea').fill('غرفة النوم\nBedroom 1')
  await p.keyboard.press('Control+Enter')
  if (await p.getByRole('dialog').count()) await p.getByRole('dialog').getByRole('button', { name: /^(Add|Save|Apply|OK|Done)/ }).first().click()
  assert.ok((await draft(p)).entities.some(e => e.kind === 'text' && e.text === 'غرفة النوم\nBedroom 1'))
  await shot(p, '18-arabic-english-label'); ok('Arabic and English multiline label is stored intact')
  await p.getByRole('button', { name: 'Export', exact: true }).first().click()
  const drawing = p.getByRole('dialog').filter({ has: p.getByLabel('Drawing preview') })
  await drawing.getByRole('radio', { name: 'SVG', exact: true }).click()
  await p.waitForTimeout(600); await shot(p, '19-arabic-export-preview')
  for (const format of ['SVG', 'PNG']) {
    await drawing.getByRole('radio', { name: format, exact: true }).click(); await p.waitForTimeout(300)
    const wait = p.waitForEvent('download')
    await drawing.locator('.ex-go').click()
    const file = path.join('test-results', 'arabic-export.' + format.toLowerCase())
    await (await wait).saveAs(file)
    const bytes = await fs.readFile(file)
    if (format === 'SVG') { assert.ok(bytes.toString('utf8').includes('غرفة النوم')); assert.ok(bytes.toString('utf8').includes('Bedroom 1')) } else assert.ok(bytes.length > 5000)
  }
  ok('Arabic label exports to SVG and PNG')
  await a.context.close()

  /* ---------- simulated Pencil, palm and fingers with Smart Draw ---------- */
  const pen = await open(wk, 1024, 768)
  const s2 = pen.page
  await enterDraft(s2)
  const svg = s2.locator('.rf-svg')
  const emit = async (type, pointerType, pointerId, x, y) => { const b = await svg.boundingBox(); await svg.dispatchEvent(type, { pointerType, pointerId, clientX: b.x + x, clientY: b.y + y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true }) }
  const corners = [[260, 180], [640, 178], [642, 460], [262, 462], [261, 188]]
  const stroke = async (pointerType, id, during) => {
    await emit('pointerdown', pointerType, id, ...corners[0])
    for (let i = 1; i < corners.length; i++) {
      for (let k = 1; k <= 10; k++) await emit('pointermove', pointerType, id, corners[i - 1][0] + (corners[i][0] - corners[i - 1][0]) * k / 10, corners[i - 1][1] + (corners[i][1] - corners[i - 1][1]) * k / 10)
      if (i === 2 && during && await during() === 'stop') return
    }
    await emit('pointerup', pointerType, id, ...corners.at(-1))
  }
  const count = async () => (await draft(s2))?.entities.length ?? 0
  const ink = () => s2.locator('.rf-ink').evaluateAll(n => n.map(e => e.getAttribute('points') || '').join(''))
  await stroke('pen', 1, async () => { await emit('pointerdown', 'touch', 2, 800, 600); await emit('pointermove', 'touch', 2, 780, 560); await emit('pointerup', 'touch', 2, 780, 560) })
  assert.equal(await count(), 1); assert.equal((await draft(s2)).entities[0].pts.length, 4); ok('pen stroke with a resting palm makes one room (simulated)')
  await s2.getByRole('button', { name: 'Undo', exact: true }).click(); assert.equal(await count(), 0)
  await s2.waitForTimeout(900)
  const view = await svg.getAttribute('data-view')
  await stroke('touch', 11, async () => {
    await emit('pointerdown', 'touch', 12, 500, 500)
    await emit('pointermove', 'touch', 12, 560, 560); await emit('pointermove', 'touch', 11, 600, 120)
    await emit('pointerup', 'touch', 11, 600, 120); await emit('pointerup', 'touch', 12, 560, 560)
    return 'stop'
  })
  assert.equal(await count(), 0, 'a second finger never leaves a wall behind'); assert.notEqual(await svg.getAttribute('data-view'), view); assert.equal(await ink(), ''); ok('second finger cancels the stroke and navigates (simulated)')
  await stroke('pen', 21, async () => { await emit('pointercancel', 'pen', 21, 640, 320); return 'stop' })
  assert.equal(await count(), 0); assert.equal(await ink(), ''); ok('pointer cancel discards the stroke (simulated)')
  await s2.getByRole('button', { name: 'Smart Draw options' }).click()
  await s2.locator('.rf-smart-panel label', { hasText: 'Pencil only' }).click()
  await s2.getByRole('button', { name: 'Smart Draw options' }).click()
  await s2.waitForTimeout(900)
  await stroke('touch', 31); assert.equal(await count(), 0, 'Pencil-only ignores finger ink')
  await stroke('pen', 32); assert.equal(await count(), 1); ok('Pencil-only mode draws with the pen only (simulated)')
  await pen.context.close()

  for (const [w, h] of [[1024, 768], [1180, 820], [1366, 1024], [768, 1024], [820, 1180], [834, 1194], [1024, 1366], [390, 844], [320, 568], [1920, 1080]]) {
    const c = await open(wk, w, h, { docs: [d], touch: w < 1600 })
    await enterDraft(c.page); await layout(c.page, `${w}x${h}`)
    await c.page.getByRole('button', { name: 'Quick Measure', exact: true }).click(); await c.page.locator('.rf-keypad').waitFor()
    await c.page.waitForTimeout(500)
    const pad = await c.page.locator('.rf-keypad').boundingBox()
    assert.ok(pad.x >= 0 && pad.y >= 0 && pad.x + pad.width <= w + 1 && pad.y + pad.height <= h + 1, `${w}x${h} keypad inside the screen`)
    // Quick Measure frames the whole room clear of both panels.
    const survey = await c.page.locator('.rf-survey').boundingBox()
    if (w >= 768) for (const [x, y] of d.entities.find(e => e.role === 'room').pts.map(q => [q.x, q.y])) {
      const [sx, sy] = await screen(c.page, x, y)
      assert.ok(!(sx > pad.x && sx < pad.x + pad.width && sy > pad.y && sy < pad.y + pad.height), `${w}x${h}: corner under the keypad`)
      assert.ok(!(sx > survey.x && sx < survey.x + survey.width && sy > survey.y && sy < survey.y + survey.height), `${w}x${h}: corner under Quick Measure`)
    }
    if (w === 834) await shot(c.page, '09-ipad-portrait')
    if (w === 1024 && h === 768) await shot(c.page, '10-ipad-landscape-keypad')
    await c.context.close()
  }
  ok('layout and keypad across iPad, phone and desktop sizes')

  /* ---------- 3D: irregular brick room, walkthrough, finished interior ---------- */
  const room3 = newPoly([{ x: 0, y: 0 }, { x: 560, y: 0 }, { x: 560, y: 250 }, { x: 420, y: 390 }, { x: 0, y: 390 }], true, 'room', 'Apartment room')
  room3.me = [meas(5600, 'cm'), null, null, null, null]; room3.h = 280
  const door = { ...newOpening('door', room3.id, 3, 210, 420), offset: 160, width: 100 }
  const win = { ...newOpening('window', room3.id, 0, 280, 560), offset: 220, width: 130 }
  const column = { ...newRect(515, 0, 45, 45, 'furniture', 'Column 1') }
  const items = [newRect(20, 30, 160, 200, 'furniture', 'Bed 1'), newRect(330, 20, 130, 60, 'furniture', 'Desk 1'), newRect(10, 320, 130, 60, 'furniture', 'Wardrobe 1')]
  const irregular = { ...newDoc('Unfinished apartment', 'room'), entities: [room3, door, win, column, ...items] }
  const b = await open(cr, 1366, 1024, { docs: [irregular], touch: false })
  p = b.page
  await enterDraft(p)
  await p.getByRole('button', { name: 'Generate 3D', exact: true }).click()
  const dialog = p.getByRole('dialog')
  const acknowledge = dialog.getByLabel('I reviewed these items'); if (await acknowledge.count()) await acknowledge.check()
  await dialog.getByRole('button', { name: 'Generate new room' }).click()
  await p.locator('.three-stage canvas').waitFor(); await p.waitForFunction(() => !!document.querySelector('.three-stage canvas')?.dataset.cam)
  const studio = async () => { const s = await stored(p, 'roomform-studio'); return s.rooms.find(r => r.id === s.activeRoomId) }
  await p.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('roomform-studio') || 'null'); return !!s?.rooms.find(r => r.id === s.activeRoomId)?.room.boundary })
  let made = await studio()
  assert.equal(made.room.boundary.vertices.length, 5); assert.equal(made.doors.length, 1); assert.equal(made.windows.length, 1)
  ok('irregular angled room converts to 3D without becoming a rectangle')
  const stage = p.getByLabel('Construction stage')
  const before = JSON.stringify([made.room, made.doors, made.windows, made.layouts[0].furniture])
  await p.waitForTimeout(3500); await shot(p, '11-generated-3d-room')
  await stage.selectOption('brick'); await p.waitForTimeout(1200)
  await shot(p, '13-exposed-brick-irregular-room')
  const cam = async () => JSON.parse(await p.locator('.three-stage canvas').getAttribute('data-cam'))
  await p.getByRole('button', { name: 'Inside Room', exact: true }).click(); await p.waitForTimeout(900)
  // Stand facing the closed door from inside the room. Positions are metres from the room centre.
  const W = made.room.width / 100, D = made.room.depth / 100
  const doorX = (420 - 160 - 50) / 100 - W / 2, wallZ = 390 / 100 - D / 2
  const face = () => p.evaluate(([x, z]) => window.dispatchEvent(new CustomEvent('roomform:look', { detail: { pos: [x, 1.6, z - 1.2], target: [x, 1.45, z + 1] } })), [doorX, wallZ])
  const walkFor = async ms => { await p.keyboard.down('w'); await p.waitForTimeout(ms); await p.keyboard.up('w'); await p.waitForTimeout(150) }
  await p.evaluate(([x, z]) => window.dispatchEvent(new CustomEvent('roomform:look', { detail: { pos: [x, 1.6, z], target: [-x, 1.2, -z] } })), [W / 2 - .7, D / 2 - .7])
  await p.waitForTimeout(500); await shot(p, '14-first-person-walkthrough')
  await face(); await p.waitForTimeout(300)
  await walkFor(2500)
  let at = await cam()
  assert.ok(at.p[2] > wallZ - .6 && at.p[2] < wallZ - .15, `closed door blocks: z ${at.p[2]} wall ${wallZ}`); ok('walking is blocked by the wall and closed door')
  await p.getByRole('button', { name: 'Open door', exact: true }).click(); await p.waitForTimeout(900)
  await face(); await p.waitForTimeout(400); await shot(p, '15-open-doorway')
  await walkFor(2000)
  at = await cam()
  assert.ok(at.p[2] > wallZ + .4, `walked through: z ${at.p[2]} wall ${wallZ}`); ok('walking through an open doorway')
  await p.getByRole('button', { name: '3D Overview', exact: true }).click(); await p.waitForTimeout(600)
  await stage.selectOption('cement'); await p.waitForTimeout(600)
  await stage.selectOption('finished'); await p.getByRole('radio', { name: /Cutaway/ }).first().click(); await p.waitForTimeout(1200); await shot(p, '16-finished-furnished-interior')
  made = await studio()
  assert.equal(JSON.stringify([made.room, made.doors, made.windows, made.layouts[0].furniture]), before, 'stages never change geometry or furniture')
  await stage.selectOption('brick'); await p.waitForTimeout(600)
  await p.getByRole('button', { name: 'Export', exact: true }).first().click()
  await p.getByRole('button', { name: '3D model…', exact: true }).click()
  const exporter = p.getByRole('dialog', { name: 'Export 3D model' })
  for (const format of ['glb', 'usdz', 'obj']) {
    await exporter.getByLabel('File format').selectOption(format)
    await exporter.getByRole('button', { name: 'Prepare model', exact: true }).click()
    await exporter.getByRole('link', { name: 'Download ' + format.toUpperCase() }).waitFor({ timeout: 60000 })
  }
  await p.keyboard.press('Escape'); ok('brick room exports as GLB, USDZ and OBJ')
  const studioCopy = await stored(p, 'roomform-studio')
  const t = await open(cr, 1180, 820, { studio: studioCopy })
  await t.page.getByRole('button', { name: 'Continue Designing' }).click()
  await t.page.getByRole('button', { name: '3D', exact: true }).first().click()
  await t.page.locator('.three-stage canvas').waitFor()
  await t.page.getByRole('button', { name: 'Inside Room', exact: true }).click(); await t.page.waitForTimeout(1000)
  const where = async () => JSON.parse(await t.page.locator('.three-stage canvas').getAttribute('data-cam')).p
  const stickBox = await t.page.locator('.walk-stick').boundingBox()
  assert.ok(stickBox.width >= 100, 'joystick is a comfortable touch size')
  const from = await where()
  const at2 = { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: stickBox.x + stickBox.width / 2, clientY: stickBox.y + 8 }
  await t.page.locator('.walk-stick').dispatchEvent('pointerdown', at2)
  await t.page.waitForTimeout(900)
  await t.page.locator('.walk-stick').dispatchEvent('pointerup', at2)
  await t.page.waitForTimeout(200)
  const to = await where()
  assert.ok(Math.hypot(to[0] - from[0], to[2] - from[2]) > .3, `joystick moved ${from} to ${to}`)
  await t.page.waitForTimeout(400)
  assert.deepEqual(await where(), to, 'releasing the joystick stops walking')
  await shot(t.page, '17-ipad-walk-joystick'); ok('iPad joystick walks and stops on release (simulated touch)')
  await t.context.close()
  await stage.selectOption('block'); await p.waitForFunction(() => localStorage.getItem('roomform-studio').includes('"surface":"block"')); await p.reload(); await p.waitForTimeout(800)
  assert.equal((await studio()).layouts[0].appearance.surface, 'block'); ok('construction stages are render-only and persist')
  await b.context.close()

  /* ---------- the existing bedroom stays as measured ---------- */
  const e = await open(cr, 1366, 1024, { touch: false })
  p = e.page
  const add = p.getByRole('button', { name: 'Add My Actual Bedroom' })
  if (!await add.count()) await p.getByRole('button', { name: 'My Spaces / Home' }).click()
  await add.click(); await p.waitForTimeout(800)
  if (await p.getByRole('button', { name: '3D', exact: true }).count()) await p.getByRole('button', { name: '3D', exact: true }).first().click()
  await p.locator('.three-stage canvas').waitFor(); await p.waitForTimeout(1500)
  await p.getByRole('radio', { name: /Cutaway/ }).first().click(); await p.waitForTimeout(1200)
  await shot(p, '12-existing-bedroom-regression')
  const bedroom = (await stored(p, 'roomform-studio')).rooms.find(r => r.name.startsWith('My Actual Bedroom'))
  assert.equal(bedroom.room.width, 520); assert.equal(bedroom.room.depth, 320)
  const [door1] = bedroom.doors, [window1] = bedroom.windows
  assert.deepEqual([door1.wall, door1.start, door1.width, 520 - door1.start - door1.width], ['top', 368, 90, 62])
  assert.deepEqual([window1.wall, window1.start, window1.width, window1.sill, window1.height, window1.glassDoor], ['left', 141, 117, 0, 205, true])
  const list = bedroom.layouts.find(l => l.id === bedroom.activeLayoutId).furniture
  const centre = match => { const found = list.filter(match); assert.ok(found.length, 'assembly present'); return found.reduce((n, f) => n + f.x, 0) / found.length }
  const order = [centre(f => f.part?.section === 'Desk 1 (left)'), centre(f => f.name === 'Bed 1 (left)' || f.part?.section === 'Bed 1 (left)'), centre(f => f.part?.section === 'Desk 2'), centre(f => f.name === 'Bed 2 (right)' || f.part?.section === 'Bed 2 (right)')]
  assert.deepEqual([...order].sort((x, y) => x - y), order, 'bottom wall stays Desk - Bed - Desk - Bed: ' + order)
  ok('My Actual Bedroom keeps its measurements, window and furniture order')
  await p.getByRole('button', { name: 'Inside Room', exact: true }).click(); await p.waitForTimeout(900)
  const eye = async () => JSON.parse(await p.locator('.three-stage canvas').getAttribute('data-cam')).p
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4
    await p.evaluate(a => window.dispatchEvent(new CustomEvent('roomform:look', { detail: { pos: [0, 1.6, 0], target: [Math.cos(a) * 2, 1.4, Math.sin(a) * 2] } })), angle)
    await p.waitForTimeout(150)
    await p.keyboard.down('w'); await p.waitForTimeout(2500); await p.keyboard.up('w'); await p.waitForTimeout(150)
    const [x, , z] = await eye()
    assert.ok(Math.abs(x) <= 2.6 && Math.abs(z) <= 1.6, `walked out of the closed bedroom at heading ${i * 45}: ${x}, ${z}`)
  }
  ok('walking never leaves the closed bedroom in eight directions')
  await e.context.close()
  assert.deepEqual(errors, [], 'no console or page errors')
  console.log(`\n${passed.length} browser checks passed. Screenshots: ${shots}`)
} finally {
  await webkitBrowser.close(); await chromiumBrowser.close()
}
