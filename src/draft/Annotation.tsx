import type { Point, Text } from './model'

/** Whether the first letter of a line is right-to-left (Arabic, Hebrew). */
const rtl = (line: string) => /^[^\p{L}]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(line)

export function Annotation({ item, at, size, color }: { item: Text; at: Point; size: number; color: string }) {
  const align = item.align ?? 'start'
  // One <text> per line: WebKit reorders right-to-left glyphs across the tspans of a shared element.
  return <g fill={item.color ?? color} fontSize={size} fontWeight={item.bold ? 700 : 400}
    transform={item.rotation ? `rotate(${item.rotation} ${at.x} ${at.y})` : undefined}
    style={{ paintOrder: 'stroke', stroke: 'var(--annotation-halo, #091624)', strokeWidth: size * .13, strokeLinejoin: 'round' }}>
    {item.text.split('\n').map((line, i) => {
      const right = rtl(line)
      // Alignment stays visual (left / centre / right); in a right-to-left line "start" is its right edge.
      const anchor = right && align !== 'middle' ? align === 'start' ? 'end' : 'start' : align
      return <text key={i} x={at.x} y={at.y + i * size * 1.25} textAnchor={anchor} direction={right ? 'rtl' : 'ltr'}>{line || '\u00a0'}</text>
    })}
  </g>
}
