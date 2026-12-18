/** 2D symbols for ceiling fixtures (fans, lights), wall graphics and modular
 *  cabinet parts. Drawn in the item's local frame (cm, origin at its centre). */
import type { ReactNode } from 'react'
import type { Furniture } from './model'
import { fixtureDefaults, isFanKind, isLightKind, kelvinToHex, PART_ORDER } from './fixtures'

const OUT = '#4a4f49'
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h }
export const CLOTHES = ['#1d2430', '#2b2f3a', '#3e5a78', '#4a4f55', '#6b7f9c', '#6f8a72', '#8c3a4e', '#b8b2a4', '#222a33']

export function FixtureArt({ item, invalid }: { item: Furniture; invalid: boolean }) {
  const fx = { ...fixtureDefaults(item.kind), ...item.fx }
  const w = item.width, d = item.depth, r = Math.min(w, d) / 2
  const glow = fx.on === false ? '#9a9a96' : kelvinToHex(fx.temp ?? 3000)
  const stroke = invalid ? '#d0634b' : OUT
  let art: ReactNode
  if (isFanKind(item.kind)) {
    const n = fx.blades ?? 4, hub = Math.max(7, r * .13)
    art = <>
      <circle r={r} fill={glow} fillOpacity={fx.lights && fx.on !== false ? .08 : .03} stroke={stroke} strokeOpacity={.35} strokeWidth=".8" strokeDasharray="4 3" />
      {Array.from({ length: n }, (_, i) => <g key={i} transform={`rotate(${i * 360 / n + 20})`}>
        <path d={`M ${hub * .8} -${r * .1} Q ${r * .6} -${r * .13} ${r * .96} -${r * .08} L ${r * .96} ${r * .12} Q ${r * .6} ${r * .16} ${hub * .8} ${r * .1} Z`} fill={fx.bladeColor} fillOpacity=".78" stroke={stroke} strokeOpacity=".5" strokeWidth=".6" />
      </g>)}
      <circle r={hub} fill={fx.finish ?? item.color} stroke={stroke} strokeOpacity=".6" strokeWidth=".8" />
      {fx.lights && <circle r={hub * .45} fill={glow} fillOpacity={fx.on === false ? .4 : .95} />}
    </>
  } else if (item.kind === 'light-track') {
    const heads = fx.heads ?? 3
    art = <>
      <rect x={-w / 2} y={-d / 2} width={w} height={d} rx={d / 2} fill={fx.finish ?? item.color} stroke={stroke} strokeOpacity=".6" strokeWidth=".8" />
      {Array.from({ length: heads }, (_, i) => { const x = heads === 1 ? 0 : -w / 2 + 8 + i * (w - 16) / (heads - 1); return <g key={i}><circle cx={x} cy={0} r="4.5" fill={glow} stroke={stroke} strokeWidth=".7" /><line x1={x} y1="0" x2={x} y2={-10} stroke={glow} strokeOpacity=".6" strokeWidth="1.6" /></g> })}
    </>
  } else if (item.kind === 'light-strip') {
    art = <rect x={-w / 2} y={-Math.max(d, 3) / 2} width={w} height={Math.max(d, 3)} rx="1.5" fill={glow} stroke={stroke} strokeOpacity=".5" strokeWidth=".7" />
  } else if (item.kind === 'light-pendant') {
    art = <>
      <circle r={r} fill={glow} fillOpacity=".14" stroke={stroke} strokeOpacity=".55" strokeWidth=".9" />
      <circle r={r * .55} fill={fx.finish ?? item.color} stroke={stroke} strokeOpacity=".6" strokeWidth=".8" />
      <circle r={r * .22} fill={glow} />
      {Array.from({ length: 6 }, (_, i) => <line key={i} transform={`rotate(${i * 60})`} x1={r * .62} y1="0" x2={r * .9} y2="0" stroke={glow} strokeWidth="1.4" strokeLinecap="round" />)}
    </>
  } else if (isLightKind(item.kind)) {
    const aim = item.kind === 'light-spot' || item.kind === 'light-surface'
    const tilt = fx.tilt ?? 0, pan = ((fx.pan ?? 0) - 90) * Math.PI / 180
    art = <>
      <circle r={r} fill={glow} fillOpacity={fx.on === false ? .05 : .22} stroke={stroke} strokeOpacity=".55" strokeWidth=".9" />
      <circle r={r * .55} fill={fx.finish ?? item.color} stroke={stroke} strokeOpacity=".6" strokeWidth=".7" />
      <circle r={r * .28} fill={glow} />
      {aim && tilt > 4 && <line x1="0" y1="0" x2={Math.cos(pan) * r * 1.9} y2={Math.sin(pan) * r * 1.9} stroke={glow} strokeWidth="1.6" strokeLinecap="round" markerEnd="" />}
    </>
  }
  return <g opacity=".92">{art}</g>
}

