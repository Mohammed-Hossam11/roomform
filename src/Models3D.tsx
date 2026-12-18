/**
 * Procedural 3D recipes for the furniture library. Every recipe draws one library piece from
 * a handful of shared geometries and cached materials, scaled to the item's width / depth /
 * height (so any size the user types still looks right). Nothing here is a loaded asset.
 *
 * Local frame (metres): x = left/right, y = up from the item's base, z = front (+) / back (-).
 * Wall items have their back at z = -d/2 and their bottom at y = 0 (elevation is applied here).
 */
import { RoundedBox } from '@react-three/drei'
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import type { Furniture } from './model'
import { isArtKind } from './fixtures'

const m = (cm: number) => cm / 100
type V3 = [number, number, number]

// ---------------------------------------------------------------- shared geometry & materials
const BOX = new THREE.BoxGeometry(1, 1, 1)
const CYL = new THREE.CylinderGeometry(1, 1, 1, 24)
const SPH = new THREE.SphereGeometry(1, 20, 14)
const CONE = new THREE.ConeGeometry(1, 1, 4)
const tapered = new Map<string, THREE.CylinderGeometry>()
const taper = (ratio: number) => { const k = ratio.toFixed(2); let g = tapered.get(k); if (!g) { g = new THREE.CylinderGeometry(ratio, 1, 1, 24); tapered.set(k, g) } return g }
const mats = new Map<string, THREE.Material>()
export function shade(hex: string, amt: number) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16), c = (v: number) => Math.max(0, Math.min(255, v + amt))
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => c(v).toString(16).padStart(2, '0')).join('')
}
const std = (color: string, rough = .7, metal = 0) => { const k = `s${color}${rough}${metal}`; let x = mats.get(k); if (!x) { x = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }); mats.set(k, x) } return x }
const glow = (color: string, k = 1.4) => { const key = `e${color}${k}`; let x = mats.get(key); if (!x) { x = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: k, roughness: .4, toneMapped: false }); mats.set(key, x) } return x }
const glass = (color = '#bcd9e4', opacity = .32) => { const k = `g${color}${opacity}`; let x = mats.get(k); if (!x) { x = new THREE.MeshPhysicalMaterial({ color, roughness: .05, metalness: .1, transparent: true, opacity, depthWrite: false }); mats.set(k, x) } return x }
const mirrorMat = () => { let x = mats.get('mirror'); if (!x) { x = new THREE.MeshStandardMaterial({ color: '#d9e3e8', roughness: .04, metalness: 1 }); mats.set('mirror', x) } return x }

type BP = { at: V3; s: V3; c?: string; r?: number; mt?: number; rot?: V3; mat?: THREE.Material; sh?: boolean }
/** Box whose centre is at x/z of `at` and whose bottom is at its y. */
const B = ({ at, s, c = '#999', r = .7, mt = 0, rot, mat, sh = true }: BP) =>
  <mesh geometry={BOX} material={mat ?? std(c, r, mt)} position={[at[0], at[1] + s[1] / 2, at[2]]} scale={s} rotation={rot} castShadow={sh} receiveShadow />
/** Cylinder (radius r, optional top radius r2), bottom at y. */
const Cy = ({ at, r, h, r2, c = '#999', rough = .6, mt = 0, mat, rot }: { at: V3; r: number; h: number; r2?: number; c?: string; rough?: number; mt?: number; mat?: THREE.Material; rot?: V3 }) =>
  <mesh geometry={r2 !== undefined && r2 !== r ? taper(r2 / r) : CYL} material={mat ?? std(c, rough, mt)} position={[at[0], at[1] + h / 2, at[2]]} scale={[r, h, r]} rotation={rot} castShadow receiveShadow />
/** Ellipsoid centred at `at`. */
const Sp = ({ at, s, c = '#999', rough = .6, mat }: { at: V3; s: V3; c?: string; rough?: number; mat?: THREE.Material }) =>
  <mesh geometry={SPH} material={mat ?? std(c, rough)} position={at} scale={s} castShadow receiveShadow />
/** Soft cushion-like box. */
const Rb = ({ at, s, c = '#999', rad = .03, r = .9, rot }: { at: V3; s: V3; c?: string; rad?: number; r?: number; rot?: V3 }) =>
  <RoundedBox args={s} radius={Math.min(rad, s[0] / 2.2, s[1] / 2.2, s[2] / 2.2)} smoothness={2} position={[at[0], at[1] + s[1] / 2, at[2]]} rotation={rot} material={std(c, r)} castShadow receiveShadow />

type A = { w: number; d: number; h: number; c: string; a: string; item: Furniture }
const seeded = (n: number) => { let s = n * 9301 + 49297; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280 } }
const BOOKS = ['#8d3b3b', '#2f4a6b', '#d0a14b', '#3f6b55', '#e9e1cf', '#6b4a7a', '#c9693e', '#31485a']

// ---------------------------------------------------------------- beds
function bedParts({ w, d, h, c, a }: A, style: 'classic' | 'upholstered' | 'platform' | 'floating' | 'storage') {
  const wood = style === 'upholstered' ? c : c, mattressTop = .5
  const sheet = a, blanket = shade(a, -38)
  const hbT = style === 'upholstered' ? .14 : .06, bodyD = d - hbT
  const pillows = w > 1.2 ? [-w * .24, w * .24] : [0]
  const base = style === 'floating'
    ? <>
        <B at={[0, .16, hbT / 2]} s={[w - .22, .22, bodyD - .16]} c={c} r={.6} />
        <B at={[0, .12, hbT / 2]} s={[w - .26, .02, bodyD - .2]} mat={glow(a, 1.1)} sh={false} />
      </>
    : style === 'platform'
      ? <B at={[0, 0, hbT / 2]} s={[w + .08, .3, bodyD + .04]} c={c} r={.55} />
      : style === 'storage'
        ? <>
            <B at={[0, .06, hbT / 2]} s={[w, .26, bodyD]} c={wood} r={.65} />
            {[0, 1].map(i => <group key={i}>
              <B at={[w / 2 + .003, .09, hbT / 2 + (i ? .5 : -.5) * (bodyD / 2.4) ]} s={[.012, .19, bodyD / 2.2]} c={shade(wood, 14)} />
              <B at={[w / 2 + .015, .17, hbT / 2 + (i ? .5 : -.5) * (bodyD / 2.4)]} s={[.02, .02, .14]} c="#b9b2a5" mt={.8} r={.3} />
            </group>)}
            {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <B key={`${sx}${sz}`} at={[sx * (w / 2 - .05), 0, hbT / 2 + sz * (bodyD / 2 - .05)]} s={[.05, .08, .05]} c={shade(wood, -40)} />)}
          </>
        : <>
            <B at={[0, .1, hbT / 2]} s={[w, .22, bodyD]} c={wood} r={.65} />
            {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <B key={`${sx}${sz}`} at={[sx * (w / 2 - .05), 0, hbT / 2 + sz * (bodyD / 2 - .05)]} s={[.06, .12, .06]} c={shade(wood, -35)} />)}
          </>
  const headH = style === 'platform' ? Math.min(h, .85) : style === 'floating' ? Math.min(h, .95) : h
  const head = style === 'upholstered'
    ? <>
        <Rb at={[0, .1, -d / 2 + hbT / 2]} s={[w + .08, h - .1, hbT]} c={c} rad={.05} />
        {[-3, -2, -1, 0, 1, 2, 3].filter(i => Math.abs(i) * .16 < w / 2 - .06).map(i => <B key={i} at={[i * .16 * (w / 1.1), .5, -d / 2 + hbT + .002]} s={[.012, h - .55, .004]} c={shade(c, -30)} sh={false} />)}
      </>
    : <B at={[0, style === 'floating' ? .2 : .05, -d / 2 + hbT / 2]} s={[w + (style === 'platform' ? .08 : 0), headH - (style === 'floating' ? .2 : .05), hbT]} c={style === 'floating' ? shade(c, 8) : wood} r={.6} />
  return <>
    {base}{head}
    <Rb at={[0, style === 'floating' ? .3 : style === 'platform' ? .3 : .3, hbT / 2]} s={[w - .06, mattressTop - .3 + .0, bodyD - .04]} c={sheet} rad={.05} />
    <Rb at={[0, mattressTop - .02, hbT / 2 + bodyD * .22]} s={[w - .05, .05, bodyD * .56]} c={blanket} rad={.04} />
    {pillows.map(x => <Rb key={x} at={[x, mattressTop - .02, -d / 2 + hbT + .17]} s={[Math.min(.62, w * .42), .12, .36]} c="#f1eee6" rad={.05} />)}
  </>
}

