// Independent acceptance run for multi-room apartments. Needs a production preview running:
//   npx tsx tests/apartment.browser.mjs [probe|central|fixtures]
// Isolated browser contexts only. Default settings, simulated pen. ROOMFORM_WEBKIT_EXECUTABLE picks the WebKit binary.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium, webkit } from 'playwright'

const base = process.env.ROOMFORM_TEST_URL ?? 'http://127.0.0.1:4173/roomform/'
export const shots = path.resolve('Roomform-Visual-Review/Multi-Room-Fix')
export const out = path.resolve('test-results/multi-room')
await fs.mkdir(shots, { recursive: true }); await fs.mkdir(out, { recursive: true })
const wkPath = process.env.ROOMFORM_WEBKIT_EXECUTABLE ?? path.join(process.env.LOCALAPPDATA, 'ms-playwright/webkit-2336/Playwright.exe')
export const launch = name => name === 'webkit' ? webkit.launch({ executablePath: wkPath }) : chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
export const errors = [], results = []
/** A failed check is recorded and the run goes on, so one bug does not hide the next. */
export async function check(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name) }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '::', String(e.message).split('\n').slice(0, 6).join(' | ')) }
}
export async function open(browser, width, height, { docs, studio } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, acceptDownloads: true })
  await context.addInitScript(([docs, studio]) => {
    // Synthetic pen pointers cannot be captured; ignore only that error so app handlers run as with a real Pencil.
    const capture = Element.prototype.setPointerCapture
    Element.prototype.setPointerCapture = function (id) { try { capture.call(this, id) } catch (e) { if (e.name !== 'NotFoundError') throw e } }
    if (sessionStorage.getItem('qa')) return
    sessionStorage.setItem('qa', '1')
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
export async function shot(page, name) {
  const png = path.join(out, name + '.png')
  await page.screenshot({ path: png, animations: 'disabled' })
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', png, '-quality', '88', path.join(shots, name + '.webp')])
}
export const stored = (p, key) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
export const draft = async p => (await stored(p, 'roomform-drafts-v2'))?.[0]
export const enterDraft = async p => { await p.getByRole('button', { name: 'Draft', exact: true }).first().click(); await p.locator('.rf-svg').waitFor() }
export const view = async p => (await p.locator('.rf-svg').getAttribute('data-view')).split(',').map(Number)
/** client coordinates of a plan point (cm) */
export const screen = (p, x, y) => p.locator('.rf-svg').evaluate((el, [x, y]) => { const b = el.getBoundingClientRect(), [u, v, z] = el.dataset.view.split(',').map(Number); return [b.left + u + x * z, b.top + v + y * z] }, [x, y])
export const emit = (p, selector, type, id, x, y, pointerType = 'pen') => p.locator(selector).dispatchEvent(type, { pointerType, pointerId: id, isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true })
let pen = 100
/** One shaky pen stroke through client points. */
export async function stroke(p, points) {
  const id = ++pen; let seed = id
  const noise = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 * 5 - 2.5 }
  await emit(p, '.rf-svg', 'pointerdown', id, ...points[0])
  for (let i = 1; i < points.length; i++) for (let k = 1; k <= 14; k++) {
    const a = points[i - 1], z = points[i]
    await emit(p, '.rf-svg', 'pointermove', id, a[0] + (z[0] - a[0]) * k / 14 + noise(), a[1] + (z[1] - a[1]) * k / 14 + noise())
  }
  await emit(p, '.rf-svg', 'pointerup', id, ...points.at(-1))
  await p.waitForTimeout(400)
}
export async function penTap(p, x, y) { const id = ++pen; await emit(p, '.rf-svg', 'pointerdown', id, x, y); await emit(p, '.rf-svg', 'pointerup', id, x, y); await p.waitForTimeout(150) }
export const summary = d => d.entities.map(e => ({ name: e.name, kind: e.kind, role: e.role, closed: e.closed, pts: e.pts?.map(q => [Math.round(q.x), Math.round(q.y)]), me: e.me?.map(m => m && m.mm), side: e.side, offset: e.offset, width: e.width }))

/* ---------- central case: two connected rooms ---------- */
export const ONE = [[0, 0], [800, 0], [800, 500], [0, 500]]
export const TWO = [[450, -300], [1100, -300], [1100, 220], [800, 220], [800, 0], [450, 0]]
/** Sketch with the pen at 0.5 px per cm on the empty canvas. `open` draws room 2 as walls ending on room 1. */
export async function sketchRooms(p, open) {
  const [u, v, z] = await view(p), box = await p.locator('.rf-svg').boundingBox()
  const k = .48, x0 = box.x + box.width / 2 - 550 * k, y0 = box.y + box.height / 2 - 100 * k + 10
  const to = ([x, y]) => [x0 + x * k, y0 + y * k]
  await stroke(p, [...ONE, [2, 10]].map(to))
  await stroke(p, (open ? [[450, 3], ...TWO.slice(0, 4), [803, 220]] : [...TWO, [456, -298]].map((q, i) => i === 6 ? [450, -296] : q)).map(to))
}
export const keys = async (p, value) => { for (const c of value) await p.locator('.rf-kp-grid').getByRole('button', { name: c === '.' ? 'Decimal point' : c, exact: true }).click() }
/** Quick Measure one room wall by wall. Returns what each Apply reported. */
export async function measure(p, name, values) {
  if (!await p.locator('.rf-survey').count()) await p.getByRole('button', { name: 'Quick Measure', exact: true }).click()
  const pick = p.getByLabel('Measured room')
  if (await pick.count()) await pick.selectOption({ label: name })
  await p.locator('.rf-keypad').waitFor()
  const notes = []
  for (const [i, v] of values.entries()) {
    if (v === null) continue
    if (!await p.getByRole('button', { name: `Wall ${i + 1},` }).count()) break // every wall is known: the survey closed itself
    await p.getByRole('button', { name: `Wall ${i + 1},` }).click(); await p.locator('.rf-keypad').waitFor()
    await keys(p, String(v))
    await p.locator('.rf-keypad').getByRole('button', { name: /^Apply/ }).first().click(); await p.waitForTimeout(200)
    const alert = await p.locator('.rf-keypad [role=alert]').allTextContents()
    if (alert.length) notes.push(`${name} wall ${i + 1}=${v}: ${alert.join(' ')}`)
  }
  const finish = p.getByRole('button', { name: 'Finish', exact: true })
  if (await finish.count()) await finish.click()
  return notes
}
export const rooms = d => d.entities.filter(e => e.kind === 'poly' && e.closed)
/** Room corners relative to room 1's top-left, rounded to mm. */
export const relative = d => { const all = rooms(d), o = all[0].pts.reduce((m, q) => ({ x: Math.min(m.x, q.x), y: Math.min(m.y, q.y) }), { x: 1e9, y: 1e9 }); return all.map(r => r.pts.map(q => [+(q.x - o.x).toFixed(1), +(q.y - o.y).toFixed(1)])) }

/** Door on the shared wall (room 1's right side, centre 105 cm down). */
export async function addSharedDoor(p) {
  const room = rooms(await draft(p))[0], x = Math.max(...room.pts.map(q => q.x)), y = Math.min(...room.pts.map(q => q.y))
  await p.locator('.rf-palette').getByRole('button', { name: 'Door', exact: true }).click()
  await penTap(p, ...await screen(p, x, y + 105))
}

export const studio = async p => { const s = await stored(p, 'roomform-studio'); return s.rooms.find(r => r.id === s.activeRoomId) }
/** Sketch, measure, add the shared door and generate with every default left alone. */
export async function buildApartment(p, open, on = async () => {}) {
  await enterDraft(p)
  await sketchRooms(p, open)
  const notes = [...await measure(p, 'Room', [800, 500]), ...await measure(p, rooms(await draft(p))[1]?.name ?? 'Room 2', [650, 520, 300, 220, 350, 300])]
  await p.getByRole('button', { name: 'Fit drawing' }).click(); await p.waitForTimeout(400)
  await addSharedDoor(p)
  await on('draft', notes)
  await p.getByRole('button', { name: 'Generate 3D', exact: true }).click(); await p.getByRole('dialog').waitFor(); await p.waitForTimeout(500)
  await on('dialog')
  await p.getByRole('dialog').getByRole('button', { name: /^Generate/ }).click()
  await p.locator('.three-stage canvas').waitFor({ timeout: 60000 }); await p.waitForTimeout(3500)
  return notes
}

/* ---------- 3D helpers. World metres = plan cm / 100 minus half the 1100 x 800 apartment. ---------- */
export const inPoly = ([x, y], pts) => pts.reduce((inside, [ax, ay], i) => { const [bx, by] = pts[(i + 1) % pts.length]; return (ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay) ? !inside : inside }, false)
const shift = pts => pts.map(([x, y]) => [x, y + 300])
export const N1 = shift(ONE), N2 = shift(TWO)
const world = (x, y) => [x / 100 - 5.5, y / 100 - 4]
const cam = async p => JSON.parse(await p.locator('.three-stage canvas').getAttribute('data-cam'))
const feet = async p => { const c = await cam(p); return [(c.p[0] + 5.5) * 100, (c.p[2] + 4) * 100] }
/** Stand at plan point `from` looking at plan point `to`. */
async function look(p, from, to) {
  await p.evaluate(([a, b]) => window.dispatchEvent(new CustomEvent('roomform:look', { detail: { pos: [a[0], 1.6, a[1]], target: [b[0], 1.45, b[1]] } })), [world(...from), world(...to)])
  await p.waitForTimeout(500)
}
/** Waits until the walker has not moved for 1.5 s (software WebGL walks far slower than a device). */
async function settle(p, limit = 40) {
  let last = '', same = 0
  for (let i = 0; i < limit * 4 && same < 6; i++) { await p.waitForTimeout(250); const now = JSON.stringify((await cam(p)).p); same = now === last ? same + 1 : 0; last = now }
}
const walkKey = async (p, ms) => { await p.keyboard.down('w'); if (ms) await p.waitForTimeout(ms); else await settle(p); await p.keyboard.up('w'); await p.waitForTimeout(250) }
/** Push the thumb stick forward with a finger, until the walker stops unless `ms` is given. */
async function walkStick(p, ms) {
  const b = await p.locator('.walk-stick').boundingBox()
  assert.ok(b.width >= 100, 'joystick is finger sized')
  await emit(p, '.walk-stick', 'pointerdown', 7, b.x + b.width / 2, b.y + 6, 'touch'); if (ms) await p.waitForTimeout(ms); else await settle(p)
  await emit(p, '.walk-stick', 'pointerup', 7, b.x + b.width / 2, b.y + 6, 'touch'); await p.waitForTimeout(250)
}
// At 820 px and below the app uses its phone layout: shorter camera names, bottom toolbar and sheets.
const phone = p => p.viewportSize().width <= 820
const PHONE = { '3D Overview': 'Overview', 'Inside Room': 'Inside', 'Top View': 'Top' }
const bar = (p, name) => p.locator('.mobile-toolbar').getByRole('button', { name, exact: true }).click()
async function press(p, name) {
  if (phone(p) && (name === '2D' || name === '3D')) { const b = p.locator('.mobile-toolbar button', { hasText: name === '2D' ? '2D plan' : '3D view' }); if (await b.count()) await b.click(); return }
  await p.getByRole('button', { name: phone(p) ? PHONE[name] ?? name : name, exact: true }).filter({ visible: true }).first().click()
}
async function selectRoom(p, i) {
  if (phone(p)) await bar(p, 'Room')
  await p.locator('.space-list button').nth(i).click()
  if (phone(p)) await p.locator('.sheet-head').getByRole('button', { name: 'Close' }).filter({ visible: true }).click()
}
async function addItem(p, name, group) {
  if (phone(p)) await bar(p, 'Furniture')
  if (group) await p.getByRole('button', { name: group }).filter({ visible: true }).click()
  await p.locator('button', { hasText: name }).filter({ hasText: '×' }).filter({ visible: true }).first().click()
  await press(p, 'Add to Room'); await p.waitForTimeout(500)
}
async function exportMenu(p, desktop, phoneSteps) {
  if (!phone(p)) { await press(p, 'Export'); for (const name of desktop) await press(p, name); return }
  await p.getByRole('button', { name: 'Open menu' }).click()
  for (const name of phoneSteps) await p.getByRole('button', { name }).filter({ visible: true }).first().click()
}
const wallView = (p, name) => p.getByRole('radio', { name, exact: true }).click()
async function hideToast(p) { const x = p.locator('.toast button'); if (await x.count()) await x.first().click().catch(() => {}) }

export async function walkthrough(p, tag, snap) {
  await press(p, 'Inside Room'); await p.waitForTimeout(1200); await hideToast(p)
  await selectRoom(p, 0); await p.waitForTimeout(700)
  await check(tag + ' walker starts inside room 1', async () => assert.ok(inPoly(await feet(p), N1), String(await feet(p))))
  await look(p, [640, 405], [900, 405]); await snap('07-first-person-room-one')
  await check(tag + ' closed shared door blocks the keyboard walk', async () => { await walkKey(p); const [x] = await feet(p); assert.ok(x > 700 && x < 796, 'x=' + x) })
  await check(tag + ' shared wall beside the door blocks (no hole in the wall)', async () => { await look(p, [680, 490], [900, 490]); await walkKey(p); const [x] = await feet(p); assert.ok(x < 796, 'x=' + x) })
  await check(tag + ' shared top stretch blocks', async () => { await look(p, [600, 390], [600, 0]); await walkKey(p); const [, y] = await feet(p); assert.ok(y > 304 && y < 390, 'y=' + y) })
  await press(p, 'Open door'); await p.waitForTimeout(1200)
  await look(p, [640, 405], [900, 405]); await walkKey(p, 900); await snap('08-walking-through-door')
  await check(tag + ' keyboard walk room 1 -> door -> room 2', async () => { await walkKey(p); const at = await feet(p); assert.ok(at[0] > 840 && inPoly(at, N2), String(at)) })
  await look(p, [960, 470], [500, 40]); await snap('09-first-person-room-two')
  await check(tag + ' joystick walk room 2 -> door -> room 1 and back', async () => {
    await look(p, [950, 405], [600, 405]); await walkStick(p)
    let at = await feet(p); assert.ok(at[0] < 760 && inPoly(at, N1), 'to room 1: ' + at)
    await look(p, [640, 405], [900, 405]); await walkStick(p)
    at = await feet(p); assert.ok(at[0] > 840 && inPoly(at, N2), 'to room 2: ' + at)
    await p.waitForTimeout(400); assert.deepEqual(await feet(p), at, 'releasing the stick stops')
  })
}

/* ---------- model files ---------- */
function glbPoints(buffer, THREE) {
  const jsonLength = buffer.readUInt32LE(12), json = JSON.parse(buffer.subarray(20, 20 + jsonLength)), bin = buffer.subarray(28 + jsonLength), points = []
  const visit = (index, parent) => {
    const node = json.nodes[index], local = new THREE.Matrix4()
    if (node.matrix) local.fromArray(node.matrix)
    else local.compose(new THREE.Vector3(...node.translation ?? [0, 0, 0]), new THREE.Quaternion(...node.rotation ?? [0, 0, 0, 1]), new THREE.Vector3(...node.scale ?? [1, 1, 1]))
    const m = parent.clone().multiply(local)
    for (const prim of node.mesh === undefined ? [] : json.meshes[node.mesh].primitives) {
      const a = json.accessors[prim.attributes.POSITION], view = json.bufferViews[a.bufferView], stride = view.byteStride ?? 12, start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
      for (let i = 0; i < a.count; i++) points.push(new THREE.Vector3(...[0, 4, 8].map(o => bin.readFloatLE(start + i * stride + o))).applyMatrix4(m))
    }
    for (const child of node.children ?? []) visit(child, m)
  }
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, new THREE.Matrix4())
  return points
}
function unzip(file) {
  const dir = file + '.d'
  execFileSync('python', ['-I', '-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', file, dir])
  return dir
}
const objPoints = async (file, THREE) => {
  const dir = unzip(file), name = (await fs.readdir(dir)).find(n => n.endsWith('.obj'))
  return (await fs.readFile(path.join(dir, name), 'utf8')).split('\n').filter(l => l.startsWith('v ')).map(l => new THREE.Vector3(...l.split(/\s+/).slice(1, 4).map(Number)))
}
async function usdzPoints(file, THREE) {
  const dir = unzip(file), names = await fs.readdir(dir), main = await fs.readFile(path.join(dir, names.find(n => /\.usda?$/.test(n))), 'utf8'), points = []
  // three's exporter: each Xform references one geometry file and carries one transform.
  for (const block of main.split('def Xform').slice(1)) {
    const ref = /@\.\/(geometries\/[^@]+)@/.exec(block), mat = /matrix4d xformOp:transform = \(([^\n]*)\)/.exec(block)
    if (!ref || !mat) continue
    const m = new THREE.Matrix4().fromArray(mat[1].match(/-?[\d.]+(?:e-?\d+)?/g).map(Number))
    const geo = await fs.readFile(path.join(dir, ref[1]), 'utf8'), list = /point3f\[\] points = \[([^\]]*)\]/.exec(geo)
    for (const t of list?.[1].matchAll(/\(([^)]*)\)/g) ?? []) points.push(new THREE.Vector3(...t[1].split(',').map(Number)).applyMatrix4(m))
  }
  return points
}
export async function exportModels(p, tag) {
  const THREE = await import('three')
  await exportMenu(p, ['3D model…'], ['Image…', '3D model'])
  const dialog = p.getByRole('dialog', { name: 'Export 3D model' })
  for (const format of ['glb', 'obj', 'usdz']) await check(`${tag} ${format.toUpperCase()} export covers both rooms`, async () => {
    await dialog.getByLabel('File format').selectOption(format)
    await dialog.getByRole('button', { name: 'Prepare model', exact: true }).click()
    const link = dialog.getByRole('link', { name: 'Download ' + format.toUpperCase() })
    await link.waitFor({ timeout: 60000 })
    const wait = p.waitForEvent('download'); await link.click()
    const file = path.join(out, `${tag}.${format === 'obj' ? 'obj.zip' : format}`); await (await wait).saveAs(file)
    const points = format === 'glb' ? glbPoints(await fs.readFile(file), THREE) : format === 'obj' ? await objPoints(file, THREE) : await usdzPoints(file, THREE)
    const box = new THREE.Box3().setFromPoints(points), size = box.getSize(new THREE.Vector3())
    console.log('   ', format, points.length, 'points, size', size.toArray().map(v => v.toFixed(2)).join(' x '))
    assert.ok(size.x > 10.9 && size.x < 11.45 && size.z > 7.9 && size.z < 8.45, 'footprint ' + size.toArray())
    const c = box.getCenter(new THREE.Vector3()), at = v => [(v.x - c.x) * 100 + 550, (v.z - c.z) * 100 + 400]
    // the far corners only one room reaches
    for (const [name, x, y] of [['room 1 bottom-left', 0, 800], ['room 2 top-right', 1100, 0], ['room 2 bottom-right', 1100, 520]])
      assert.ok(points.some(v => { const [u, w] = at(v); return Math.hypot(u - x, w - y) < 25 }), name + ' is missing')
  })
  await p.keyboard.press('Escape')
}