export function PartArt({ item, invalid }: { item: Furniture; invalid: boolean }) {
  const role = item.part?.role ?? 'carcass', w = item.width, d = item.depth
  const stroke = invalid ? '#d0634b' : OUT, sw = invalid ? 1.4 : .7, frame = item.part?.frame ?? item.accent ?? '#c98a3c'
  let art: ReactNode
  switch (role) {
    case 'door': art = <>
      <rect x={-w / 2} y={-d / 2} width={w} height={Math.max(d, 1.6)} fill={item.color} stroke={frame} strokeWidth={Math.min(1.6, Math.max(.7, Math.min(w, 40) / 30))} />
      {item.part?.handle !== 'none' && w > 14 && <line x1={-w * .12} y1={d / 2 + 1.4} x2={w * .12} y2={d / 2 + 1.4} stroke="#b9bcc2" strokeWidth="1.4" strokeLinecap="round" />}
    </>; break
    case 'shelf': art = <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={frame} fillOpacity=".55" stroke={stroke} strokeOpacity=".4" strokeWidth=".5" />; break
    case 'rod': art = <line x1={-w / 2} y1="0" x2={w / 2} y2="0" stroke="#8d8f93" strokeWidth="1.6" strokeLinecap="round" />; break
    case 'clothes': {
      const n = Math.max(3, Math.round(w / 6))
      art = <>{Array.from({ length: n }, (_, i) => <rect key={i} x={-w / 2 + (i + .1) * w / n} y={-d * .38} width={w / n * .8} height={d * .76} rx="1" fill={CLOTHES[(hash(item.id) + i * 3) % CLOTHES.length]} fillOpacity=".92" />)}</>
    } break
    case 'panel': art = <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={item.color} fillOpacity=".5" />; break
    case 'drawer': art = <><rect x={-w / 2} y={-d / 2} width={w} height={d} fill={item.color} stroke={stroke} strokeOpacity=".5" strokeWidth=".6" /><line x1={-w * .15} y1={d / 2 - 2} x2={w * .15} y2={d / 2 - 2} stroke="#b9bcc2" strokeWidth="1.2" strokeLinecap="round" /></>; break
    case 'trim': art = <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={item.color} fillOpacity=".85" />; break
    case 'glass-top': art = <><rect x={-w / 2} y={-d / 2} width={w} height={d} fill={item.color} fillOpacity=".55" stroke={stroke} strokeOpacity=".4" strokeWidth=".6" /><path d={`M ${-w * .4} ${d * .3} L ${-w * .1} ${-d * .3}`} stroke="#fff" strokeOpacity=".5" strokeWidth="1.2" /></>; break
    case 'clutter': {
      const n = Math.max(2, Math.min(8, Math.round(w / 9)))
      art = <>{Array.from({ length: n }, (_, i) => <rect key={i} x={-w / 2 + (i + .12) * w / n} y={-d * .35} width={w / n * .72} height={d * (.45 + ((hash(item.id) + i) % 4) * .1)} rx="1" fill={['#b44a3e', '#e0d8c4', '#3e7d6e', '#d9a64c', '#4a6a90'][(hash(item.id) + i) % 5]} />)}</>
    } break
    case 'steamer': art = <><rect x={-w / 2} y={-d / 2} width={w} height={d} rx="2" fill="#e9e5da" stroke={stroke} strokeOpacity=".5" strokeWidth=".7" /><circle cx="0" cy={-d * .18} r={Math.min(w, d) * .16} fill="#c9342f" /></>; break
    default: art = <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={item.color} stroke={stroke} strokeOpacity=".55" strokeWidth={sw} />
  }
  return <g>{art}</g>
}

export function WallArtPlan({ item, invalid }: { item: Furniture; invalid: boolean }) {
  const w = item.width, d = Math.max(item.depth, 3), stroke = invalid ? '#d0634b' : OUT
  const fill = item.kind === 'art-dartboard' ? '#2b2b2b' : item.color
  return <g>
    <rect x={-w / 2} y={-d / 2} width={w} height={d} rx="1" fill={fill} stroke={stroke} strokeOpacity=".5" strokeWidth=".6" />
    {item.kind === 'art-pitch' && <rect x={-w / 2 + 3} y={-d / 2 + .6} width={w - 6} height={d - 1.2} fill="none" stroke={item.accent ?? '#f4f1e8'} strokeWidth=".7" />}
    {item.kind === 'art-dartboard' && <circle cx="0" cy="0" r={d * .35} fill="#c0392b" />}
  </g>
}

/** Drawing order of the plan: rugs, floor furniture, parts by role, then ceiling fixtures on top. */
export function planOrder(list: Furniture[]): Furniture[] {
  const rank = (f: Furniture) => f.kind === 'rug' ? 0 : isFanKind(f.kind) || isLightKind(f.kind) ? 9 : f.kind === 'part' ? 3 + (PART_ORDER[f.part?.role ?? 'carcass'] ?? 0) / 20 : f.supportId ? 5 : 2
  return [...list].sort((a, b) => rank(a) - rank(b))
}