// ---------------------------------------------------------------- recipes
const R: Record<string, (p: A) => ReactNode> = {
  'bed-classic': p => bedParts(p, 'classic'),
  'bed-upholstered': p => bedParts(p, 'upholstered'),
  'bed-platform': p => bedParts(p, 'platform'),
  'bed-floating': p => bedParts(p, 'floating'),
  'bed-storage': p => bedParts(p, 'storage'),
  headboard: ({ w, d, h, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, h, d]} c={c} rad={.03} />
    {Array.from({ length: Math.max(3, Math.round(w / .22)) }, (_, i) => <B key={i} at={[(i - (Math.max(3, Math.round(w / .22)) - 1) / 2) * (w / Math.max(3, Math.round(w / .22))), h * .1, d / 2 + .003]} s={[.01, h * .8, .006]} c={a} sh={false} />)}
  </>,
  nightstand: ({ w, d, h, c, a }) => <>
    <B at={[0, .12, 0]} s={[w, h - .12, d]} c={c} r={.6} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .04), 0, sz * (d / 2 - .04)]} r={.02} r2={.014} h={.12} c={shade(c, -40)} />)}
    {[0, 1].map(i => <group key={i}>
      <B at={[0, .15 + i * ((h - .2) / 2), d / 2 + .003]} s={[w - .04, (h - .2) / 2 - .015, .012]} c={shade(c, 14)} />
      <B at={[0, .15 + i * ((h - .2) / 2) + (h - .2) / 4 - .01, d / 2 + .02]} s={[.09, .014, .02]} c={a} mt={.7} r={.3} />
    </group>)}
  </>,
  chest: ({ w, d, h, c, a }) => {
    const n = 4, dh = (h - .1) / n
    return <>
      <B at={[0, .06, 0]} s={[w, h - .06, d]} c={c} r={.6} />
      <B at={[0, 0, 0]} s={[w - .08, .06, d - .06]} c={shade(c, -50)} />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <B at={[0, .08 + i * dh, d / 2 + .003]} s={[w - .05, dh - .014, .012]} c={shade(c, 12 + (i % 2) * 4)} />
        <B at={[0, .08 + i * dh + dh / 2 - .008, d / 2 + .02]} s={[.12, .014, .02]} c={a} mt={.7} r={.3} />
      </group>)}
    </>
  },
  ottoman: ({ w, d, h, c }) => <>
    <Rb at={[0, .1, 0]} s={[w, h - .1, d]} c={c} rad={.06} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .07), 0, sz * (d / 2 - .07)]} r={.025} r2={.018} h={.1} c="#6b4f3a" />)}
    <B at={[0, h - .004, 0]} s={[w - .1, .004, .004]} c={shade(c, -25)} sh={false} />
  </>,
  'bench-storage': ({ w, d, h, c, a }) => <>
    <B at={[0, .1, 0]} s={[w, h - .18, d]} c={c} r={.6} />
    <Rb at={[0, h - .09, 0]} s={[w + .02, .09, d + .02]} c={a} rad={.03} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .04), 0, sz * (d / 2 - .04)]} r={.022} r2={.016} h={.1} c={shade(c, -45)} />)}
    <B at={[0, .14, d / 2 + .002]} s={[w - .1, h - .3, .006]} c={shade(c, -20)} sh={false} />
  </>,

  // wardrobes & storage
  'wardrobe-doors': ({ w, d, h, c, a }) => {
    const n = Math.max(2, Math.round(w / .5)), dw = w / n
    return <>
      <B at={[0, .06, 0]} s={[w, h - .06, d]} c={shade(c, -12)} r={.6} />
      <B at={[0, 0, -.01]} s={[w - .06, .06, d - .06]} c="#2b2d31" />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <B at={[(i - (n - 1) / 2) * dw, .09, d / 2 + .009]} s={[dw - .006, h - .14, .02]} c={c} r={.55} />
        <B at={[(i - (n - 1) / 2) * dw + (i % 2 ? -1 : 1) * (dw / 2 - .05), h * .5, d / 2 + .03]} s={[.014, .26, .014]} c={a} mt={.8} r={.3} />
      </group>)}
      <B at={[0, h - .02, 0]} s={[w + .01, .02, d + .01]} c={shade(c, -22)} />
    </>
  },
  'wardrobe-sliding': ({ w, d, h, c, a }) => {
    const n = Math.max(2, Math.round(w / .7)), pw = w / n + .03
    return <>
      <B at={[0, .06, 0]} s={[w, h - .06, d]} c={shade(c, -20)} r={.6} />
      <B at={[0, .03, d / 2 - .02]} s={[w, .03, .05]} c="#555a5e" mt={.7} r={.4} />
      <B at={[0, h - .05, d / 2 - .02]} s={[w, .05, .05]} c="#555a5e" mt={.7} r={.4} />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <B at={[(i - (n - 1) / 2) * (w / n), .07, d / 2 - .02 + (i % 2 ? .012 : -.012)]} s={[pw, h - .13, .02]} c={c} r={.45} />
        <B at={[(i - (n - 1) / 2) * (w / n) + (i % 2 ? -1 : 1) * (pw / 2 - .035), h * .45, d / 2 + (i % 2 ? .014 : -.01)]} s={[.012, .3, .014]} c={a} mt={.8} r={.3} />
      </group>)}
    </>
  },
  'wardrobe-mirror': ({ w, d, h, c, a }) => {
    const n = Math.max(2, Math.round(w / .7)), pw = w / n + .03
    return <>
      <B at={[0, .06, 0]} s={[w, h - .06, d]} c={shade(c, -25)} r={.6} />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <B at={[(i - (n - 1) / 2) * (w / n), .06, d / 2 - .02 + (i % 2 ? .012 : -.012)]} s={[pw, h - .1, .018]} c={c} r={.4} />
        <B at={[(i - (n - 1) / 2) * (w / n), .09, d / 2 - .01 + (i % 2 ? .012 : -.012)]} s={[pw - .05, h - .16, .006]} mat={mirrorMat()} sh={false} />
      </group>)}
      <B at={[0, h - .04, 0]} s={[w + .01, .04, d + .01]} c={a} mt={.5} r={.4} />
    </>
  },
  'rack-clothes': ({ w, d, h, c, a }) => {
    const rnd = seeded(5), cols = ['#8d3b3b', '#2f4a6b', '#e9e1cf', '#3f6b55', '#d0a14b', '#6b4a7a', '#31485a', '#c9693e']
    return <>
      {[-1, 1].map(sx => <group key={sx}>
        <B at={[sx * (w / 2 - .02), 0, 0]} s={[.03, h, .03]} c={c} mt={.6} r={.4} />
        <B at={[sx * (w / 2 - .02), 0, 0]} s={[.04, .03, d]} c={c} mt={.6} r={.4} />
      </group>)}
      <Cy at={[0, h * .88, 0]} r={.012} h={w - .04} c={a} mt={.9} rough={.25} rot={[0, 0, Math.PI / 2]} />
      <B at={[0, h * .28, 0]} s={[w - .06, .02, d - .08]} c={shade(c, 20)} mt={.5} r={.5} />
      {Array.from({ length: Math.round(w / .07) - 1 }, (_, i) => <B key={i} at={[(i - (Math.round(w / .07) - 2) / 2) * .07, h * .88 - .5, 0]} s={[.04 + rnd() * .02, .5 + rnd() * .08, .02]} c={cols[i % cols.length]} r={.95} />)}
    </>
  },
  'shoe-cabinet': ({ w, d, h, c, a }) => <>
    <B at={[0, .08, 0]} s={[w, h - .08, d]} c={c} r={.55} />
    {[[-1], [1]].map(([sx]) => <B key={sx} at={[sx * (w / 2 - .02), 0, 0]} s={[.04, .08, d - .04]} c="#3a3d40" />)}
    {[0, 1, 2].map(i => <group key={i}>
      <B at={[0, .1 + i * ((h - .12) / 3), d / 2 + .004]} s={[w - .04, (h - .12) / 3 - .012, .014]} c={shade(c, i % 2 ? -8 : 4)} rot={[-.0, 0, 0]} />
      <B at={[0, .1 + i * ((h - .12) / 3) + (h - .12) / 3 - .03, d / 2 + .018]} s={[.18, .014, .016]} c={a} mt={.6} r={.4} />
    </group>)}
  </>,
  'shoe-rack': ({ w, d, h, c }) => {
    const rows = 3, rnd = seeded(7)
    return <>
      {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .015), 0, 0]} s={[.03, h, d]} c={c} />)}
      {Array.from({ length: rows + 1 }, (_, i) => <B key={i} at={[0, i * (h - .03) / rows, 0]} s={[w, .03, d]} c={shade(c, 8)} />)}
      {Array.from({ length: rows }, (_, i) => Array.from({ length: Math.max(2, Math.round(w / .26)) }, (_, j) => <group key={`${i}${j}`}>
        <B at={[-w / 2 + .14 + j * .26, .04 + i * (h - .03) / rows, 0]} s={[.1, .08 + rnd() * .04, d * .7]} c={['#2b2d31', '#e9e1cf', '#8d3b3b', '#2f4a6b', '#6b4f3a'][(i * 3 + j) % 5]} r={.8} />
      </group>))}
      <B at={[0, 0, -d / 2 + .004]} s={[w, h, .008]} c={shade(c, -25)} sh={false} />
    </>
  },
  bookshelf: ({ w, d, h, c }) => {
    const rows = Math.max(3, Math.round(h / .34)), gap = (h - .04) / rows, rnd = seeded(11)
    return <>
      {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .0175), 0, 0]} s={[.035, h, d]} c={c} />)}
      <B at={[0, 0, -d / 2 + .006]} s={[w, h, .012]} c={shade(c, -22)} sh={false} />
      {Array.from({ length: rows + 1 }, (_, i) => <B key={i} at={[0, i * gap, 0]} s={[w - .07, .03, d]} c={shade(c, 6)} />)}
      {Array.from({ length: rows }, (_, i) => {
        let x = -w / 2 + .06; const books: ReactNode[] = []
        while (x < w / 2 - .12 && books.length < 18) { const bw = .025 + rnd() * .03, bh = gap * (.55 + rnd() * .3); if (rnd() < .12) { x += .08; continue } books.push(<B key={books.length} at={[x + bw / 2, i * gap + .03, 0]} s={[bw, bh, d * .72]} c={BOOKS[Math.floor(rnd() * BOOKS.length)]} r={.9} />); x += bw + .003 }
        return <group key={i}>{books}</group>
      })}
    </>
  },
  cubes: ({ w, d, h, c, a }) => {
    const cols = Math.max(2, Math.round(w / .36)), rows = Math.max(2, Math.round(h / .36)), cw = w / cols, ch = h / rows
    return <>
      <B at={[0, 0, -d / 2 + .006]} s={[w, h, .012]} c={shade(c, -20)} sh={false} />
      {Array.from({ length: rows + 1 }, (_, i) => <B key={`h${i}`} at={[0, i * ch - (i === rows ? .03 : 0), 0]} s={[w, .03, d]} c={c} />)}
      {Array.from({ length: cols + 1 }, (_, i) => <B key={`v${i}`} at={[-w / 2 + i * cw - (i === cols ? .03 : 0) + (i === cols ? .015 : 0), 0, 0]} s={[.03, h, d]} c={c} />)}
      {Array.from({ length: rows * cols }, (_, k) => { const i = Math.floor(k / cols), j = k % cols; return (i + j) % 3 === 0
        ? <Rb key={k} at={[-w / 2 + (j + .5) * cw, i * ch + .035, .01]} s={[cw - .07, ch - .08, d - .06]} c={a} rad={.02} r={.95} /> : null })}
    </>
  },
  'display-cabinet': ({ w, d, h, c, a }) => {
    const baseH = h * .3, rows = 3, rnd = seeded(3)
    return <>
      <B at={[0, 0, 0]} s={[w, baseH, d]} c={c} r={.55} />
      {[-1, 1].map(sx => <group key={sx}>
        <B at={[sx * (w / 4), .02, d / 2 + .004]} s={[w / 2 - .03, baseH - .04, .014]} c={shade(c, 10)} />
        <B at={[sx * (w / 4) - sx * (w / 4 - .05), baseH * .55, d / 2 + .02]} s={[.014, .12, .014]} c={a} mt={.8} r={.3} />
      </group>)}
      {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .0175), baseH, 0]} s={[.035, h - baseH, d]} c={c} />)}
      <B at={[0, h - .035, 0]} s={[w + .03, .035, d + .02]} c={shade(c, -10)} />
      <B at={[0, baseH, -d / 2 + .005]} s={[w, h - baseH, .01]} c={shade(c, -25)} sh={false} />
      {Array.from({ length: rows }, (_, i) => <group key={i}>
        <B at={[0, baseH + (i + .0) * ((h - baseH - .04) / rows), 0]} s={[w - .07, .018, d - .04]} mat={glass('#cfe3e8', .45)} sh={false} />
        <Cy at={[-w * .25 + rnd() * .1, baseH + i * ((h - baseH - .04) / rows) + .018, 0]} r={.04} r2={.025} h={.12 + rnd() * .06} c={['#3f6f78', '#c9693e', '#e9e1cf'][i % 3]} rough={.3} />
        <B at={[w * .2, baseH + i * ((h - baseH - .04) / rows) + .018, 0]} s={[.12, .08 + rnd() * .05, .1]} c={BOOKS[(i * 2) % BOOKS.length]} r={.8} />
      </group>)}
      <B at={[0, baseH + .02, d / 2 - .004]} s={[w - .06, h - baseH - .08, .006]} mat={glass('#cfe3e8', .18)} sh={false} />
    </>
  },
  'art-shelf': ({ w, d, h, c }) => {
    const rnd = seeded(2)
    return <>
      {[0, .5, 1].map((k, i) => <group key={i}>
        <B at={[i === 1 ? .08 : 0, k * (h - .035), 0]} s={[w * (i === 1 ? .8 : 1), .035, d]} c={c} r={.55} />
        {i === 0 && <B at={[-w * .25, .035, 0]} s={[.2, .13, d * .6]} c={BOOKS[1]} r={.9} />}
        {i === 1 && <Cy at={[w * .22, k * (h - .035) + .035, 0]} r={.04} r2={.03} h={.18} c="#e8e2d6" rough={.3} />}
        {i === 2 && <B at={[-w * .15, k * (h - .035) + .035, 0]} s={[.14, .1 + rnd() * .03, d * .6]} c={BOOKS[3]} r={.9} />}
      </group>)}
    </>
  },

  // desks
  'desk-study': ({ w, d, h, c, a }) => <>
    <B at={[0, h - .03, 0]} s={[w, .03, d]} c={c} r={.45} />
    {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .02), 0, 0]} s={[.03, h - .03, d - .04]} c={shade(c, -14)} />)}
    <B at={[0, h * .55, -d / 2 + .02]} s={[w - .08, h * .4, .015]} c={shade(c, -22)} />
    <B at={[w / 2 - .24, h - .18, 0]} s={[.4, .15, d - .06]} c={shade(c, -6)} />
    <B at={[w / 2 - .24, h - .165, d / 2 - .02]} s={[.38, .12, .012]} c={shade(c, 12)} />
    <B at={[w / 2 - .24, h - .1, d / 2 - .005]} s={[.1, .014, .02]} c={a} mt={.7} r={.3} />
  </>,
  'desk-gaming': ({ w, d, h, c, a }) => <>
    <B at={[0, h - .04, 0]} s={[w, .04, d]} c={c} r={.35} />
    <B at={[0, h - .045, d / 2 - .005]} s={[w - .02, .008, .012]} mat={glow(a, 1.6)} sh={false} />
    <B at={[0, h - .045, -d / 2 + .005]} s={[w - .02, .008, .012]} mat={glow(a, 1.6)} sh={false} />
    {[-1, 1].map(sx => <group key={sx}>
      <B at={[sx * (w / 2 - .12), 0, 0]} s={[.06, h - .04, .06]} c="#1c1e21" mt={.5} r={.4} />
      <B at={[sx * (w / 2 - .12), 0, 0]} s={[.07, .035, d - .12]} c="#1c1e21" mt={.5} r={.4} />
      <B at={[sx * (w / 2 - .12), 0, -d / 2 + .06]} s={[.1, .035, .05]} c="#1c1e21" />
    </group>)}
    <B at={[0, h - .13, -d / 2 + .1]} s={[w - .3, .02, .12]} c="#2a2c30" />
    <Cy at={[w / 2 - .12, h, d / 2 - .15]} r={.03} h={.09} c="#2f3236" rough={.3} />
  </>,
  'desk-l': ({ w, d, h, c, a }) => {
    const arm = Math.min(.6, d / 2, w / 2), t = .04
    return <>
      <B at={[0, h - t, -d / 2 + arm / 2]} s={[w, t, arm]} c={c} r={.35} />
      <B at={[-w / 2 + arm / 2, h - t, arm / 2 - .0]} s={[arm, t, d - arm]} c={c} r={.35} />
      <B at={[0, h - t - .006, -d / 2 + .005]} s={[w - .02, .008, .012]} mat={glow(a, 1.5)} sh={false} />
      <B at={[-w / 2 + .005, h - t - .006, 0]} s={[.012, .008, d - .02]} mat={glow(a, 1.5)} sh={false} />
      {([[-w / 2 + .06, -d / 2 + .06], [w / 2 - .06, -d / 2 + .06], [-w / 2 + .06, d / 2 - .06], [-w / 2 + arm - .05, -d / 2 + arm - .05]] as [number, number][]).map(([x, z], i) => <B key={i} at={[x, 0, z]} s={[.05, h - t, .05]} c="#1c1e21" mt={.5} r={.4} />)}
    </>
  },
  'desk-standing': ({ w, d, h, c, a }) => <>
    <B at={[0, h - .035, 0]} s={[w, .035, d]} c={c} r={.5} />
    {[-1, 1].map(sx => <group key={sx}>
      <B at={[sx * (w / 2 - .14), .04, 0]} s={[.07, h - .08, .07]} c={a} mt={.5} r={.4} />
      <B at={[sx * (w / 2 - .14), 0, 0]} s={[.07, .04, d - .1]} c={a} mt={.5} r={.4} />
    </group>)}
    <B at={[0, h - .09, 0]} s={[w - .3, .04, .05]} c={a} mt={.5} r={.4} />
    <B at={[w / 2 - .22, h - .04, d / 2 - .06]} s={[.12, .008, .04]} c="#0f1114" />
    <B at={[w / 2 - .22, h - .035, d / 2 - .06]} s={[.06, .002, .02]} mat={glow('#7fd3ff', 1.2)} sh={false} />
  </>,
  'desk-wood': ({ w, d, h, c }) => <>
    <B at={[0, h - .045, 0]} s={[w, .045, d]} c={c} r={.5} />
    <B at={[0, h - .13, 0]} s={[w - .12, .085, d - .12]} c={shade(c, -16)} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .07), 0, sz * (d / 2 - .07)]} r={.03} r2={.02} h={h - .045} c={shade(c, -20)} />)}
    <B at={[w / 2 - .25, h - .21, d / 2 - .06]} s={[.3, .08, .012]} c={shade(c, 8)} />
  </>,

  // chairs
  'chair-office': ({ w, d, h, c, a }) => <>
    <Cy at={[0, .06, 0]} r={.03} h={h * .3} c="#222" mt={.6} rough={.4} />
    {[0, 1, 2, 3, 4].map(i => { const t = i * Math.PI * 2 / 5; return <group key={i}>
      <B at={[Math.sin(t) * w * .22, .05, Math.cos(t) * w * .22]} s={[.035, .025, w * .46]} rot={[0, t, 0]} c="#2a2c30" mt={.5} r={.4} />
      <Sp at={[Math.sin(t) * w * .44, .03, Math.cos(t) * w * .44]} s={[.03, .03, .03]} c="#111" />
    </group> })}
    <Rb at={[0, h * .39, .02]} s={[w * .78, .09, d * .78]} c={c} rad={.04} />
    <Rb at={[0, h * .45, -d * .36]} s={[w * .72, h * .52, .06]} c={a} rad={.04} rot={[-.08, 0, 0]} />
    {[-1, 1].map(sx => <group key={sx}>
      <B at={[sx * w * .41, h * .47, 0]} s={[.03, .22, .03]} c="#222" />
      <B at={[sx * w * .41, h * .47 + .22, 0]} s={[.05, .03, d * .4]} c="#222" />
    </group>)}
  </>,
  'chair-ergo': ({ w, d, h, c, a }) => <>
    <Cy at={[0, .06, 0]} r={.03} h={h * .27} c="#222" mt={.6} rough={.4} />
    {[0, 1, 2, 3, 4].map(i => { const t = i * Math.PI * 2 / 5; return <group key={i}>
      <B at={[Math.sin(t) * w * .22, .05, Math.cos(t) * w * .22]} s={[.035, .025, w * .46]} rot={[0, t, 0]} c="#2a2c30" mt={.5} r={.4} />
      <Sp at={[Math.sin(t) * w * .44, .03, Math.cos(t) * w * .44]} s={[.03, .03, .03]} c="#111" />
    </group> })}
    <Rb at={[0, h * .34, .03]} s={[w * .78, .08, d * .78]} c={c} rad={.04} />
    <Rb at={[0, h * .4, -d * .37]} s={[w * .7, h * .5, .05]} c={c} rad={.05} rot={[-.1, 0, 0]} />
    <Rb at={[0, h * .66, -d * .34]} s={[w * .4, .13, .06]} c={a} rad={.04} rot={[-.1, 0, 0]} />
    <B at={[0, h * .52, -d * .31]} s={[w * .6, .1, .02]} c={a} />
    {[-1, 1].map(sx => <group key={sx}>
      <B at={[sx * w * .42, h * .36, -d * .05]} s={[.03, h * .17, .03]} c="#222" />
      <B at={[sx * w * .42, h * .36 + h * .17, -d * .05]} s={[.07, .03, d * .45]} c="#1b1c1f" />
    </group>)}
  </>,
  armchair: ({ w, d, h, c }) => <>
    <Rb at={[0, .16, 0]} s={[w, .24, d]} c={shade(c, -10)} rad={.07} />
    <Rb at={[0, .38, d * .08]} s={[w - .3, .13, d - .3]} c={c} rad={.05} />
    <Rb at={[0, .3, -d / 2 + .1]} s={[w, h - .3, .2]} c={c} rad={.08} rot={[-.1, 0, 0]} />
    {[-1, 1].map(sx => <Rb key={sx} at={[sx * (w / 2 - .09), .26, 0]} s={[.18, .32, d]} c={shade(c, -6)} rad={.07} />)}
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .09), 0, sz * (d / 2 - .09)]} r={.025} r2={.016} h={.16} c="#6b4f3a" />)}
  </>,
  'chair-accent': ({ w, d, h, c, a }) => <>
    <Cy at={[0, .36, .02]} r={w * .38} h={.09} c={c} rough={.9} />
    <Rb at={[0, .42, -d * .36]} s={[w * .86, h - .42, .09]} c={c} rad={.1} rot={[-.18, 0, 0]} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * w * .26, 0, sz * d * .24]} r={.022} r2={.014} h={.38} c={a} rot={[sz * .12, 0, -sx * .12]} />)}
  </>,
  recliner: ({ w, d, h, c }) => <>
    <Rb at={[0, .12, -d * .08]} s={[w, .3, d * .6]} c={shade(c, -8)} rad={.08} />
    <Rb at={[0, .36, -d * .06]} s={[w - .3, .13, d * .5]} c={c} rad={.05} />
    <Rb at={[0, .3, -d / 2 + .1]} s={[w, h - .3, .22]} c={c} rad={.09} rot={[-.28, 0, 0]} />
    {[-1, 1].map(sx => <Rb key={sx} at={[sx * (w / 2 - .09), .22, -d * .08]} s={[.18, .34, d * .62]} c={shade(c, -6)} rad={.07} />)}
    <Rb at={[0, .26, d * .32]} s={[w - .3, .11, d * .3]} c={c} rad={.05} rot={[.18, 0, 0]} />
    <B at={[0, 0, 0]} s={[w - .2, .05, d - .3]} c="#222" />
  </>,

  // living
  'sofa-modern': ({ w, d, h, c, item }) => {
    const n = Math.max(2, Math.round(w / .72)), arm = .17, seat = (w - arm * 2) / n, seatH = m(item.top ?? 45)
    return <>
      <Rb at={[0, .1, 0]} s={[w, seatH - .2, d]} c={shade(c, -12)} rad={.05} />
      {[-1, 1].map(sx => <Rb key={sx} at={[sx * (w / 2 - arm / 2), .1, 0]} s={[arm, h * .62 - .1, d]} c={c} rad={.07} />)}
      <Rb at={[0, .1, -d / 2 + .1]} s={[w - arm * 2, h - .1, .2]} c={shade(c, -6)} rad={.08} />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <Rb at={[-w / 2 + arm + (i + .5) * seat, seatH - .12, .08]} s={[seat - .01, .13, d - .26]} c={c} rad={.05} />
        <Rb at={[-w / 2 + arm + (i + .5) * seat, seatH + .0, -d / 2 + .26]} s={[seat - .03, h * .46, .15]} c={c} rad={.07} rot={[-.2, 0, 0]} />
      </group>)}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .08), 0, sz * (d / 2 - .08)]} r={.022} r2={.016} h={.1} c="#5a4636" />)}
    </>
  },
  'sofa-l': ({ w, d, h, c, item }) => {
    const mainD = Math.min(.95, d * .56), chaiseW = Math.min(1.05, w * .38), arm = .17, seatH = m(item.top ?? 45)
    const n = Math.max(2, Math.round((w - chaiseW - arm) / .72)), seat = (w - chaiseW - arm) / n
    return <>
      <Rb at={[-chaiseW / 2, .1, -d / 2 + mainD / 2]} s={[w - chaiseW, seatH - .2, mainD]} c={shade(c, -12)} rad={.05} />
      <Rb at={[w / 2 - chaiseW / 2, .1, 0]} s={[chaiseW, seatH - .2, d]} c={shade(c, -12)} rad={.05} />
      <Rb at={[0, .1, -d / 2 + .1]} s={[w, h - .1, .2]} c={shade(c, -6)} rad={.08} />
      <Rb at={[-w / 2 + arm / 2, .1, -d / 2 + mainD / 2]} s={[arm, h * .62 - .1, mainD]} c={c} rad={.07} />
      {Array.from({ length: n }, (_, i) => <group key={i}>
        <Rb at={[-w / 2 + arm + (i + .5) * seat, seatH - .12, -d / 2 + mainD / 2 + .08]} s={[seat - .01, .13, mainD - .26]} c={c} rad={.05} />
        <Rb at={[-w / 2 + arm + (i + .5) * seat, seatH, -d / 2 + .26]} s={[seat - .03, h * .46, .15]} c={c} rad={.07} rot={[-.2, 0, 0]} />
      </group>)}
      <Rb at={[w / 2 - chaiseW / 2, seatH - .12, .05]} s={[chaiseW - .06, .13, d - .24]} c={c} rad={.05} />
      <Rb at={[w / 2 - chaiseW / 2, seatH, -d / 2 + .26]} s={[chaiseW - .08, h * .46, .15]} c={c} rad={.07} rot={[-.2, 0, 0]} />
      {[[-w / 2 + .08, -d / 2 + .08], [w / 2 - .08, -d / 2 + .08], [-w / 2 + .08, -d / 2 + mainD - .08], [w / 2 - .08, d / 2 - .08], [w / 2 - chaiseW + .08, d / 2 - .08]].map(([x, z], i) => <Cy key={i} at={[x, 0, z]} r={.022} r2={.016} h={.1} c="#5a4636" />)}
    </>
  },
  'table-coffee': ({ w, d, h, c }) => <>
    <B at={[0, h - .04, 0]} s={[w, .04, d]} c={c} r={.4} />
    <B at={[0, .12, 0]} s={[w - .14, .025, d - .14]} c={shade(c, -14)} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .06), 0, sz * (d / 2 - .06)]} r={.03} r2={.02} h={h - .04} c={shade(c, -22)} />)}
  </>,
  'table-side': ({ w, h, c, a }) => <>
    <Cy at={[0, h - .03, 0]} r={w / 2} h={.03} c={c} rough={.4} />
    <Cy at={[0, .03, 0]} r={.025} h={h - .06} c={a} mt={.6} rough={.4} />
    <Cy at={[0, 0, 0]} r={w * .32} h={.03} c={a} mt={.6} rough={.4} />
  </>,
  'tv-unit-modern': ({ w, d, h, c }) => <>
    <B at={[0, .1, 0]} s={[w, h - .1, d]} c={c} r={.5} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <Cy key={`${sx}${sz}`} at={[sx * (w / 2 - .06), 0, sz * (d / 2 - .06)]} r={.025} r2={.016} h={.1} c="#2b2d31" />)}
    {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - w / 6), .12, d / 2 + .004]} s={[w / 3 - .015, h - .15, .014]} c={shade(c, 14)} />)}
    <B at={[0, .12, d / 2 + .002]} s={[w / 3 - .02, h - .15, .008]} c="#17191c" />
    <B at={[0, .16, d / 2 + .01]} s={[w / 3 - .1, .05, .12]} c="#2b2d31" />
  </>,
  'console-table': ({ w, d, h, c, a }) => <>
    <B at={[0, h - .035, 0]} s={[w, .035, d]} c={c} r={.35} />
    <B at={[0, .2, 0]} s={[w - .1, .02, d - .06]} c={shade(c, 10)} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <B key={`${sx}${sz}`} at={[sx * (w / 2 - .04), 0, sz * (d / 2 - .04)]} s={[.025, h - .035, .025]} c={a} mt={.8} r={.3} />)}
  </>,
  'table-nesting': ({ w, d, h, c, a }) => <>
    {[[-w * .24, .0, 1, 1], [w * .15, d * .02, .85, .85], [w * .3, d * .06, .7, .7]].map(([x, z, k, k2], i) => <group key={i}>
      <B at={[x, h * k - .025, z]} s={[w * .44 * (1 - i * .12), .025, d * .9 * k2]} c={i % 2 ? shade(c, -14) : c} r={.4} />
      {[-1, 1].map(sx => <B key={sx} at={[x + sx * (w * .22 * (1 - i * .12) - .02), 0, z]} s={[.02, h * k - .025, d * .8 * k2]} c={a} mt={.5} r={.4} />)}
    </group>)}
  </>,
  'lamp-floor': ({ w, h, c, a }) => <>
    <Cy at={[0, 0, 0]} r={w * .3} h={.025} c={c} mt={.5} rough={.4} />
    <Cy at={[0, .02, 0]} r={.012} h={h * .78} c={c} mt={.6} rough={.35} />
    <mesh geometry={taper(.78)} material={glow(a, .55)} position={[0, h * .88, 0]} scale={[w * .5, h * .2, w * .5]} />
    <pointLight position={[0, h * .85, 0]} intensity={.35} distance={2.2} color={a} />
  </>,
  pouf: ({ w, h, c }) => <>
    <Cy at={[0, .03, 0]} r={w / 2} h={h - .07} r2={w * .46} c={c} rough={.95} />
    <Sp at={[0, h - .04, 0]} s={[w * .46, .045, w * .46]} c={shade(c, 8)} rough={.95} />
    <Cy at={[0, h * .45, 0]} r={w / 2 + .002} h={.012} r2={w / 2 + .002} c={shade(c, -35)} rough={.9} />
  </>,

  // monitors & tech
  monitor: p => monitorPanel(p, 0, 1),
  'monitor-curved': ({ w, d, h, c }) => {
    const R2 = w * 1.3, n = 7, segW = w / n, ph = h * .72
    return <>
      <B at={[0, 0, 0]} s={[w * .26, .012, d * .6]} c="#4b5358" mt={.5} r={.4} />
      <B at={[0, .01, 0]} s={[.035, h * .3, .03]} c="#4b5358" mt={.5} r={.4} />
      {Array.from({ length: n }, (_, i) => { const t = (i - (n - 1) / 2) * segW / R2; return <group key={i} position={[Math.sin(t) * R2, h * .27, -d * .28 + (1 - Math.cos(t)) * R2]} rotation={[0, -t, 0]}>
        <B at={[0, 0, 0]} s={[segW + .003, ph, .02]} c={c} r={.3} />
        <B at={[0, .012, .011]} s={[segW + .002, ph - .024, .002]} mat={glow('#1a3a58', .45)} sh={false} />
      </group> })}
    </>
  },
  'monitor-dual': p => <>{monitorPanel({ ...p, w: p.w * .49 }, -p.w * .26, .18)}{monitorPanel({ ...p, w: p.w * .49 }, p.w * .26, -.18)}</>,
  laptop: ({ w, d, c }) => <>
    <B at={[0, 0, d * .03]} s={[w, .014, d * .94]} c={c} mt={.7} r={.35} />
    <B at={[0, .014, d * .1]} s={[w * .84, .002, d * .5]} c="#2a2d31" sh={false} />
    <B at={[0, .014, d * .36]} s={[w * .34, .002, d * .2]} c={shade(c, 10)} sh={false} />
    <group position={[0, .014, -d * .44]} rotation={[-1.75, 0, 0]}>
      <B at={[0, 0, 0]} s={[w, .012, d * .92]} c={c} mt={.7} r={.35} />
      <B at={[0, .0065, 0]} s={[w - .02, .002, d * .92 - .02]} mat={glow('#2f6fd0', .5)} sh={false} />
    </group>
  </>,
  'keyboard-mouse': ({ w, d, c, a }) => <>
    <B at={[-w * .08, 0, 0]} s={[w * .72, .018, d]} c={c} r={.5} />
    {[0, 1, 2, 3].map(i => <B key={i} at={[-w * .08, .018, -d * .32 + i * d * .22]} s={[w * .66, .005, d * .17]} c={shade(c, 28)} r={.8} sh={false} />)}
    <B at={[-w * .08, .0, d / 2 - .002]} s={[w * .72, .006, .004]} mat={glow(a, 1.6)} sh={false} />
    <Rb at={[w * .38, 0, 0]} s={[.065, .03, .11]} c={c} rad={.025} r={.5} />
    <B at={[w * .38, .03, -.03]} s={[.004, .002, .04]} mat={glow(a, 1.6)} sh={false} />
  </>,
  deskmat: ({ w, d, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, .006, d]} c={c} rad={.003} r={.95} />
    <B at={[0, .006, 0]} s={[w - .02, .0015, d - .02]} c={a} sh={false} r={.95} rot={[0, 0, 0]} />
    <B at={[0, .0075, 0]} s={[w - .028, .0012, d - .028]} c={c} sh={false} r={.95} />
  </>,
  'headphone-stand': ({ w, h, c, a }) => <>
    <Cy at={[0, 0, 0]} r={w * .36} h={.015} c={c} mt={.5} rough={.4} />
    <Cy at={[0, .01, 0]} r={.011} h={h * .62} c={c} mt={.5} rough={.4} />
    <Sp at={[0, h * .66, 0]} s={[.03, .014, .03]} c={a} rough={.3} />
    <B at={[0, h * .72, 0]} s={[w * .9, .016, .03]} c="#17181b" />
    {[-1, 1].map(sx => <group key={sx}><B at={[sx * w * .42, h * .5, 0]} s={[.016, h * .24, .03]} c="#17181b" /><Cy at={[sx * w * .44, h * .46, 0]} r={.028} h={.04} c="#202225" rot={[0, 0, Math.PI / 2]} /></group>)}
  </>,
  'pc-tower': ({ w, d, h, c, a }) => <>
    <B at={[0, .02, 0]} s={[w, h - .02, d]} c={c} r={.4} mt={.3} />
    {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .02), 0, 0]} s={[.03, .02, d - .05]} c="#111" />)}
    <B at={[w / 2 + .002, .05, 0]} s={[.004, h - .09, d - .06]} mat={glass('#7fb8ff', .22)} sh={false} />
    {[0, 1, 2].map(i => <Cy key={i} at={[w / 2 - .01, h * .18 + i * h * .25, d * .22]} r={h * .1} h={.006} mat={glow(i % 2 ? '#ff5a6e' : a, 1.3)} rot={[0, 0, Math.PI / 2]} />)}
    <B at={[0, h * .3, d / 2 + .002]} s={[w - .04, h * .5, .004]} c="#111" sh={false} />
    <B at={[0, h - .03, d / 2 + .004]} s={[.04, .01, .004]} mat={glow(a, 1.6)} sh={false} />
  </>,
  'lamp-desk': ({ w, h, c, a }) => <>
    <Cy at={[0, 0, 0]} r={w * .36} h={.018} c={c} mt={.5} rough={.35} />
    <B at={[0, .015, 0]} s={[.014, h * .55, .014]} c={c} mt={.5} rot={[.18, 0, 0]} />
    <B at={[0, h * .55, -.06]} s={[.012, h * .5, .012]} c={c} mt={.5} rot={[-1.0, 0, 0]} />
    <mesh geometry={taper(.45)} material={glow(a, .9)} position={[0, h * .93, -.16]} rotation={[.35, 0, 0]} scale={[.07, .06, .07]} />
    <pointLight position={[0, h * .9, -.14]} intensity={.3} distance={1.4} color={a} />
  </>,
  'speaker-set': ({ w, d, h, c }) => <>
    {[-1, 1].map(sx => <group key={sx} position={[sx * (w / 2 - .09), 0, 0]}>
      <Rb at={[0, 0, 0]} s={[.17, h, d]} c={c} rad={.015} r={.5} />
      <Cy at={[0, h * .22, d / 2 + .001]} r={.052} h={.008} c="#121315" rot={[Math.PI / 2, 0, 0]} />
      <Cy at={[0, h * .72, d / 2 + .001]} r={.022} h={.008} c="#1b1c1f" rot={[Math.PI / 2, 0, 0]} />
    </group>)}
  </>,
  'speaker-bookshelf': ({ w, d, h, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, h, d]} c={c} rad={.012} r={.5} />
    <B at={[0, h * .03, d / 2 + .001]} s={[w - .02, h * .94, .004]} c={a} sh={false} />
    <Cy at={[0, h * .3, d / 2 + .004]} r={w * .32} h={.012} c="#16171a" rot={[Math.PI / 2, 0, 0]} />
    <Cy at={[0, h * .76, d / 2 + .004]} r={w * .14} h={.01} c="#222428" rot={[Math.PI / 2, 0, 0]} />
  </>,
  soundbar: ({ w, d, h, c }) => <>
    <Rb at={[0, .005, 0]} s={[w, h - .005, d]} c={c} rad={.02} r={.5} />
    <B at={[0, h * .25, d / 2 + .001]} s={[w - .04, h * .5, .004]} c="#111316" sh={false} />
    <B at={[w / 2 - .06, h * .8, d / 2 + .002]} s={[.012, .004, .004]} mat={glow('#7fd3ff', 1.5)} sh={false} />
    {[-1, 1].map(sx => <B key={sx} at={[sx * (w / 2 - .08), 0, 0]} s={[.04, .006, d - .02]} c="#111" />)}
  </>,
  'console-game': ({ w, d, h, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, h, d]} c={c} rad={.02} r={.4} />
    <B at={[0, h * .1, d / 2 + .001]} s={[w * .82, h * .8, .004]} c={a} sh={false} />
    <B at={[w * .32, h * .82, d / 2 + .003]} s={[.012, .004, .004]} mat={glow('#7fd3ff', 1.6)} sh={false} />
    <B at={[-w * .1, h - .001, -d * .1]} s={[w * .55, .003, .004]} c="#1d1f23" sh={false} />
  </>,
  'pc-desktop': p => <>
    <group position={[-p.w * .33, 0, -p.d * .1]}>{R['pc-tower']({ ...p, w: p.w * .3, d: p.d * .85, h: p.h * .9 })}</group>
    <group position={[p.w * .17, 0, -p.d * .12]}>{monitorPanel({ ...p, w: p.w * .6, d: p.d * .4, h: p.h * .85 }, 0, 0)}</group>
    <group position={[p.w * .17, 0, p.d * .32]}>{R['keyboard-mouse']({ ...p, w: p.w * .6, d: p.d * .3, h: .03 })}</group>
  </>,

  // wall items
  'art-frame': ({ w, d, h, c, a }) => <>
    <B at={[0, 0, 0]} s={[w, h, d]} c={c} r={.45} />
    <B at={[0, .03, d / 2 + .0005]} s={[w - .06, h - .06, .002]} c="#f1eee6" sh={false} />
    <B at={[0, h * .2, d / 2 + .0015]} s={[w - .14, h * .5, .002]} c={a} sh={false} />
    <Sp at={[w * .14, h * .66, d / 2 + .002]} s={[w * .09, w * .09, .002]} mat={glow('#e8a24b', .5)} />
    <B at={[0, h * .2, d / 2 + .0025]} s={[w - .14, h * .16, .002]} c="#5e8a52" sh={false} />
  </>,
  'art-canvas': ({ w, d, h, c, a }) => <>
    <B at={[0, 0, 0]} s={[w, h, d]} c="#efece4" r={.9} />
    <B at={[-w * .12, h * .12, d / 2 + .001]} s={[w * .5, h * .62, .002]} c={c} sh={false} r={.9} />
    <B at={[w * .15, h * .3, d / 2 + .002]} s={[w * .4, h * .5, .002]} c={a} sh={false} r={.9} />
    <Cy at={[w * .12, h * .2, d / 2 + .003]} r={Math.min(w, h) * .14} h={.002} c="#e8c06a" rot={[Math.PI / 2, 0, 0]} />
    <B at={[-w * .3, h * .05, d / 2 + .003]} s={[w * .28, h * .06, .002]} c="#1c1e21" sh={false} />
  </>,
  'art-clock': ({ w, d, c, a }) => <>
    <Cy at={[0, w / 2 - d / 2, 0]} r={w / 2} h={d} c={c} rough={.4} rot={[Math.PI / 2, 0, 0]} />
    <Cy at={[0, w / 2 - .002, d / 2 + .001]} r={w / 2 - .02} h={.004} c={a} rough={.7} rot={[Math.PI / 2, 0, 0]} />
    {Array.from({ length: 12 }, (_, i) => <B key={i} at={[Math.sin(i * Math.PI / 6) * (w / 2 - .05), w / 2 + Math.cos(i * Math.PI / 6) * (w / 2 - .05) - .01, d / 2 + .004]} s={[.008, .02, .003]} c="#1c1e21" rot={[0, 0, -i * Math.PI / 6]} sh={false} />)}
    <B at={[0, w / 2, d / 2 + .006]} s={[.01, w * .34, .003]} c="#1c1e21" sh={false} />
    <B at={[0, w / 2, d / 2 + .007]} s={[.014, w * .22, .003]} c="#1c1e21" rot={[0, 0, -1.2]} sh={false} />
  </>,
  'art-panel': ({ w, d, h, c }) => {
    const n = Math.max(4, Math.round(w / .07))
    return <>
      <B at={[0, 0, -d / 2 + .004]} s={[w, h, .008]} c="#2a2320" sh={false} />
      {Array.from({ length: n }, (_, i) => <B key={i} at={[(i - (n - 1) / 2) * (w / n), 0, 0]} s={[w / n - .014, h, d - .008]} c={shade(c, (i % 3) * 6 - 6)} r={.55} />)}
    </>
  },
  'art-sconce': ({ w, d, h, c, a }) => <>
    <Cy at={[0, h * .3, -d / 2 + .004]} r={w * .38} h={.008} c={c} mt={.7} rough={.35} rot={[Math.PI / 2, 0, 0]} />
    <B at={[0, h * .36, -d / 2 + .02]} s={[.016, .016, d * .6]} c={c} mt={.7} r={.3} />
    <mesh geometry={taper(.7)} material={glow(a, 1.0)} position={[0, h * .55, d * .1]} scale={[w * .4, h * .5, w * .4]} />
    <pointLight position={[0, h * .55, d * .15]} intensity={.28} distance={1.8} color={a} />
  </>,
  'art-curtain': ({ w, d, h, c, a }) => {
    const n = Math.max(8, Math.round(w / .1))
    return <>
      <Cy at={[0, h - .03, d * .1]} r={.012} h={w + .1} c={a} mt={.6} rough={.4} rot={[0, 0, Math.PI / 2]} />
      {Array.from({ length: n }, (_, i) => <B key={i} at={[(i - (n - 1) / 2) * (w / n), 0, (i % 2 ? .35 : -.2) * d]} s={[w / n + .012, h - .04, .03]} c={shade(c, i % 2 ? -18 : 6)} r={.95} />)}
    </>
  },
  'art-blind': ({ w, d, h, c }) => {
    const n = Math.round(h / .035)
    return <>
      <B at={[0, h - .05, 0]} s={[w + .02, .05, d]} c={shade(c, -25)} />
      {Array.from({ length: n - 2 }, (_, i) => <B key={i} at={[0, .02 + i * (h - .08) / (n - 2), 0]} s={[w, .03, d * .5]} c={shade(c, i % 2 ? -6 : 0)} r={.6} sh={false} />)}
      <B at={[0, 0, 0]} s={[w, .025, d]} c={shade(c, -35)} />
    </>
  },
  'art-tv': ({ w, d, h }) => <>
    <B at={[0, 0, -d / 2 + .004]} s={[w * .5, h * .5, .008]} c="#222" sh={false} />
    <B at={[0, 0, 0]} s={[w, h, d - .01]} c="#101215" r={.3} />
    <B at={[0, .008, d / 2 - .004]} s={[w - .014, h - .016, .002]} mat={glow('#16222f', .55)} sh={false} />
  </>,

  // plants & small decor
  'plant-tall': ({ w, h, c, a }) => {
    const rnd = seeded(4), pot = h * .2
    return <>
      <Cy at={[0, 0, 0]} r={w * .4} h={pot} r2={w * .3} c={a} rough={.85} />
      <Cy at={[0, pot, 0]} r={.014} h={h * .45} c="#6b4f3a" r2={.01} />
      {Array.from({ length: 16 }, (_, i) => { const t = i * 2.4, y = pot + h * .22 + i * (h * .55) / 16; return <Sp key={i} at={[Math.cos(t) * w * (.18 + (i % 3) * .06), y, Math.sin(t) * w * (.18 + (i % 3) * .06)]} s={[w * .2, .035, w * .13]} c={shade(c, (i % 4) * 8 - 10)} rough={.55} /> })}
      {Array.from({ length: 5 }, (_, i) => { const t = i * 1.9; return <Sp key={`t${i}`} at={[Math.cos(t) * .06, h * .93 + rnd() * .05, Math.sin(t) * .06]} s={[w * .22, .035, w * .15]} c={shade(c, 8)} rough={.55} /> })}
    </>
  },
  'plant-medium': ({ w, h, c, a }) => {
    const pot = h * .26
    return <>
      <Cy at={[0, 0, 0]} r={w * .36} h={pot} r2={w * .28} c={a} rough={.85} />
      {Array.from({ length: 13 }, (_, i) => { const t = i * 2.4, r = w * (.12 + (i % 4) * .05), y = pot + (i / 13) * h * .62; return <Sp key={i} at={[Math.cos(t) * r, y, Math.sin(t) * r]} s={[w * .22, .04, w * .15]} c={shade(c, (i % 5) * 7 - 12)} rough={.5} /> })}
    </>
  },
  'plant-small': ({ w, h, c, a }) => {
    const pot = h * .38
    return <>
      <Cy at={[0, 0, 0]} r={w * .4} h={pot} r2={w * .3} c={a} rough={.85} />
      {Array.from({ length: 8 }, (_, i) => { const t = i * 2.4, r = w * (.08 + (i % 3) * .06); return <Sp key={i} at={[Math.cos(t) * r, pot + .02 + (i % 3) * h * .1, Math.sin(t) * r]} s={[w * .22, h * .13, w * .12]} c={shade(c, (i % 4) * 8 - 12)} rough={.5} /> })}
    </>
  },
  'vase-bottle': ({ w, h, c }) => <>
    <Cy at={[0, 0, 0]} r={w * .4} h={h * .6} r2={w * .46} c={c} rough={.2} />
    <Cy at={[0, h * .6, 0]} r={w * .14} h={h * .4} r2={w * .17} c={c} rough={.2} />
    <Cy at={[0, h - .004, 0]} r={w * .19} h={.008} c={shade(c, -25)} rough={.3} />
  </>,
  'vase-flowers': ({ w, h, c, a }) => <>
    <Cy at={[0, 0, 0]} r={w * .26} h={h * .4} r2={w * .34} c={c} rough={.25} />
    {Array.from({ length: 8 }, (_, i) => { const t = i * 2.2, r = (i % 3 + 1) * .018; return <group key={i}>
      <Cy at={[Math.cos(t) * r * .5, h * .38, Math.sin(t) * r * .5]} r={.003} h={h * (.46 + (i % 3) * .06)} c="#4f7a46" rot={[Math.sin(t) * .25, 0, -Math.cos(t) * .25]} />
      <Sp at={[Math.cos(t) * r * 2.4, h * (.88 + (i % 3) * .03), Math.sin(t) * r * 2.4]} s={[.03, .03, .03]} c={['#e07a8f', '#f1eee6', a, '#e8c06a'][i % 4]} rough={.7} />
    </group> })}
  </>,
  books: ({ w, d, h, c, a }) => <>
    <B at={[0, 0, 0]} s={[w, h * .3, d]} c={c} r={.85} />
    <B at={[.005, h * .3, 0]} s={[w * .92, h * .3, d * .9]} c={a} r={.85} rot={[0, .12, 0]} />
    <B at={[-.01, h * .6, .005]} s={[w * .85, h * .28, d * .85]} c={BOOKS[3]} r={.85} rot={[0, -.1, 0]} />
    <B at={[0, .001, d / 2 - .001]} s={[w - .02, h * .22, .003]} c="#efe8d8" sh={false} />
  </>,
  candles: ({ w, h, c }) => <>
    {[[-w * .25, 0, .7], [w * .22, -w * .1, 1], [w * .02, w * .25, .5]].map(([x, z, k], i) => <group key={i}>
      <Cy at={[x, 0, z]} r={w * .16} h={h * k} c={c} rough={.6} />
      <Sp at={[x, h * k + .012, z]} s={[.006, .012, .006]} mat={glow('#ffb347', 2.2)} />
    </group>)}
  </>,
  basket: ({ w, h, c }) => <>
    <Cy at={[0, 0, 0]} r={w * .42} h={h} r2={w * .5} c={c} rough={.95} />
    {[.25, .5, .75].map(k => <Cy key={k} at={[0, h * k, 0]} r={w * (.42 + .08 * k) + .002} h={.012} c={shade(c, -28)} rough={.95} />)}
    {[-1, 1].map(sx => <B key={sx} at={[sx * w * .49, h * .6, 0]} s={[.02, .03, .1]} c={shade(c, -35)} />)}
  </>,
  cushion: ({ w, d, h, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, h, d]} c={c} rad={h * .45} r={.95} />
    <Sp at={[0, h * .98, 0]} s={[.014, .008, .014]} c={a} />
    <B at={[0, h * .5, d / 2]} s={[w - .04, .006, .004]} c={a} sh={false} />
  </>,
  blanket: ({ w, d, h, c, a }) => <>
    <Rb at={[0, 0, 0]} s={[w, h * .5, d]} c={c} rad={.015} r={.95} />
    <Rb at={[.01, h * .5, .0]} s={[w * .97, h * .5, d * .97]} c={shade(c, 12)} rad={.015} r={.95} />
    <B at={[0, h * .98, 0]} s={[w * .97, .003, .02]} c={a} sh={false} />
  </>,

  // outdoor
  'bench-garden': ({ w, d, h, c, a }) => <>
    {[0, 1, 2, 3].map(i => <B key={i} at={[0, h * .46, -d / 2 + .1 + i * (d - .12) / 3]} s={[w, .035, .09]} c={shade(c, i % 2 * 6)} r={.8} />)}
    {[0, 1, 2].map(i => <B key={i} at={[0, h * .55 + i * .12, -d / 2 + .02]} s={[w, .08, .025]} c={shade(c, i % 2 * 6)} r={.8} rot={[-.18, 0, 0]} />)}
    {[-1, 1].map(sx => <group key={sx}>
      <B at={[sx * (w / 2 - .05), 0, d / 2 - .06]} s={[.05, h * .46, .05]} c={a} mt={.3} />
      <B at={[sx * (w / 2 - .05), 0, -d / 2 + .06]} s={[.05, h * .95, .05]} c={a} mt={.3} />
      <B at={[sx * (w / 2 - .05), h * .62, 0]} s={[.045, .035, d - .1]} c={a} mt={.3} />
    </group>)}
  </>,
  'lamp-garden': ({ w, h, c, a }) => <>
    <Cy at={[0, 0, 0]} r={w * .3} h={.03} c={c} mt={.5} />
    <Cy at={[0, .03, 0]} r={.018} h={h * .62} c={c} mt={.5} rough={.4} />
    <B at={[0, h * .66, 0]} s={[w * .6, h * .22, w * .6]} mat={glow(a, .9)} sh={false} />
    {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <B key={`${sx}${sz}`} at={[sx * w * .3, h * .66, sz * w * .3]} s={[.012, h * .22, .012]} c={c} />)}
    <mesh geometry={CONE} material={std(c, .5, .5)} position={[0, h * .88 + .045, 0]} rotation={[0, Math.PI / 4, 0]} scale={[w * .46, h * .1, w * .46]} castShadow />
    <pointLight position={[0, h * .75, 0]} intensity={.3} distance={2.5} color={a} />
  </>,
  pergola: ({ w, d, h, c, a }) => {
    const n = Math.max(6, Math.round(w / .22))
    return <>
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <B key={`${sx}${sz}`} at={[sx * (w / 2 - .07), 0, sz * (d / 2 - .07)]} s={[.14, h, .14]} c={c} r={.6} />)}
      {[-1, 1].map(sz => <B key={sz} at={[0, h - .16, sz * (d / 2 - .07)]} s={[w, .16, .1]} c={c} r={.6} />)}
      {Array.from({ length: n }, (_, i) => <B key={i} at={[(i - (n - 1) / 2) * (w - .2) / (n - 1), h - .02, 0]} s={[.06, .06, d]} c={a} r={.7} />)}
    </>
  },
  grass: ({ w, d, h, c }) => <Grass w={w} d={d} h={h} c={c} />,
  stones: ({ w, d, h, c }) => {
    const rnd = seeded(9)
    return <>{Array.from({ length: 8 }, (_, i) => { const s = (.18 + rnd() * .3) * Math.min(w, d); return <Sp key={i} at={[(rnd() - .5) * (w - s), s * .22, (rnd() - .5) * (d - s)]} s={[s * .5, Math.min(h, s) * .42, s * .42]} c={shade(c, Math.round(rnd() * 40 - 20))} rough={.95} /> })}</>
  },
}