/* ---------- the whole central case ---------- */
export async function central(browser, tag, width, height, { open: openStroke = false, shoot = false, full = true } = {}) {
  const { page: p, context } = await open_(browser, width, height)
  const snap = async name => { await shot(p, shoot ? name : `${tag}-${name}`) }
  let notes
  await check(tag + ' sketch, measure, door, Generate 3D with defaults', async () => {
    notes = await buildApartment(p, openStroke, async (stage, n) => {
      if (stage === 'draft') {
        await snap('01-two-room-draft')
        const d = await draft(p)
        console.log('    measure notes', JSON.stringify(n), '\n    draft', JSON.stringify(relative(d)), JSON.stringify(summary(d).filter(e => e.kind === 'door')))
      } else {
        await p.getByRole('radio', { name: 'Selected room' }).click(); await p.getByLabel('Room boundary').selectOption({ index: 2 }); await snap('02-multi-room-selection')
        await p.getByRole('radio', { name: 'Entire floor plan' }).click()
        console.log('    dialog:', (await p.getByRole('dialog').innerText()).replace(/\s+/g, ' ').slice(0, 700))
        await p.getByRole('dialog').getByRole('button', { name: /^Generate/ }).scrollIntoViewIfNeeded()
        await snap('03-generate-entire-apartment')
      }
    })
  })
  const made = await studio(p)
  await check(tag + ' two rooms of the measured size are stored', async () => {
    assert.equal(made.room.spaces?.length, 2)
    const near = (got, want) => want.every(([x, y]) => got.some(q => Math.hypot(q.x - x, q.y - y) < .2))
    assert.equal(made.room.spaces[0].pts.length, 4); assert.equal(made.room.spaces[1].pts.length, 6)
    assert.ok(near(made.room.spaces[0].pts, N1) && near(made.room.spaces[1].pts, N2), JSON.stringify(made.room.spaces.map(s => s.pts)))
  })
  await check(tag + ' exactly one door, on the shared wall', async () => {
    assert.equal(made.doors.length, 1); assert.equal(made.windows.length, 0)
    const d = made.doors[0], s = made.room.spaces.find(s => s.wallIds.includes(d.edge)), i = s.wallIds.indexOf(d.edge), a = s.pts[i], b = s.pts[(i + 1) % s.pts.length], L = Math.hypot(b.x - a.x, b.y - a.y)
    for (const t of [d.start, d.start + d.width]) { const x = a.x + (b.x - a.x) * t / L, y = a.y + (b.y - a.y) * t / L; assert.ok(Math.abs(x - 800) < .2 && y > 299 && y < 521, `${x},${y}`) }
  })
  await hideToast(p); await snap('04-connected-room-3d')
  const stage = p.getByLabel('Construction stage')
  await stage.selectOption('brick'); await p.waitForTimeout(1500); await snap('05-red-brick-apartment')
  await stage.selectOption('finished'); await wallView(p, 'Cutaway'); await p.waitForTimeout(1500); await snap('06-apartment-cutaway')
  await press(p, 'Top View'); await p.waitForTimeout(1500); await shot(p, `${tag}-top`)
  await press(p, '3D Overview'); await wallView(p, 'Solid walls')
  await walkthrough(p, tag, snap)
  if (full) await furnishAndAfter(p, tag, snap)
  await context.close()
}
const open_ = open
export const planPoint = (p, x, y) => p.locator('svg.plan-svg').evaluate((svg, [x, y]) => { const q = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()); return [q.x, q.y] }, [x, y])
export async function furnishAndAfter(p, tag, snap) {
  await press(p, '3D Overview'); await selectRoom(p, 1); await press(p, '2D'); await p.waitForTimeout(800)
  const items = async () => { await p.waitForTimeout(900); const s = await studio(p); return s.layouts.find(l => l.id === s.activeLayoutId).furniture }
  await check(tag + ' tap-to-add puts the bed in room 2', async () => {
    await addItem(p, 'Double Bed')
    const list = await items(); assert.equal(list.length, 1); assert.ok(inPoly([list[0].x, list[0].y], N2), `${list[0].x},${list[0].y}`)
  })
  await check(tag + ' furniture dragged onto the shared wall never straddles it', async () => {
    await hideToast(p)
    const [bed] = await items(), from = await planPoint(p, bed.x, bed.y), to = await planPoint(p, 790, 450)
    const id = 900, move = (type, sel, x, y) => emit(p, sel, type, id, x, y)
    const hit = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); e.setAttribute('data-qa', '1'); return e.tagName }, from)
    await move('pointerdown', '[data-qa="1"]', ...from)
    for (let k = 1; k <= 12; k++) await move('pointermove', 'svg.plan-svg', from[0] + (to[0] - from[0]) * k / 12, from[1] + (to[1] - from[1]) * k / 12)
    await move('pointerup', 'svg.plan-svg', ...to); await p.waitForTimeout(500)
    const [now] = await items(), hw = now.rotation % 180 ? now.depth / 2 : now.width / 2, hd = now.rotation % 180 ? now.width / 2 : now.depth / 2
    console.log('    bed', bed.x, bed.y, '->', now.x, now.y, hit)
    assert.ok(Math.hypot(now.x - bed.x, now.y - bed.y) > 5, 'the drag moved it')
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(q => [now.x + q[0] * (hw - 1), now.y + q[1] * (hd - 1)])
    assert.ok([N1, N2].some(room => corners.every(c => inPoly(c, room))), 'straddles the shared wall: ' + [now.x, now.y, now.width, now.depth, now.rotation])
  })
  await check(tag + ' undo and redo of the placement', async () => {
    const before = JSON.stringify(await items())
    await p.getByRole('button', { name: /^Undo/ }).filter({ visible: true }).first().click(); await p.waitForTimeout(300); assert.notEqual(JSON.stringify(await items()), before)
    await p.getByRole('button', { name: /^Redo/ }).filter({ visible: true }).first().click(); await p.waitForTimeout(300); assert.equal(JSON.stringify(await items()), before)
  })
  await selectRoom(p, 0); await check(tag + ' add a sofa to room 1', async () => {
    await addItem(p, 'Sofa', /SOFAS & SEATING/i)
    const list = await items(); assert.equal(list.length, 2); assert.ok(inPoly([list[1].x, list[1].y], N1), `${list[1].x},${list[1].y}`)
  })
  await hideToast(p); await shot(p, `${tag}-plan-furnished`)
  await press(p, '3D'); await p.locator('.three-stage canvas').waitFor(); await press(p, '3D Overview'); await wallView(p, 'Cutaway'); await p.waitForTimeout(2500); await hideToast(p); await snap('10-complete-furnished-apartment')
  const before = await stored(p, 'roomform-studio'), draftBefore = await draft(p)
  await check(tag + ' reload keeps rooms, door, furniture and Draft', async () => {
    await p.reload(); await p.waitForTimeout(1500)
    const go = p.getByRole('button', { name: 'Continue Designing' }); if (await go.count()) await go.click()
    const after = await stored(p, 'roomform-studio'), pick = s => JSON.stringify(s.rooms.map(r => [r.room, r.doors, r.layouts.map(l => l.furniture)]))
    assert.deepEqual(JSON.parse(pick(after)), JSON.parse(pick(before))); assert.deepEqual(await draft(p), draftBefore)
    await press(p, '3D'); await p.locator('.three-stage canvas').waitFor(); await p.waitForTimeout(2000)
    assert.equal((await studio(p)).room.spaces.length, 2)
  })
  await exportModels(p, tag)
  await check(tag + ' project JSON export/import adds a copy with both rooms', async () => {
    const wait = p.waitForEvent('download'); await exportMenu(p, ['Entire project as JSON'], ['Project JSON'])
    const file = path.join(out, tag + '.project.json'); await (await wait).saveAs(file)
    const n = (await stored(p, 'roomform-studio')).rooms.length
    await p.locator('input[type=file][accept*=json]').setInputFiles(file)
    await p.waitForFunction(n => JSON.parse(localStorage.getItem('roomform-studio')).rooms.length > n, n, { timeout: 8000 }).catch(async () => { throw new Error('no copy added (' + n + ' rooms). Notice: ' + await p.locator('.toast').allTextContents()) })
    const s = await stored(p, 'roomform-studio'); assert.equal(s.rooms.length, n + 1)
    const copy = s.rooms.find(r => r.id === s.activeRoomId) ?? s.rooms.at(-1)
    assert.equal(copy.room.spaces.length, 2); assert.equal(copy.doors.length, 1); assert.equal(copy.layouts[0].furniture.length, 2)
  })
  await check(tag + ' immersive mode in and out', async () => {
    await press(p, '3D'); await p.locator('.three-stage canvas').waitFor(); await press(p, 'Inside Room'); await p.waitForTimeout(1200); await hideToast(p)
    const size = async () => p.locator('.three-stage').boundingBox(), small = await size()
    await p.locator('.immersive-button').click(); await p.waitForTimeout(1200)
    const big = await size(), vp = p.viewportSize()
    assert.ok(big.width >= vp.width - 1 && big.height >= vp.height - 1, 'fills the screen ' + JSON.stringify([big, vp]))
    // Chromium is the engine whose capture is trustworthy here, so its picture is the one kept.
    const file = path.join(out, `${tag}-immersive.png`), png = await p.screenshot({ path: file })
    if (tag.startsWith('cr-landscape')) execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-quality', '88', path.join(shots, '11-ipad-fullscreen-walkthrough.webp')])
    assert.ok(png.length > 60000, 'the fullscreen view is blank in the capture (' + png.length + ' bytes)')
    const covered = await p.locator('.three-stage button, .three-stage select, .walk-stick').evaluateAll(l => l.filter(e => e.getClientRects().length).filter(e => { const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return b.right > innerWidth + 1 || b.bottom > innerHeight + 1 || b.x < -1 || b.y < -1 || !e.contains(hit) }).map(e => e.textContent || e.className))
    assert.deepEqual(covered, [], 'covered or clipped controls')
    await walkStick(p, 500)
    await p.getByRole('button', { name: 'Exit full screen' }).click(); await p.waitForTimeout(900)
    const back = await size(); assert.ok(Math.abs(back.width - small.width) < 2 && Math.abs(back.height - small.height) < 2, JSON.stringify([small, back]))
  })
}

