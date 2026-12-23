// Independent QA fixtures for multi-room apartments. Run with tsx.
// Truth is hand-computed, in cm and cm2, in the drawn coordinates (compare translation-invariantly:
// the contract normalises the apartment origin to the bounding box's top-left).
// Every entry is a factory: { make() -> Doc, expect }.
// expect.rooms: [{ name, area, pts }]   expect.shared: [[roomA, roomB, totalLength]]
// expect.doors / expect.windows: [{ name, rooms: [host, neighbour?], at: [p, q] }]  (1 room = external)
// expect.invalid: the outline set must be flagged, not silently converted. The API shape for that is unspecified.
import { newDoc, newPoly, newRect } from '../../src/draft/model.ts'
import { newOpening } from '../../src/draft/ops.ts'

const pts = list => list.map(([x, y]) => ({ x, y }))
const rect = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]]
const room = (name, list, role = 'room') => newPoly(pts(list), true, role, name)
/** `offset` is the start of the opening along host edge `edge` (newOpening would treat it as the centre and clamp). */
function opening(kind, name, host, edge, offset, width) {
  const a = host.pts[edge], b = host.pts[(edge + 1) % host.pts.length]
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  return { ...newOpening(kind, host.id, edge, offset, len), name, offset, width }
}
const doc = (name, entities) => ({ ...newDoc(name, 'house'), entities })
const truth = (name, list, area) => ({ name, area, pts: list })

/* ---------- 1, 2: single rooms ---------- */
const R = rect(0, 0, 520, 320)
export const oneRect = {
  make: () => { const r = room('Room', R); return doc('One rectangle', [r, opening('door', 'Door', r, 2, 60, 90), opening('window', 'Window', r, 0, 200, 120)]) },
  expect: {
    rooms: [truth('Room', R, 166400)], shared: [],
    doors: [{ name: 'Door', rooms: ['Room'], at: [[460, 320], [370, 320]] }],
    windows: [{ name: 'Window', rooms: ['Room'], at: [[200, 0], [320, 0]] }],
  },
}
const IRR = [[0, 0], [600, 0], [600, 250], [400, 250], [330, 450], [0, 450]]
export const irregular = {
  make: () => doc('Irregular', [room('Room', IRR)]),
  expect: { rooms: [truth('Room', IRR, 223000)], shared: [], doors: [], windows: [] },
}

/* ---------- 3: the reported bug ---------- */
const ONE = rect(0, 0, 800, 500)
const TWO = [[450, -300], [1100, -300], [1100, 220], [800, 220], [800, 0], [450, 0]]
// Room 2 drawn as walls only; both ends sit on room 1's walls (top and right).
const TWO_OPEN = [[450, 0], [450, -300], [1100, -300], [1100, 220], [800, 220]]
const twoExpect = {
  rooms: [truth('Room 1', ONE, 400000), truth('Room 2', TWO, 261000)],
  shared: [['Room 1', 'Room 2', 570]], // 350 on room 1's top + 220 on its right
  doors: [{ name: 'Door', rooms: ['Room 1', 'Room 2'], at: [[800, 60], [800, 150]] }],
  windows: [],
}
function twoDoc(label, second) {
  const one = room('Room 1', ONE)
  return doc(label, [one, second(), opening('door', 'Door', one, 1, 60, 90)])
}
export const twoRooms = { make: () => twoDoc('Two rooms', () => room('Room 2', TWO)), expect: twoExpect }
export const twoRoomsFurnitureRole = { make: () => twoDoc('Two rooms, second is furniture', () => room('Room 2', TWO, 'furniture')), expect: twoExpect }
export const twoRoomsCustomRole = { make: () => twoDoc('Two rooms, second is custom', () => room('Room 2', TWO, 'custom')), expect: twoExpect }
export const twoRoomsOpenWalls = { make: () => twoDoc('Two rooms, second is open walls', () => newPoly(pts(TWO_OPEN), false, 'wall', 'Room 2')), expect: twoExpect }
// Same geometry, door hosted on room 2's side of the shared wall (that edge runs the opposite way).
export const twoRoomsDoorOnSecond = {
  make: () => { const one = room('Room 1', ONE), two = room('Room 2', TWO); return doc('Door on room 2', [one, two, opening('door', 'Door', two, 3, 70, 90)]) },
  expect: { ...twoExpect, doors: [{ name: 'Door', rooms: ['Room 2', 'Room 1'], at: [[800, 150], [800, 60]] }] },
}

/* ---------- 4: three rooms, T-junction (one edge split across two neighbours) ---------- */
const A = rect(0, 0, 400, 600), B = rect(400, 0, 350, 250), C = rect(400, 250, 350, 350)
export const threeRooms = {
  make: () => {
    const a = room('A', A), b = room('B', B), c = room('C', C)
    return doc('Three rooms', [a, b, c, opening('door', 'Door AB', a, 1, 80, 90), opening('door', 'Door AC', a, 1, 380, 90), opening('door', 'Door BC', b, 2, 120, 90)])
  },
  expect: {
    rooms: [truth('A', A, 240000), truth('B', B, 87500), truth('C', C, 122500)],
    shared: [['A', 'B', 250], ['A', 'C', 350], ['B', 'C', 350]],
    doors: [
      { name: 'Door AB', rooms: ['A', 'B'], at: [[400, 80], [400, 170]] },
      { name: 'Door AC', rooms: ['A', 'C'], at: [[400, 380], [400, 470]] },
      { name: 'Door BC', rooms: ['B', 'C'], at: [[630, 250], [540, 250]] },
    ],
    windows: [],
  },
}

