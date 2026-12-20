import type { Point, Text } from './model'
export function Annotation({ item, at, size, color }: { item: Text; at: Point; size: number; color: string }) {
  return <text x={at.x} y={at.y} fill={item.color ?? color} fontSize={size}
    fontWeight={item.bold ? 700 : 400} textAnchor={item.align ?? 'start'}
    transform={item.rotation ? `rotate(${item.rotation} ${at.x} ${at.y})` : undefined}
    style={{ unicodeBidi: 'plaintext', paintOrder: 'stroke', stroke: 'var(--annotation-halo, #091624)', strokeWidth: size * .13, strokeLinejoin: 'round' }}>
    {item.text.split('\n').map((line, i) => <tspan key={i} x={at.x} dy={i ? size * 1.25 : 0} style={{ unicodeBidi: 'plaintext' }}>{line || '\u00a0'}</tspan>)}
  </text>
}