function monitorPanel({ w, d, h, c }: A, x: number, yaw: number) {
  const ph = Math.min(h * .74, w * .6)
  return <group position={[x, 0, 0]} rotation={[0, yaw, 0]}>
    <B at={[0, 0, d * .08]} s={[w * .3, .012, d * .62]} c="#4b5358" mt={.5} r={.4} />
    <B at={[0, .01, 0]} s={[.03, h * .3, .025]} c="#596268" mt={.5} r={.4} />
    <B at={[0, h * .27, -d * .28]} s={[w, ph, .022]} c={c} r={.3} />
    <B at={[0, h * .27 + .012, -d * .28 + .012]} s={[w - .016, ph - .028, .003]} mat={glow('#1d4466', .5)} sh={false} />
  </group>
}

function Grass({ w, d, h, c }: { w: number; d: number; h: number; c: string }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const n = Math.round(Math.min(900, w * d * 600))
  useLayoutEffect(() => {
    const im = ref.current; if (!im) return
    const rnd = seeded(21), o = new THREE.Object3D(), col = new THREE.Color()
    for (let i = 0; i < n; i++) {
      o.position.set((rnd() - .5) * w, h * .45 + .005, (rnd() - .5) * d); const s = .5 + rnd() * .8
      o.scale.set(.012 * s, h * .9 * s, .012 * s); o.rotation.set((rnd() - .5) * .5, rnd() * 3, (rnd() - .5) * .5); o.updateMatrix(); im.setMatrixAt(i, o.matrix)
      im.setColorAt(i, col.set(shade(c, Math.round(rnd() * 50 - 25))))
    }
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true
  }, [w, d, h, c, n])
  return <>
    <B at={[0, 0, 0]} s={[w, h * .5, d]} c={shade(c, -35)} r={1} />
    <instancedMesh ref={ref} args={[CONE, std('#ffffff', .9), n]} receiveShadow />
  </>
}

export const hasModel = (name?: string): name is string => !!name && name in R

/** Draws a library item from its recipe. Wall items are lifted to their elevation. */
export function Model3D({ item }: { item: Furniture }) {
  const w = m(item.width), d = m(item.depth), h = m(item.height)
  const a = useMemo<A>(() => ({ w, d, h, c: item.color, a: item.accent ?? shade(item.color, -30), item }), [w, d, h, item])
  const body = R[item.model!](a)
  return isArtKind(item.kind) ? <group position={[0, m(item.elevation ?? 0), 0]}>{body}</group> : <>{body}</>
}
