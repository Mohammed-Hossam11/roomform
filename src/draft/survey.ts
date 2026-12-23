/**
 * Quick Measure solver. A room outline is walked wall by wall; each physical reading fixes one length.
 * Unmeasured walls are re-estimated so the outline still closes, and confirmed readings never change.
 *
 * Unknowns are the unmeasured lengths, plus the headings of walls that are not horizontal or vertical
 * (and whose angle was not entered). Each step is the smallest weighted change that closes the loop.
 * Pure, no DOM.
 */
import { meas, shoelace, tidy, type Doc, type Point, type Poly, type Unit, type Meas } from './model'
import { validateOpening, type Result } from './ops'
import { boundaryIssue } from '../roomBoundary'

const RAD = Math.PI / 180
type Wall = { len: number; heading: number; fixed: number | null; turnable: boolean }

const isAxis = (heading: number) => Math.abs(Math.sin(2 * heading)) < .002

function walls(p: Poly, me: (Meas | null)[], angles: Record<number, number>): Wall[] {
  return p.pts.map((a, i) => {
    const b = p.pts[(i + 1) % p.pts.length]
    const entered = angles[i]
    const heading = entered !== undefined ? entered * RAD : Math.atan2(b.y - a.y, b.x - a.x)
    return { len: Math.hypot(b.x - a.x, b.y - a.y), heading, fixed: me[i] ? me[i]!.mm / 10 : null, turnable: entered === undefined && !isAxis(heading) }
  })
}
/** Entered angles are keyed by wall number, so an edit that renumbers or turns walls makes them stale. */
function current(p: Poly): Record<number, number> {
  return Object.fromEntries(Object.entries(p.angles ?? {}).filter(([i, degrees]) => {
    const a = p.pts[+i], b = p.pts[(+i + 1) % p.pts.length]
    if (!a) return false
    const off = Math.atan2(b.y - a.y, b.x - a.x) - degrees * RAD
    return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < .5 * RAD
  }))
}
export const hasAngledWalls = (p: Poly) => walls(p, p.me, {}).some(w => !isAxis(w.heading))

/** Solve a*x = b for a symmetric 2x2 matrix, tolerating rank 1 (all free walls parallel). */
function solve2(a: number, b: number, c: number, u: number, v: number): [number, number] {
  const det = a * c - b * b, scale = a + c
  if (Math.abs(det) > 1e-9 * scale * scale) return [(c * u - b * v) / det, (a * v - b * u) / det]
  if (scale < 1e-12) return [0, 0]
  return [(a * u + b * v) / (scale * scale), (b * u + c * v) / (scale * scale)]
}

/** Lengths and headings that close the loop, or null when the readings cannot form this outline. */
function close(list: Wall[]): { len: number[]; heading: number[] } | null {
  const len = list.map(w => w.fixed ?? w.len), heading = list.map(w => w.heading)
  for (let step = 0; step < 60; step++) {
    let fx = 0, fy = 0
    len.forEach((l, i) => { fx += l * Math.cos(heading[i]); fy += l * Math.sin(heading[i]) })
    if (Math.hypot(fx, fy) < .001) break
    // Jacobian columns with inverse weights: long walls absorb more, angles move reluctantly.
    const cols: { i: number; angle: boolean; x: number; y: number; q: number }[] = []
    list.forEach((w, i) => {
      if (w.fixed === null) cols.push({ i, angle: false, x: Math.cos(heading[i]), y: Math.sin(heading[i]), q: Math.max(1, w.len) })
      if (w.turnable) cols.push({ i, angle: true, x: -len[i] * Math.sin(heading[i]), y: len[i] * Math.cos(heading[i]), q: .02 / Math.max(1, len[i]) })
    })
    let a = 0, b = 0, c = 0
    for (const k of cols) { a += k.q * k.x * k.x; b += k.q * k.x * k.y; c += k.q * k.y * k.y }
    const [u, v] = solve2(a, b, c, -fx, -fy)
    for (const k of cols) {
      const delta = k.q * (k.x * u + k.y * v)
      if (k.angle) heading[k.i] += Math.max(-.3, Math.min(.3, delta)); else len[k.i] += delta
    }
  }
  let fx = 0, fy = 0
  len.forEach((l, i) => { fx += l * Math.cos(heading[i]); fy += l * Math.sin(heading[i]) })
  if (Math.hypot(fx, fy) > .05 || len.some(l => !(l >= 1))) return null
  return { len, heading }
}
function points(p: Poly, s: { len: number[]; heading: number[] }): Point[] | null {
  let at = p.pts[0]
  const pts = s.len.map((l, i) => {
    const here = at
    at = { x: at.x + l * Math.cos(s.heading[i]), y: at.y + l * Math.sin(s.heading[i]) }
    return { x: tidy(here.x), y: tidy(here.y) }
  })
  if (boundaryIssue(pts) || Math.sign(shoelace(pts)) !== Math.sign(shoelace(p.pts))) return null
  return pts
}
const solve = (p: Poly, me: (Meas | null)[], angles: Record<number, number>) => {
  const s = close(walls(p, me, angles))
  return s && points(p, s)
}

