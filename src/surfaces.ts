/** Construction finishes: small seamless procedural tiles with real centimetre sizes. */
import * as THREE from 'three'

export type Surface = 'brick' | 'block' | 'cement' | 'paint' | 'finished'
export type RawSurface = 'brick' | 'block' | 'cement' | 'concrete'
export type Stage = 'unfinished' | 'plastered' | 'finished'
export const SURFACES: Surface[] = ['brick', 'block', 'cement', 'paint', 'finished']
export const stageOf = (s: Surface | undefined): Stage => s === 'brick' || s === 'block' ? 'unfinished' : s === 'cement' ? 'plastered' : 'finished'
export const rawWall = (s: Surface | undefined): RawSurface | undefined => s === 'brick' || s === 'block' || s === 'cement' ? s : undefined

const SIZE: Record<RawSurface, { w: number; h: number; px: number }> = {
  brick: { w: 104, h: 56, px: 5 }, block: { w: 80, h: 40, px: 5 }, cement: { w: 200, h: 200, px: 2 }, concrete: { w: 240, h: 240, px: 2 },
}
function canvas(kind: RawSurface) {
  const { w, h, px } = SIZE[kind]
  const cv = document.createElement('canvas'); cv.width = w * px; cv.height = h * px
  const c = cv.getContext('2d')!
  let seed = 9001
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const speckle = (n: number, alpha: number, size: number) => {
    for (let i = 0; i < n; i++) { c.fillStyle = rand() > .5 ? '#ffffff' : '#000000'; c.globalAlpha = alpha * rand(); c.fillRect(rand() * cv.width, rand() * cv.height, size, size) }
    c.globalAlpha = 1
  }
  if (kind === 'brick' || kind === 'block') {
    const [bw, bh, joint] = kind === 'brick' ? [26, 7, 1] : [40, 20, 1]
    c.fillStyle = kind === 'brick' ? '#b9b2a6' : '#8f8c85'; c.fillRect(0, 0, cv.width, cv.height)
    for (let row = 0; row < h / bh; row++) for (let col = -1; col < w / bw; col++) {
      const x = (col * bw + (row % 2 ? bw / 2 : 0)) * px, y = row * bh * px, wrap = (col + w / bw) % (w / bw)
      seed = 17 + row * 131 + wrap * 7919
      for (let i = 0; i < 3; i++) rand()
      const tone = .86 + rand() * .26
      const base = kind === 'brick' ? [170, 78, 52] : [172, 169, 161]
      c.fillStyle = `rgb(${base.map(v => Math.round(v * tone)).join(',')})`
      c.fillRect(x + joint * px / 2, y + joint * px / 2, (bw - joint) * px, (bh - joint) * px)
      for (let i = 0; i < (kind === 'brick' ? 60 : 160); i++) {
        c.fillStyle = rand() > .5 ? '#ffffff' : '#000000'; c.globalAlpha = .1 * rand()
        c.fillRect(x + px + rand() * (bw - 3) * px, y + px + rand() * (bh - 3) * px, 3, 2)
      }
      c.globalAlpha = 1
    }
    speckle(2500, .12, 2)
  } else {
    c.fillStyle = kind === 'cement' ? '#b4b0a8' : '#9b9993'; c.fillRect(0, 0, cv.width, cv.height)
    // Soft trowel patches, repeated across the edges so the tile is seamless.
    for (let i = 0; i < 90; i++) {
      const x = rand() * cv.width, y = rand() * cv.height, r = 12 + rand() * 50
      c.fillStyle = rand() > .5 ? '#ffffff' : '#5d5b56'; c.globalAlpha = .035
      for (const ox of [-cv.width, 0, cv.width]) for (const oy of [-cv.height, 0, cv.height]) { c.beginPath(); c.ellipse(x + ox, y + oy, r, r * .5, i, 0, 6.283); c.fill() }
    }
    c.globalAlpha = 1
    speckle(kind === 'cement' ? 7000 : 12000, .14, 2)
  }
  return cv
}

const cache = new Map<RawSurface, THREE.CanvasTexture>()
/** Shared texture; geometry UVs are in metres divided by the tile size, so no per-mesh clones are needed. */
export function surfaceTexture(kind: RawSurface) {
  let t = cache.get(kind)
  if (!t) {
    t = new THREE.CanvasTexture(canvas(kind))
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.name = kind
    cache.set(kind, t)
  }
  return t
}
/** Rewrite UVs from room-space positions, so courses line up across wall pieces, openings and corners. */
export function worldUV(geometry: THREE.BufferGeometry, kind: RawSurface, matrix: THREE.Matrix4) {
  const { w, h } = SIZE[kind]
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv')
  const p = new THREE.Vector3(), n = new THREE.Vector3(), turn = new THREE.Matrix3().getNormalMatrix(matrix)
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(matrix)
    n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize()
    const flat = Math.abs(n.y) > .5, run = Math.hypot(n.x, n.z) || 1
    uv.setXY(i, (flat ? p.x : (p.z * n.x - p.x * n.z) / run) / (w / 100), (flat ? p.z : p.y) / (h / 100))
  }
  uv.needsUpdate = true
  return geometry
}
