/** 3D models for ceiling fans, lights, wall graphics and modular cabinet parts,
 *  plus the wall / ceiling surface textures. Everything is procedural. */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { Furniture } from './model'
import { fixtureDefaults, kelvinToHex, type CeilingSpec, type WallFinish } from './fixtures'
import { CLOTHES } from './PlanFixtures'

const m = (cm: number) => cm / 100
const shade = (hex: string, delta: number) => { const n = parseInt(hex.slice(1), 16); return '#' + [16, 8, 0].map(s => Math.max(0, Math.min(255, ((n >> s) & 255) + delta)).toString(16).padStart(2, '0')).join('') }
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h }
function B({ size, position, color, rough = .7, metal = 0, rotation, emissive, intensity = 1, opacity = 1, map, shadow = true }: { size: [number, number, number]; position: [number, number, number]; color: string; rough?: number; metal?: number; rotation?: [number, number, number]; emissive?: string; intensity?: number; opacity?: number; map?: THREE.Texture; shadow?: boolean }) {
  return <mesh position={position} rotation={rotation} castShadow={shadow && opacity === 1} receiveShadow><boxGeometry args={size} />
    <meshStandardMaterial color={color} roughness={rough} metalness={metal} map={map} emissive={emissive} emissiveIntensity={emissive ? intensity : 0} transparent={opacity < 1} opacity={opacity} toneMapped={!emissive} /></mesh>
}

// ---------------------------------------------------------------- textures
const cache = new Map<string, THREE.CanvasTexture>()
function tex(key: string, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void, w = 128, h = 128, repeat = true): THREE.CanvasTexture {
  let t = cache.get(key)
  if (!t) {
    const c = document.createElement('canvas'); c.width = w; c.height = h
    draw(c.getContext('2d')!, w, h)
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping
    cache.set(key, t)
  }
  return t
}
/** Tile size in cm (width, height) and the texture of a wall finish, or null for plain paint. */
export function wallTexture(f: WallFinish | undefined, color: string): { t: THREE.CanvasTexture; tile: [number, number] } | null {
  if (!f || f.kind === 'paint') return null
  const c2 = f.color2 ?? '#efe9dc', s = f.stripe ?? 20
  switch (f.kind) {
    case 'stripes': return { t: tex(`st-${color}-${c2}`, (g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w / 2, h); g.fillStyle = c2; g.fillRect(w / 2, 0, w / 2, h) }, 128, 8), tile: [s * 2, 280] }
    case 'wallpaper': return { t: tex(`wp-${color}-${c2}`, (g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = c2; g.globalAlpha = .55; g.beginPath(); g.moveTo(w / 2, 6); g.lineTo(w - 8, h / 2); g.lineTo(w / 2, h - 6); g.lineTo(8, h / 2); g.closePath(); g.fill(); g.globalAlpha = 1; g.beginPath(); g.arc(w / 2, h / 2, 7, 0, 7); g.fillStyle = color; g.fill(); for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) { g.beginPath(); g.arc(x, y, 8, 0, 7); g.fillStyle = c2; g.globalAlpha = .55; g.fill(); g.globalAlpha = 1 } }, 96, 96), tile: [30, 30] }
    case 'wood': return { t: tex(`wd-${color}`, (g, w, h) => { for (let i = 0; i < 6; i++) { g.fillStyle = shade(color, (i % 3) * 8 - 8); g.fillRect(i * w / 6, 0, w / 6 - 1.5, h); g.fillStyle = 'rgba(0,0,0,.12)'; for (let k = 0; k < 8; k++) g.fillRect(i * w / 6 + 4 + (k * 7) % (w / 6 - 8), 0, 1, h) } }, 128, 128), tile: [60, 60] }
    case 'panels': return { t: tex(`pn-${color}-${c2}`, (g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w, h); g.strokeStyle = c2; g.lineWidth = 3; g.strokeRect(10, 10, w - 20, h - 20); g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 1.5; g.strokeRect(14, 14, w - 28, h - 28) }, 128, 128), tile: [60, 100] }
  }
}
export function ceilingTexture(spec: CeilingSpec): THREE.CanvasTexture | null {
  const c = spec.color
  switch (spec.material) {
    case 'textured': return tex(`ct-${c}`, (g, w, h) => { g.fillStyle = c; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.09)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2) } }, 128, 128)
    case 'wood': return tex(`cw-${c}`, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = shade(c, (i % 3) * 7 - 7); g.fillRect(0, i * h / 8, w, h / 8 - 1.5) } }, 128, 128)
    case 'panels': return tex(`cp-${c}`, (g, w, h) => { g.fillStyle = c; g.fillRect(0, 0, w, h); g.strokeStyle = shade(c, -28); g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2) }, 128, 128)
    default: return null
  }
}