/**
 * Walls whose length is already decided by the confirmed readings (for example the wall opposite a
 * measured wall of a rectangle). Only meaningful for walls that are not confirmed themselves.
 */
export function derivedWalls(p: Poly): Set<number> {
  const out = new Set<number>()
  if (!p.closed || !p.me.some(Boolean)) return out
  const list = walls(p, p.me, current(p))
  if (list.some(w => w.turnable)) return out
  const free = list.map((_, i) => i).filter(i => list[i].fixed === null)
  for (const k of free) {
    const dir = (i: number) => ({ x: Math.cos(list[i].heading), y: Math.sin(list[i].heading) })
    const others = free.filter(i => i !== k).map(dir)
    const u = dir(k)
    const inSpan = others.some(o => others.some(q => Math.abs(o.x * q.y - o.y * q.x) > .002)) || others.some(o => Math.abs(o.x * u.y - o.y * u.x) < .002)
    if (!inSpan) out.add(k)
  }
  return out
}

/** Fewest confirmed readings (other than `index`) that must be cleared for the outline to close again. */
function blockers(p: Poly, me: (Meas | null)[], angles: Record<number, number>, index: number): number[] | null {
  const held = me.map((m, i) => m && i !== index ? i : -1).filter(i => i >= 0)
  const without = (drop: number[]) => solve(p, me.map((m, i) => drop.includes(i) ? null : m), angles)
  for (const a of held) if (without([a])) return [a]
  for (let i = 0; i < held.length; i++) for (let j = i + 1; j < held.length; j++) if (without([held[i], held[j]])) return [held[i], held[j]]
  return held.length && without(held) ? held : null
}

function commitPoints(doc: Doc, room: Poly, next: Poly): Result {
  const out: Doc = { ...doc, updated: Date.now(), entities: doc.entities.map(e => e.id === room.id ? next : e) }
  for (const e of out.entities) {
    if ((e.kind === 'door' || e.kind === 'window') && e.host === room.id) {
      const bad = validateOpening(out, e)
      if (bad) return { ok: false, message: `${e.name} would no longer fit in its wall. ${bad}`, ids: [e.id] }
    }
  }
  return { ok: true, doc: out }
}

/** Confirm the measured length of wall `index`. `unlock` first clears the readings that contradict it. */
export function applyReading(doc: Doc, roomId: string, index: number, mm: number, unit: Unit, unlock = false): Result {
  const room = doc.entities.find(e => e.id === roomId)
  if (!room || room.kind !== 'poly' || !room.closed) return { ok: false, message: 'Choose a closed room outline.', ids: [] }
  if (room.locked) return { ok: false, message: `${room.name} is locked. Unlock it to measure.`, ids: [room.id] }
  if (!(mm >= 10 && mm <= 1_000_000)) return { ok: false, message: 'Enter a wall length of at least 1 cm.', ids: [] }
  let me = room.pts.map((_, i) => i === index ? meas(mm, unit) : room.me[i] ?? null)
  const angles = current(room)
  let pts = solve(room, me, angles)
  if (!pts) {
    const drop = blockers(room, me, angles, index)
    if (drop && unlock) { me = me.map((m, i) => drop.includes(i) ? null : m); pts = solve(room, me, angles) }
    if (!pts) {
      const which = drop?.map(i => `wall ${i + 1} (${(room.me[i]!.mm / 10).toString()} cm)`).join(' and ')
      return {
        ok: false, ids: [room.id], unlock: drop ? { entity: room.id, edges: drop } : undefined,
        message: which ? `This reading disagrees with ${which}. Re-measure, or clear that reading and apply this one.`
          : hasAngledWalls(room) ? 'These lengths cannot close the outline. Check the reading, or enter the angle of the slanted wall.'
            : 'That length would collapse or cross the outline. Check the reading.',
      }
    }
  }
  const pending = { ...room.pendingReadings }; delete pending[index]
  return commitPoints(doc, room, { ...room, pts, me, angles: Object.keys(angles).length ? angles : undefined, pendingReadings: pending, fillets: undefined })
}

/** Set the true heading of a slanted wall, in degrees clockwise from the plan's +x axis. */
export function applyWallAngle(doc: Doc, roomId: string, index: number, degrees: number): Result {
  const room = doc.entities.find(e => e.id === roomId)
  if (!room || room.kind !== 'poly' || !room.closed || room.locked) return { ok: false, message: 'Choose an unlocked closed room.', ids: [] }
  const angles = { ...current(room), [index]: degrees }
  const pts = solve(room, room.me, angles)
  if (!pts) return { ok: false, message: 'That angle cannot close the outline with the confirmed lengths.', ids: [room.id] }
  return commitPoints(doc, room, { ...room, pts, angles, fillets: undefined })
}