/* ---------- hand-computed fixtures through Generate with default settings ---------- */
function sharedLength(a, b) {
  let total = 0
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    const p = a[i], q = a[(i + 1) % a.length], r = b[j], t = b[(j + 1) % b.length], L = Math.hypot(q[0] - p[0], q[1] - p[1])
    const off = v => ((q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0])) / L, on = v => ((q[0] - p[0]) * (v[0] - p[0]) + (q[1] - p[1]) * (v[1] - p[1])) / L
    if (Math.abs(off(r)) > .2 || Math.abs(off(t)) > .2) continue
    total += Math.max(0, Math.min(L, Math.max(on(r), on(t))) - Math.max(0, Math.min(on(r), on(t))))
  }
  return total
}
export async function fixtureRun(browser, key, fixture) {
  const { expect } = fixture
  const { page: p, context } = await open(browser, 1180, 820, { docs: [fixture.make()] })
  await enterDraft(p); await p.getByRole('button', { name: 'Fit drawing' }).click(); await p.waitForTimeout(300)
  const button = p.getByRole('button', { name: 'Generate 3D', exact: true })
  let text = '', can = false
  if (await button.isEnabled()) {
    await button.click(); const dialog = p.getByRole('dialog'); await dialog.waitFor(); await p.waitForTimeout(300)
    text = (await dialog.innerText()).replace(/\s+/g, ' ')
    can = await dialog.getByRole('button', { name: /^Generate/ }).isEnabled()
    await shot(p, `fx-${key}-dialog`)
  }
  console.log('   ', key, can ? 'can generate' : 'blocked', '::', text.slice(0, 420))
  if (expect.invalid) {
    await check(`fixture ${key}: ${expect.invalid} is refused, not silently converted`, async () => { assert.ok(!can, 'the Generate button is enabled'); assert.match(text, expect.invalid === 'overlap' ? /overlap/i : /cross|intersect/i) })
    return context.close()
  }
  await check(`fixture ${key}: generates with defaults`, async () => {
    assert.ok(can, 'blocked: ' + text.slice(0, 300))
    await p.getByRole('dialog').getByRole('button', { name: /^Generate/ }).click()
    await p.locator('.three-stage canvas').waitFor({ timeout: 60000 }); await p.waitForTimeout(2000)
  })
  if (can) await check(`fixture ${key}: rooms, shared walls and openings match the hand-computed truth`, async () => {
    await hideToast(p); await wallView(p, 'Cutaway'); await p.waitForTimeout(1200); await shot(p, `fx-${key}-3d`)
    const made = await studio(p)
    const all = expect.rooms.flatMap(r => r.pts), ox = Math.min(...all.map(q => q[0])), oy = Math.min(...all.map(q => q[1]))
    const move = ([x, y]) => [x - ox, y - oy]
    const spaces = made.room.spaces ? made.room.spaces.map(s => ({ ...s, list: s.pts.map(q => [q.x, q.y]) }))
      : [{ wallIds: made.room.boundary?.wallIds, list: made.room.boundary ? made.room.boundary.vertices.map(q => [q.x, q.y]) : [[0, 0], [made.room.width, 0], [made.room.width, made.room.depth], [0, made.room.depth]] }]
    assert.equal(spaces.length, expect.rooms.length, 'room count')
    const found = {}
    for (const r of expect.rooms) {
      const s = spaces.find(s => r.pts.every(q => s.list.some(v => Math.hypot(v[0] - move(q)[0], v[1] - move(q)[1]) < .2)))
      assert.ok(s, `room ${r.name} not stored: ${JSON.stringify(spaces.map(s => s.list))}`)
      const area = Math.abs(s.list.reduce((n, [x, y], i) => { const [u, v] = s.list[(i + 1) % s.list.length]; return n + x * v - u * y }, 0)) / 2
      assert.ok(Math.abs(area - r.area) < 50, `${r.name} area ${area} != ${r.area}`); found[r.name] = s
    }
    for (const [a, b, length] of expect.shared) assert.ok(Math.abs(sharedLength(found[a].list, found[b].list) - length) < .5, `shared ${a}/${b}`)
    assert.equal(made.doors.length, expect.doors.length, 'door count'); assert.equal(made.windows.length, expect.windows.length, 'window count')
    for (const [want, list] of [[expect.doors, made.doors], [expect.windows, made.windows]]) for (const w of want) {
      const o = list.find(o => o.name === w.name); assert.ok(o, w.name + ' missing')
      const s = spaces.find(s => s.wallIds?.includes(o.edge))
      let ends
      if (s) {
        const i = s.wallIds.indexOf(o.edge), a = s.list[i], b = s.list[(i + 1) % s.list.length], L = Math.hypot(b[0] - a[0], b[1] - a[1])
        ends = [o.start, o.start + o.width].map(t => [a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L])
      } else {
        const W = made.room.width, D = made.room.depth
        ends = [o.start, o.start + o.width].map(t => ({ top: [t, 0], bottom: [t, D], left: [0, t], right: [W, t] })[o.wall])
      }
      for (const e of w.at.map(move)) assert.ok(ends.some(v => Math.hypot(v[0] - e[0], v[1] - e[1]) < .6), `${w.name} at ${JSON.stringify(ends)} expected ${JSON.stringify(w.at.map(move))}`)
    }
    const furniture = made.layouts[0].furniture
    assert.equal(furniture.length, key === 'apartment' ? 1 : 0, 'furniture: ' + furniture.map(f => f.name))
  })
  await context.close()
}