// ------------------------------------------------------------------- fans
export function Fan3D({ item, real }: { item: Furniture; ceiling?: number; real: boolean }) {
  const fx = { ...fixtureDefaults(item.kind), ...item.fx }
  const R = m(Math.min(item.width, item.depth)) / 2, H = m(item.height)
  const low = item.kind === 'fan-lowprofile', n = Math.max(2, Math.min(8, fx.blades ?? 4))
  const motorH = low ? .07 : .12, kitH = fx.lights ? (item.kind === 'fan-classic' ? Math.min(.13, H * .3) : .035) : 0
  const bladeY = -(low ? .05 : Math.max(.08, H - kitH - motorH * .5))
  const rodLen = Math.max(0, -bladeY - .05 - motorH * .5)
  const hub = fx.finish ?? item.color, bladeC = fx.bladeColor ?? '#2f2420'
  const glow = fx.on === false || !fx.lights ? '#cfcac0' : kelvinToHex(fx.temp ?? 3000)
  const spin = useRef<THREE.Group>(null), angle = useRef(0)
  useFrame((_, dt) => { if (fx.spin && spin.current) { angle.current += dt * (.8 + (fx.speed ?? 40) / 100 * 11); spin.current.rotation.y = angle.current } })
  const rough = fx.bladeMaterial === 'metal' ? .35 : fx.bladeMaterial === 'plastic' ? .5 : .75
  const bladeLen = R - .09, bladeW = item.kind === 'fan-minimal' ? .07 : item.kind === 'fan-five' ? .11 : .14
  const light = fx.lights && fx.on !== false
  return <group>
    <mesh position={[0, -.015, 0]}><cylinderGeometry args={[low ? R * .2 : .075, low ? R * .22 : .09, .03, 24]} /><meshStandardMaterial color={hub} roughness={.4} metalness={.4} /></mesh>
    {rodLen > .01 && <mesh position={[0, -.03 - rodLen / 2, 0]}><cylinderGeometry args={[.012, .012, rodLen, 10]} /><meshStandardMaterial color={hub} roughness={.4} metalness={.5} /></mesh>}
    <group position={[0, bladeY, 0]}>
      <mesh castShadow><cylinderGeometry args={[low ? R * .2 : .105, low ? R * .21 : .115, motorH, 28]} /><meshStandardMaterial color={hub} roughness={.35} metalness={.55} /></mesh>
      <group ref={spin}>
        {Array.from({ length: n }, (_, i) => <group key={i} rotation={[0, i * Math.PI * 2 / n + .4, 0]}>
          <B size={[.1, .012, .045]} position={[.13, -.002, 0]} color={hub} metal={.5} rough={.4} />
          <mesh position={[.11 + bladeLen / 2 + .03, -.012, 0]} rotation={[0, 0, -.1]} castShadow><boxGeometry args={[bladeLen, .014, bladeW]} /><meshStandardMaterial color={bladeC} roughness={rough} metalness={fx.bladeMaterial === 'metal' ? .5 : 0} /></mesh>
        </group>)}
      </group>
      {fx.lights && item.kind === 'fan-classic' && <group position={[0, -motorH / 2 - .02, 0]}>
        <mesh position={[0, -.02, 0]}><cylinderGeometry args={[.05, .06, .04, 18]} /><meshStandardMaterial color={hub} roughness={.35} metalness={.6} /></mesh>
        {[0, 1, 2, 3].map(i => { const a = i * Math.PI / 2 + Math.PI / 4; return <group key={i} position={[Math.cos(a) * .085, -.045, Math.sin(a) * .085]}>
          <mesh position={[0, -.012, 0]} rotation={[0, 0, 0]}><cylinderGeometry args={[.03, .052, .085, 16, 1, true]} /><meshStandardMaterial color="#f4f1e8" roughness={.35} side={THREE.DoubleSide} transparent opacity={.88} emissive={light ? glow : '#000'} emissiveIntensity={light ? .35 : 0} /></mesh>
          <mesh position={[0, -.012, 0]}><sphereGeometry args={[.022, 10, 8]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={light ? 2.2 : 0} toneMapped={false} /></mesh>
        </group> })}
      </group>}
      {fx.lights && item.kind !== 'fan-classic' && <mesh position={[0, -motorH / 2 - .012, 0]}><cylinderGeometry args={[low ? R * .17 : .085, low ? R * .17 : .085, .022, 28]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={light ? 1.6 : 0} toneMapped={false} /></mesh>}
    </group>
    {real && light && <pointLight position={[0, bladeY - .12, 0]} intensity={(fx.intensity ?? 60) / 100 * 1.6} distance={5.5} decay={1.8} color={glow} />}
  </group>
}

// ----------------------------------------------------------------- lights
function Head({ fx, size, glow, finish }: { fx: ReturnType<typeof fixtureDefaults>; size: number; glow: string; finish: string }) {
  void fx
  return <group>
    <mesh position={[0, -size * .5, 0]} castShadow><cylinderGeometry args={[size * .5, size * .42, size, 18]} /><meshStandardMaterial color={finish} roughness={.4} metalness={.5} /></mesh>
    <mesh position={[0, -size - .002, 0]} rotation={[Math.PI / 2, 0, 0]}><circleGeometry args={[size * .4, 20]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={2} toneMapped={false} /></mesh>
  </group>
}
export function Light3D({ item, real }: { item: Furniture; real: boolean }) {
  const fx = { ...fixtureDefaults(item.kind), ...item.fx }
  const on = fx.on !== false, glow = on ? kelvinToHex(fx.temp ?? 3000) : '#8f8d88', finish = fx.finish ?? item.color
  const w = m(item.width), d = m(item.depth), H = m(item.height), beam = (fx.beam ?? 45) * Math.PI / 180
  const level = (fx.intensity ?? 70) / 100
  const aim = (tilt: number, pan: number) => ({ rotation: [tilt * Math.PI / 180 * Math.cos(pan * Math.PI / 180), 0, -tilt * Math.PI / 180 * Math.sin(pan * Math.PI / 180)] as [number, number, number] })
  const spot = (pos: [number, number, number], tilt: number, pan: number) => {
    const t = tilt * Math.PI / 180, p = pan * Math.PI / 180
    return real && on ? <SpotAim position={pos} dir={[Math.sin(t) * Math.sin(p), -Math.cos(t), Math.sin(t) * Math.cos(p)]} angle={Math.min(1.25, Math.max(.2, beam / 2))} intensity={level * 14} color={glow} /> : null
  }
  switch (item.kind) {
    case 'light-downlight': return <group>
      <mesh position={[0, -.004, 0]}><cylinderGeometry args={[w / 2, w / 2, .008, 28]} /><meshStandardMaterial color={finish} roughness={.4} metalness={.2} /></mesh>
      <mesh position={[0, -.0085, 0]} rotation={[Math.PI / 2, 0, 0]}><circleGeometry args={[w * .36, 24]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={on ? 2.2 : 0} toneMapped={false} /></mesh>
      {spot([0, -.01, 0], 0, 0)}
    </group>
    case 'light-surface': return <group>
      <mesh position={[0, -H / 2, 0]} castShadow><cylinderGeometry args={[w / 2, w / 2, H, 24]} /><meshStandardMaterial color={finish} roughness={.4} metalness={.3} /></mesh>
      <mesh position={[0, -H - .002, 0]} rotation={[Math.PI / 2, 0, 0]}><circleGeometry args={[w * .38, 24]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={on ? 2.2 : 0} toneMapped={false} /></mesh>
      {spot([0, -H, 0], fx.tilt ?? 0, fx.pan ?? 0)}
    </group>
    case 'light-spot': return <group>
      <mesh position={[0, -.008, 0]}><cylinderGeometry args={[w * .42, w * .42, .016, 20]} /><meshStandardMaterial color={finish} roughness={.4} metalness={.4} /></mesh>
      <mesh position={[0, -.05, 0]}><cylinderGeometry args={[.007, .007, .07, 8]} /><meshStandardMaterial color={finish} metalness={.5} roughness={.4} /></mesh>
      <group position={[0, -.09, 0]} rotation={[0, (fx.pan ?? 0) * Math.PI / 180, 0]}>
        <group rotation={[(fx.tilt ?? 25) * Math.PI / 180, 0, 0]}><Head fx={fx} size={Math.max(.09, H * .6)} glow={glow} finish={finish} /></group>
      </group>
      {spot([0, -.12, 0], fx.tilt ?? 25, fx.pan ?? 0)}
    </group>
    case 'light-track': {
      const heads = fx.heads ?? 3
      return <group>
        <B size={[w, .025, Math.max(.03, d)]} position={[0, -.0125, 0]} color={finish} metal={.3} rough={.5} />
        {Array.from({ length: heads }, (_, i) => { const x = heads === 1 ? 0 : -w / 2 + .1 + i * (w - .2) / (heads - 1); return <group key={i} position={[x, -.03, 0]}>
          <B size={[.03, .04, .03]} position={[0, -.01, 0]} color={finish} />
          <group position={[0, -.035, 0]} rotation={[0, (fx.pan ?? 0) * Math.PI / 180, (fx.tilt ?? 30) * Math.PI / 180]}><Head fx={fx} size={.1} glow={glow} finish={finish} /></group>
          {i === Math.floor(heads / 2) && spot([0, -.06, 0], fx.tilt ?? 30, (fx.pan ?? 0) + 90)}
        </group> })}
      </group>
    }
    case 'light-strip': return <group>
      <B size={[w, Math.max(.012, H * .5), Math.max(.015, d)]} position={[0, -.008, 0]} color={glow} emissive={glow} intensity={on ? level * 2 : 0} shadow={false} />
      {real && on && <pointLight position={[0, -.1, 0]} intensity={level * 1.1} distance={3.5} decay={2} color={glow} />}
    </group>
    case 'light-pendant': {
      const drop = Math.max(.05, H - .22)
      return <group>
        <mesh position={[0, -.01, 0]}><cylinderGeometry args={[.05, .05, .02, 18]} /><meshStandardMaterial color={finish} metalness={.5} roughness={.4} /></mesh>
        <mesh position={[0, -.02 - drop / 2, 0]}><cylinderGeometry args={[.004, .004, drop, 6]} /><meshStandardMaterial color="#222" /></mesh>
        <mesh position={[0, -.02 - drop - .1, 0]}><sphereGeometry args={[Math.min(w, d) / 2 * .55, 24, 16, 0, Math.PI * 2, 0, Math.PI * .65]} /><meshStandardMaterial color={finish} roughness={.35} metalness={.5} side={THREE.DoubleSide} /></mesh>
        <mesh position={[0, -.02 - drop - .13, 0]}><sphereGeometry args={[.045, 14, 12]} /><meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={on ? 2.4 : 0} toneMapped={false} /></mesh>
        {real && on && <pointLight position={[0, -.02 - drop - .18, 0]} intensity={level * 1.8} distance={6} decay={1.8} color={glow} />}
      </group>
    }
  }
  void aim
  return null
}
function SpotAim({ position, dir, angle, intensity, color }: { position: [number, number, number]; dir: [number, number, number]; angle: number; intensity: number; color: string }) {
  const light = useRef<THREE.SpotLight>(null), target = useRef<THREE.Object3D>(null)
  useEffect(() => { if (light.current && target.current) light.current.target = target.current })
  return <>
    <spotLight ref={light} position={position} angle={angle} penumbra={.55} intensity={intensity} distance={7} decay={1.6} color={color} />
    <object3D ref={target} position={[position[0] + dir[0] * 2, position[1] + dir[1] * 2, position[2] + dir[2] * 2]} />
  </>
}

// ------------------------------------------------------------ cabinet parts
export function CabinetPart3D({ item }: { item: Furniture }) {
  const w = m(item.width), d = m(item.depth), h = m(item.height), role = item.part?.role ?? 'carcass'
  const wood = item.accent ?? '#a8662b', c = item.color
  switch (role) {
    case 'door': {
      const fr = Math.min(.035, w * .22, h * .1), side = item.part?.side === 'l' ? -1 : 1
      const frame = item.part?.frame ?? wood
      return <group position={[0, h / 2, 0]}>
        <B size={[w, h, d * .55]} position={[0, 0, -d * .2]} color={c} rough={.62} />
        <B size={[w, fr, d]} position={[0, h / 2 - fr / 2, 0]} color={frame} rough={.5} />
        <B size={[w, fr, d]} position={[0, -h / 2 + fr / 2, 0]} color={frame} rough={.5} />
        <B size={[fr, h - fr * 2, d]} position={[-w / 2 + fr / 2, 0, 0]} color={frame} rough={.5} />
        <B size={[fr, h - fr * 2, d]} position={[w / 2 - fr / 2, 0, 0]} color={frame} rough={.5} />
        {item.part?.handle !== 'none' && <group position={[side * (w / 2 - fr - .04), h > 1.4 ? -h * .05 : 0, d / 2]}>
          <mesh position={[0, 0, .012]} rotation={[0, 0, 0]} castShadow><torusGeometry args={[Math.min(.07, h * .12), .007, 6, 14, Math.PI]} /><meshStandardMaterial color="#b9bcc2" metalness={.85} roughness={.28} /></mesh>
        </group>}
      </group>
    }
    case 'rod': return <mesh position={[0, h / 2, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[Math.max(.008, h / 2), Math.max(.008, h / 2), w, 10]} /><meshStandardMaterial color="#9a9ca1" metalness={.8} roughness={.3} /></mesh>
    case 'clothes': {
      const n = Math.max(3, Math.round(item.width / 5.5)), seed = hash(item.id)
      return <group>{Array.from({ length: n }, (_, i) => { const gh = h * (.55 + ((seed + i * 7) % 5) * .09), sw = w / n; return <group key={i} position={[-w / 2 + (i + .5) * sw, h, 0]}>
        <B size={[sw * .86, gh, d * (.55 + ((seed + i) % 3) * .15)]} position={[0, -gh / 2, 0]} color={CLOTHES[(seed + i * 3) % CLOTHES.length]} rough={.95} shadow={false} /></group> })}</group>
    }
    case 'panel': return <B size={[w, h, d]} position={[0, h / 2, 0]} color={c} rough={.9} />
    case 'drawer': return <group position={[0, h / 2, 0]}><B size={[w, h, d]} position={[0, 0, 0]} color={c} rough={.55} /><B size={[Math.min(.16, w * .5), .012, .016]} position={[0, h * .15, d / 2 + .008]} color="#b9bcc2" metal={.8} rough={.3} /></group>
    case 'glass-top': return <mesh position={[0, h / 2, 0]} castShadow receiveShadow><boxGeometry args={[w, h, d]} /><meshPhysicalMaterial color={c} roughness={.08} metalness={.25} clearcoat={1} transparent opacity={.82} /></mesh>
    case 'clutter': {
      const n = Math.max(2, Math.min(9, Math.round(item.width / 7))), seed = hash(item.id)
      return <group>{Array.from({ length: n }, (_, i) => { const bh = h * (.4 + ((seed + i * 5) % 6) * .1), bw = w / n * .78; return <B key={i} size={[bw, bh, d * (.5 + ((seed + i) % 4) * .12)]} position={[-w / 2 + (i + .5) * w / n, bh / 2, 0]} color={['#b44a3e', '#e0d8c4', '#3e7d6e', '#d9a64c', '#4a6a90', '#7a5a8a'][(seed + i) % 6]} rough={.85} shadow={false} /> })}</group>
    }
    case 'steamer': return <group>
      <B size={[.025, h, .025]} position={[0, h / 2, 0]} color="#e9e5da" />
      <B size={[w, h * .5, .03]} position={[0, h * .42, 0]} color="#d9d6cf" rough={.9} />
      <B size={[w * .5, .02, .02]} position={[0, h * .96, 0]} color="#f1d98a" />
      <mesh position={[0, h * .98, 0]}><sphereGeometry args={[.05, 12, 10]} /><meshStandardMaterial color="#c9342f" roughness={.4} /></mesh>
      <B size={[w * .9, .05, d * .9]} position={[0, .025, 0]} color="#f1f0eb" rough={.5} />
    </group>
    case 'shelf': return <B size={[w, h, d]} position={[0, h / 2, 0]} color={wood} rough={.55} />
    case 'trim': return <B size={[w, h, d]} position={[0, h / 2, 0]} color={c} rough={.5} />
    default: return <B size={[w, h, d]} position={[0, h / 2, 0]} color={c} rough={.6} />
  }
}

// -------------------------------------------------------------- wall graphics
function drawJersey(g: CanvasRenderingContext2D, w: number, h: number, caption: string, line: string) {
  const [name, num] = caption.split('|')
  g.clearRect(0, 0, w, h); g.strokeStyle = line; g.lineWidth = w * .035; g.lineJoin = 'round'
  g.beginPath()
  g.moveTo(w * .3, h * .05); g.lineTo(w * .43, h * .05); g.quadraticCurveTo(w * .5, h * .16, w * .57, h * .05); g.lineTo(w * .7, h * .05)
  g.lineTo(w * .97, h * .24); g.lineTo(w * .86, h * .40); g.lineTo(w * .76, h * .33); g.lineTo(w * .76, h * .96); g.lineTo(w * .24, h * .96); g.lineTo(w * .24, h * .33)
  g.lineTo(w * .14, h * .40); g.lineTo(w * .03, h * .24); g.closePath(); g.stroke()
  g.fillStyle = line; g.textAlign = 'center'
  g.font = `600 ${w * .075}px Georgia, serif`; g.fillText((name ?? '').toUpperCase(), w / 2, h * .33)
  g.font = `700 ${w * .36}px Georgia, serif`; g.fillText(num ?? '', w / 2, h * .72)
}
function drawPitch(g: CanvasRenderingContext2D, w: number, h: number, green: string, line: string) {
  g.fillStyle = green; g.fillRect(0, 0, w, h); g.strokeStyle = line; g.lineWidth = w * .028; g.lineJoin = 'round'
  const x0 = w * .05, y0 = h * .02, W = w * .9, H = h * .96
  g.strokeRect(x0, y0, W, H); g.beginPath(); g.moveTo(x0, h / 2); g.lineTo(x0 + W, h / 2); g.stroke()
  g.beginPath(); g.arc(w / 2, h / 2, w * .17, 0, 7); g.stroke()
  for (const top of [true, false]) { const y = top ? y0 : y0 + H; const s = top ? 1 : -1
    g.strokeRect(w * .2, top ? y : y - H * .15, w * .6, H * .15); g.strokeRect(w * .36, top ? y : y - H * .06, w * .28, H * .06)
    g.beginPath(); g.arc(w / 2, y + s * H * .15, w * .12, top ? .2 * Math.PI : 1.2 * Math.PI, top ? .8 * Math.PI : 1.8 * Math.PI); g.stroke() }
  g.lineWidth = w * .014
  for (let i = 0; i < 9; i++) { const x = w * (.22 + (i * 37 % 56) / 100), y = h * (.12 + ((i * 53) % 78) / 100); g.beginPath(); g.arc(x, y, w * .022, 0, 7); g.stroke() }
  g.beginPath(); g.moveTo(w * .3, h * .78); g.quadraticCurveTo(w * .5, h * .62, w * .72, h * .56); g.stroke()
}
function drawDart(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = '#f2efe8'; g.fillRect(0, 0, w, h)
  const cx = w / 2, cy = h / 2, R = w * .46
  const ring = (r: number, c: string) => { g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = c; g.fill() }
  ring(R, '#1c1c1c'); ring(R * .86, '#e9e1c5')
  for (let i = 0; i < 20; i++) { g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R * .86, i * Math.PI / 10 - Math.PI / 20, (i + 1) * Math.PI / 10 - Math.PI / 20); g.closePath(); g.fillStyle = i % 2 ? '#e9e1c5' : '#1c1c1c'; g.fill() }
  for (const [a, b, c1, c2] of [[.86, .8, '#b3282d', '#237a43'], [.5, .44, '#b3282d', '#237a43']] as const) for (let i = 0; i < 20; i++) { g.beginPath(); g.arc(cx, cy, R * a, i * Math.PI / 10 - Math.PI / 20, (i + 1) * Math.PI / 10 - Math.PI / 20); g.arc(cx, cy, R * b, (i + 1) * Math.PI / 10 - Math.PI / 20, i * Math.PI / 10 - Math.PI / 20, true); g.closePath(); g.fillStyle = i % 2 ? c1 : c2; g.fill() }
  ring(R * .1, '#237a43'); ring(R * .05, '#b3282d')
}
export function WallArt3D({ item }: { item: Furniture }) {
  const w = m(item.width), h = m(item.height), d = Math.max(.004, m(item.depth))
  const line = item.accent ?? '#f4f1e8', cap = item.caption ?? 'MOHAMED|9'
  const map = useMemo(() => {
    if (item.kind === 'art-jersey') return tex(`jr-${cap}-${line}`, (g, cw, ch) => drawJersey(g, cw, ch, cap, line), 256, 288, false)
    if (item.kind === 'art-pitch') return tex(`pt-${item.color}-${line}`, (g, cw, ch) => drawPitch(g, cw, ch, item.color, line), 200, 500, false)
    return tex('dart', drawDart, 256, 256, false)
  }, [item.kind, cap, line, item.color])
  return <group position={[0, m(item.elevation ?? 0) + h / 2, -d / 2 + .003]}>
    {item.kind === 'art-dartboard'
      ? <mesh position={[0, 0, d / 2]}><planeGeometry args={[w, h]} /><meshStandardMaterial map={map} roughness={.7} /></mesh>
      : <mesh position={[0, 0, d / 2]}><planeGeometry args={[w, h]} /><meshStandardMaterial map={map} roughness={.85} transparent={item.kind === 'art-jersey'} alphaTest={item.kind === 'art-jersey' ? .05 : 0} /></mesh>}
  </group>
}

// ------------------------------------------------------- arched glazed double door
function drawGrille(g: CanvasRenderingContext2D, w: number, h: number) {
  g.clearRect(0, 0, w, h); g.strokeStyle = '#17181a'; g.lineCap = 'round'; g.lineJoin = 'round'
  g.lineWidth = w * .035; g.strokeRect(w * .06, h * .04, w * .88, h * .92)
  g.lineWidth = w * .022
  const scroll = (cx: number, cy: number, r: number, dir: number) => { g.beginPath(); for (let t = 0; t < 4.6; t += .12) { const rr = r * (1 - t / 5.4), a = dir * t; const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; t === 0 ? g.moveTo(x, y) : g.lineTo(x, y) } g.stroke() }
  for (let row = 0; row < 3; row++) {
    const cy = h * (.2 + row * .27)
    scroll(w * .3, cy, w * .17, 1); scroll(w * .7, cy, w * .17, -1)
    g.beginPath(); g.moveTo(w * .3, cy - w * .17); g.quadraticCurveTo(w * .5, cy - w * .3, w * .7, cy - w * .17); g.stroke()
    g.beginPath(); g.arc(w * .5, cy, w * .05, 0, 7); g.stroke()
  }
  g.lineWidth = w * .03; g.beginPath(); g.moveTo(w * .5, h * .04); g.lineTo(w * .5, h * .96); g.stroke()
}
export function ArchWindow3D({ win, wallColor, T }: { win: { width: number; height: number; sill: number; arch?: number; grille?: boolean; frameColor?: string }; wallColor: string; T: number }) {
  const ww = m(win.width), wh = m(win.height), rise = Math.min(m(win.arch ?? 0), wh * .6, ww / 2), a = ww / 2, y0 = wh - rise
  const trim = win.frameColor ?? '#e9dfc4', t = Math.max(.05, T * .9)
  const geo = useMemo(() => {
    const arc = (k: number, steps = 40) => Array.from({ length: steps + 1 }, (_, i) => { const u = Math.PI - i / steps * Math.PI; return new THREE.Vector2(Math.cos(u) * a * k, y0 + Math.sin(u) * rise * k) })
    const outline = (k: number) => { const sh = new THREE.Shape(); sh.moveTo(-a * k, k < 1 ? .05 : 0); sh.lineTo(-a * k, y0); arc(k).forEach(p => sh.lineTo(p.x, p.y)); sh.lineTo(a * k, k < 1 ? .05 : 0); sh.closePath(); return sh }
    const glass = new THREE.ShapeGeometry(outline(1), 40)
    const ring = outline(1.0); const inner = outline(.88); ring.holes.push(new THREE.Path(inner.getPoints(60).reverse()))
    const frame = new THREE.ExtrudeGeometry(ring, { depth: t * .6, bevelEnabled: false }); frame.translate(0, 0, -t * .3)
    // wall filler between the arch and the rectangle's top corners
    const fill = new THREE.Shape(); const pts = arc(.999); fill.moveTo(pts[0].x, pts[0].y); pts.forEach(p => fill.lineTo(p.x, p.y)); fill.lineTo(a, y0 + rise); fill.lineTo(-a, y0 + rise); fill.closePath()
    const filler = new THREE.ExtrudeGeometry(fill, { depth: T, bevelEnabled: false }); filler.translate(0, 0, -T / 2)
    return { glass, frame, filler }
  }, [a, y0, rise, t, T])
  useEffect(() => () => { geo.glass.dispose(); geo.frame.dispose(); geo.filler.dispose() }, [geo])
  const grille = useMemo(() => tex('grille', drawGrille, 192, 512, false), [])
  const leafW = ww / 2 - .02
  return <group position={[0, m(win.sill), 0]}>
    {rise > .02 && <mesh geometry={geo.filler} castShadow receiveShadow><meshStandardMaterial color={wallColor} roughness={.9} /></mesh>}
    <mesh geometry={geo.glass} position={[0, 0, 0]}><meshStandardMaterial color="#d3dad8" roughness={.5} transparent opacity={.72} side={THREE.DoubleSide} /></mesh>
    <mesh geometry={geo.frame}><meshStandardMaterial color={trim} roughness={.6} /></mesh>
    {win.grille !== false && [-1, 1].map(s => <mesh key={s} position={[s * (leafW / 2 + .01), (y0) / 2, .012]}><planeGeometry args={[leafW, y0 - .02]} /><meshStandardMaterial map={grille} transparent alphaTest={.2} roughness={.4} metalness={.4} /></mesh>)}
    {win.grille !== false && rise > .05 && <mesh position={[0, y0 + rise * .5, .012]}><circleGeometry args={[Math.min(a, rise) * .6, 20, 0, Math.PI]} /><meshBasicMaterial color="#17181a" transparent opacity={0} /></mesh>}
    <B size={[.035, y0, t * .4]} position={[0, y0 / 2, 0]} color="#17181a" rough={.5} />
    <B size={[ww, .05, t * .8]} position={[0, -.0, 0]} color={trim} rough={.6} />
  </group>
}