/* ---------- 5: apartment, 1000 x 820 tiled exactly ---------- */
const APT = {
  'Bedroom 1': rect(0, 0, 350, 350), 'Bedroom 2': rect(350, 0, 300, 350), 'Bathroom': rect(650, 0, 350, 350),
  'Corridor': rect(0, 350, 1000, 120), 'Living room': rect(0, 470, 620, 350), 'Kitchen': rect(620, 470, 380, 350),
}
export const apartment = {
  make: () => {
    const rooms = Object.fromEntries(Object.entries(APT).map(([name, list]) => [name, room(name, list)]))
    const door = (name, host, edge, offset) => opening('door', name, rooms[host], edge, offset, 90)
    return doc('Apartment', [
      ...Object.values(rooms),
      door('Bedroom 1 door', 'Bedroom 1', 2, 130), door('Bedroom 2 door', 'Bedroom 2', 2, 105), door('Bathroom door', 'Bathroom', 2, 130),
      door('Living door', 'Living room', 0, 265), door('Kitchen door', 'Kitchen', 0, 145), door('Entrance', 'Corridor', 3, 15),
      opening('window', 'Bedroom window', rooms['Bedroom 1'], 0, 115, 120),
      newRect(20, 20, 160, 200, 'furniture', 'Bed 1'), // real furniture: must NOT become a room
    ])
  },
  expect: {
    rooms: [['Bedroom 1', 122500], ['Bedroom 2', 105000], ['Bathroom', 122500], ['Corridor', 120000], ['Living room', 217000], ['Kitchen', 133000]]
      .map(([name, area]) => truth(name, APT[name], area)),
    total: 820000,
    shared: [
      ['Bedroom 1', 'Bedroom 2', 350], ['Bedroom 2', 'Bathroom', 350], ['Living room', 'Kitchen', 350],
      ['Bedroom 1', 'Corridor', 350], ['Bedroom 2', 'Corridor', 300], ['Bathroom', 'Corridor', 350],
      ['Corridor', 'Living room', 620], ['Corridor', 'Kitchen', 380],
    ],
    doors: [
      { name: 'Bedroom 1 door', rooms: ['Bedroom 1', 'Corridor'], at: [[220, 350], [130, 350]] },
      { name: 'Bedroom 2 door', rooms: ['Bedroom 2', 'Corridor'], at: [[545, 350], [455, 350]] },
      { name: 'Bathroom door', rooms: ['Bathroom', 'Corridor'], at: [[870, 350], [780, 350]] },
      { name: 'Living door', rooms: ['Living room', 'Corridor'], at: [[265, 470], [355, 470]] },
      { name: 'Kitchen door', rooms: ['Kitchen', 'Corridor'], at: [[765, 470], [855, 470]] },
      { name: 'Entrance', rooms: ['Corridor'], at: [[0, 455], [0, 365]] },
    ],
    windows: [{ name: 'Bedroom window', rooms: ['Bedroom 1'], at: [[115, 0], [235, 0]] }],
  },
}

/* ---------- 6: angled shared wall (3-4-5, length 350) ---------- */
const WEST = [[0, 0], [400, 0], [610, 280], [0, 280]]
const EAST = [[400, 0], [900, 0], [900, 280], [610, 280]]
export const angled = {
  make: () => { const w = room('West', WEST), e = room('East', EAST); return doc('Angled', [w, e, opening('door', 'Door', w, 1, 100, 90)]) },
  expect: {
    rooms: [truth('West', WEST, 141400), truth('East', EAST, 110600)],
    shared: [['West', 'East', 350]],
    doors: [{ name: 'Door', rooms: ['West', 'East'], at: [[460, 80], [514, 152]] }],
    windows: [],
  },
}

/* ---------- 7, 8: invalid input ---------- */
// Edges 1 and 3 cross at (250, 250). Its shoelace value is not a floor area.
export const selfIntersecting = {
  make: () => doc('Self-intersecting', [room('Room', [[0, 0], [500, 0], [0, 500], [500, 500]])]),
  expect: { invalid: 'self-intersecting', crossing: [250, 250] },
}
const O1 = rect(0, 0, 500, 400), O2 = rect(300, 200, 500, 400)
export const overlapping = {
  make: () => doc('Overlapping', [room('Room 1', O1), room('Room 2', O2)]),
  expect: { invalid: 'overlap', rooms: [truth('Room 1', O1, 200000), truth('Room 2', O2, 200000)], overlapArea: 40000 },
}

export const fixtures = {
  oneRect, irregular, twoRooms, twoRoomsFurnitureRole, twoRoomsCustomRole, twoRoomsOpenWalls, twoRoomsDoorOnSecond,
  threeRooms, apartment, angled, selfIntersecting, overlapping,
}