// Each browser is launched only when needed, so a single case fits on a low-memory machine:
//   central <webkit|chromium> <landscape|portrait> <loop|openstroke> [walk]   |   fixtures [name ...]   |   bedroom
export async function bedroom(browser) {
  const { page: p, context } = await open(browser, 1180, 820)
  await check('My Actual Bedroom keeps its measurements, door and window', async () => {
    const add = p.getByRole('button', { name: 'Add My Actual Bedroom' })
    if (!await add.count()) await p.getByRole('button', { name: 'My Spaces / Home' }).click()
    await add.click(); await p.waitForTimeout(800)
    if (await p.getByRole('button', { name: '3D', exact: true }).count()) await press(p, '3D')
    await p.locator('.three-stage canvas').waitFor(); await p.waitForTimeout(2000)
    await wallView(p, 'Cutaway'); await p.waitForTimeout(2000); await hideToast(p); await shot(p, '12-existing-bedroom-regression')
    const made = (await stored(p, 'roomform-studio')).rooms.find(r => r.name.startsWith('My Actual Bedroom'))
    assert.deepEqual([made.room.width, made.room.depth, made.room.spaces], [520, 320, undefined])
    const [door] = made.doors, [win] = made.windows
    assert.deepEqual([door.wall, door.start, door.width], ['top', 368, 90]); assert.deepEqual([win.wall, win.start, win.width], ['left', 141, 117])
  })
  await context.close()
}

