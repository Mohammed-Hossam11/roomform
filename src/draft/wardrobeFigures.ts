import type { Wardrobe } from './model.ts'

/** Derived wardrobe figures in centimetres. `inner*` = outer size minus a panel on each side. */
export type WardrobeFigures = { mainH: number; upperDoorW: number; lowerDoorW: number; innerW: number; innerD: number; innerH: number }

const r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function wardrobeFigures(w: Wardrobe): WardrobeFigures {
  const doors = (n: number) => Math.max(1, Math.round(Number.isFinite(n) ? n : 1))
  const p2 = 2 * Math.max(0, w.panel || 0)
  return {
    mainH: r4(Math.max(0, w.h - w.upperH)),
    upperDoorW: r4(w.w / doors(w.upperDoors)),
    lowerDoorW: r4(w.w / doors(w.lowerDoors)),
    innerW: r4(Math.max(0, w.w - p2)),
    innerD: r4(Math.max(0, w.d - p2)),
    innerH: r4(Math.max(0, w.h - p2)),
  }
}
