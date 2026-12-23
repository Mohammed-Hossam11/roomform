import type { Furniture } from '../model'

/** Columns and internal walls of the building. Newer rooms carry the `structural` flag; rooms generated before
 *  it existed are recognised here at read time (generated name + full ceiling height). Saved data is not rewritten. */
export function isStructural(f: Furniture, ceiling: number): boolean {
  if (f.structural || f.model === 'draft-round-column') return true
  return f.kind === 'custom' && f.height >= ceiling - .5 && /^(column|pillar|wall|wall line)( \d+)?$/i.test(f.name.trim())
}