if (import.meta.url.endsWith(path.basename(process.argv[1] ?? '-'))) {
  const [which = 'all', ...args] = process.argv.slice(2)
  const run = async (engine, fn) => { const browser = await launch(engine); try { await fn(browser) } finally { await browser.close() } }
  const one = (engine, shape, how, walkOnly) => run(engine, b => central(b, `${engine === 'webkit' ? 'wk' : 'cr'}-${shape}-${how}`, ...(shape === 'landscape' ? [1180, 820] : [820, 1180]),
    { open: how === 'openstroke', full: !walkOnly, shoot: engine === 'webkit' && shape === 'landscape' && how === 'loop' }))
  try {
    if (which === 'bedroom') await run('webkit', bedroom)
    if (which === 'central') await one(args[0], args[1], args[2], args[3] === 'walk')
    const { fixtures } = await import('./fixtures/apartments.mjs')
    if (which === 'fixtures' || which === 'all') await run('webkit', async b => { for (const key of args.length ? args : Object.keys(fixtures)) await fixtureRun(b, key, fixtures[key]) })
    if (which === 'all') {
      await one('webkit', 'landscape', 'loop'); await one('webkit', 'landscape', 'openstroke', true)
      await one('webkit', 'portrait', 'loop', true); await one('webkit', 'portrait', 'openstroke')
      await one('chromium', 'landscape', 'loop'); await one('chromium', 'portrait', 'openstroke')
      await run('webkit', bedroom)
    }
  } finally {
    console.log('\nconsole/page errors:', errors.length ? [...new Set(errors)] : 'none')
    console.log(results.filter(r => r[0] === 'PASS').length, 'passed,', results.filter(r => r[0] === 'FAIL').length, 'failed')
    for (const r of results) if (r[0] === 'FAIL') console.log('FAIL', r[1])
    process.exitCode = results.some(r => r[0] === 'FAIL') || errors.length ? 1 : 0
  }
}
