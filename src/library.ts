/**
 * Furniture library presets. Pure data: add a line here (and, for a new look, a recipe in
 * Models3D.tsx) and it appears in the library, the 3D placement preview and the editors.
 *
 *   P(id, name, category, kind, recipe, width, depth, height, colour, material, extra?, accent?)
 *
 * `kind` decides the behaviour (what it can stand on, whether it is a wall item, ...);
 * `recipe` (stored on the item as `model`) decides how it is drawn in 3D. Sizes are cm.
 * `extra.top` is the height of a surface other things may rest on (mattress, seat, table top).
 */
import type { CatalogItem, Category, FurnitureKind, Material } from './model.ts'
import type { Furniture } from './model.ts'

const P = (id: string, name: string, category: Category, kind: FurnitureKind, model: string | undefined, width: number, depth: number, height: number,
  color: string, material: Material, extra: Partial<Furniture> = {}, accent?: string, outdoor?: boolean): CatalogItem =>
  ({ id, kind, name, width, depth, height, color, material, category, accent, outdoor, extra: { ...(model ? { model } : {}), ...extra } })

const BED: Category = 'Beds & Bedroom', STO: Category = 'Wardrobes & Storage', DSK: Category = 'Desks & Gaming', ELE: Category = 'Electronics'
const SOF: Category = 'Sofas & Seating', TAB: Category = 'Tables', DEC: Category = 'Decorations', GAR: Category = 'Garden & Outdoor', MIR: Category = 'Mirrors'

export const PRESETS: CatalogItem[] = [
  // ---- beds & bedroom
  P('bed-upholstered', 'Modern Upholstered Bed', BED, 'bed', 'bed-upholstered', 160, 215, 110, '#bdb3a6', 'grey', { top: 52 }, '#e9e4da'),
  P('bed-platform', 'Platform Bed', BED, 'bed', 'bed-platform', 160, 210, 80, '#a67c52', 'walnut', { top: 50 }, '#e6e1d6'),
  P('bed-floating', 'Floating-Style Bed', BED, 'bed', 'bed-floating', 160, 215, 95, '#3b3d42', 'black', { top: 55 }, '#ffd7a1'),
  P('bed-single', 'Single Bed', BED, 'bed', 'bed-classic', 90, 200, 95, '#d4b795', 'light-wood', { top: 50 }, '#f1eee6'),
  P('bed-double', 'Double Bed', BED, 'bed', 'bed-classic', 140, 200, 100, '#c9a679', 'light-wood', { top: 50 }, '#f1eee6'),
  P('bed-king', 'King-Size Bed', BED, 'bed', 'bed-upholstered', 180, 215, 112, '#8f9a98', 'grey', { top: 52 }, '#eceae4'),
  P('bed-storage', 'Bed with Storage Drawers', BED, 'bed', 'bed-storage', 160, 210, 95, '#cdb08a', 'light-wood', { top: 52 }, '#f1eee6'),
  P('headboard', 'Modern Headboard Panel', BED, 'custom', 'headboard', 160, 10, 120, '#9a8f84', 'grey', {}, '#6e655c'),
  P('nightstand', 'Bedside Table (2 drawers)', BED, 'bedside', 'nightstand', 45, 40, 55, '#d6b68e', 'light-wood'),
  P('chest', 'Chest of Drawers', BED, 'dresser', 'chest', 90, 45, 100, '#c5aa8d', 'light-wood'),
  P('ottoman', 'Ottoman', BED, 'custom', 'ottoman', 80, 45, 42, '#b9a99a', 'grey', { top: 42 }),
  P('bench-storage', 'Storage Bench', BED, 'custom', 'bench-storage', 110, 40, 45, '#c8ab84', 'light-wood', { top: 45 }, '#d9d2c4'),

  // ---- wardrobes & storage
  P('wardrobe-2', 'Two-Door Wardrobe', STO, 'wardrobe', 'wardrobe-doors', 100, 58, 220, '#e4dccf', 'white', {}, '#8b664e'),
  P('wardrobe-3', 'Three-Door Wardrobe', STO, 'wardrobe', 'wardrobe-doors', 150, 58, 220, '#d8c4a8', 'light-wood', {}, '#8b664e'),
  P('wardrobe-4', 'Four-Door Wardrobe', STO, 'wardrobe', 'wardrobe-doors', 200, 60, 230, '#7d6350', 'walnut', {}, '#c9a35b'),
  P('wardrobe-sliding', 'Sliding Wardrobe', STO, 'wardrobe', 'wardrobe-sliding', 180, 62, 230, '#e9e6df', 'white', {}, '#9aa2a3'),
  P('wardrobe-mirror', 'Mirrored Sliding Wardrobe', STO, 'wardrobe', 'wardrobe-mirror', 200, 62, 230, '#cfc7ba', 'light-wood', {}, '#aeb9bd'),
  P('rack-clothes', 'Open Clothes Rack', STO, 'custom', 'rack-clothes', 100, 45, 170, '#2b2d31', 'black', {}, '#c9a35b'),
  P('shoe-cabinet', 'Shoe Cabinet', STO, 'shoe', 'shoe-cabinet', 80, 30, 105, '#e8e6e0', 'white', {}, '#b9a18a'),
  P('shoe-rack', 'Shoe Rack', STO, 'shoe', 'shoe-rack', 70, 30, 60, '#b48b68', 'walnut'),
  P('bookshelf', 'Bookshelf', STO, 'shelf', 'bookshelf', 80, 30, 180, '#bd9a70', 'light-wood', { top: 180 }),
  P('cubes', 'Storage Cubes', STO, 'shelf', 'cubes', 75, 35, 110, '#e7e2d8', 'white', { top: 110 }, '#c9a679'),
  P('display-cabinet', 'Display Cabinet', STO, 'shelf', 'display-cabinet', 90, 40, 190, '#6f5543', 'walnut', { top: 190 }),
  P('art-shelf', 'Floating Shelves', STO, 'art-shelf', 'art-shelf', 90, 22, 70, '#b48b68', 'walnut', { mount: 'wall', elevation: 100 }),

  // ---- desks & gaming
  P('desk-study', 'Small Study Desk', DSK, 'desk', 'desk-study', 100, 50, 75, '#e4ddd0', 'white', { top: 75 }, '#8b664e'),
  P('desk-gaming', 'Large Gaming Desk', DSK, 'desk', 'desk-gaming', 160, 75, 75, '#26282b', 'black', { top: 75 }, '#7fb8ff'),
  P('desk-l', 'L-Shaped Gaming Desk', DSK, 'desk', 'desk-l', 180, 150, 75, '#2d3034', 'black', { top: 75 }, '#ff5a6e'),
  P('desk-standing', 'Standing Desk', DSK, 'desk', 'desk-standing', 140, 70, 110, '#c8ab84', 'light-wood', { top: 110 }, '#2b2d31'),
  P('desk-wood', 'Wooden Desk', DSK, 'desk', 'desk-wood', 130, 65, 76, '#8f6a45', 'walnut', { top: 76 }),
  P('chair-office', 'Office Chair', DSK, 'chair', 'chair-office', 62, 62, 100, '#33363b', 'black', {}, '#8f9498'),
  P('chair-ergo', 'Ergonomic Chair', DSK, 'chair', 'chair-ergo', 66, 66, 122, '#3c4045', 'black', {}, '#7fa6c9'),
  P('gaming-blue', 'Gaming Chair — Blue', DSK, 'gaming', undefined, 70, 70, 120, '#25272c', 'black', {}, '#2f6fd0'),
  P('monitor-24', '24" Monitor', ELE, 'monitor', 'monitor', 54, 20, 42, '#252c32', 'black'),
  P('monitor-27', '27" Monitor', ELE, 'monitor', 'monitor', 61, 22, 47, '#252c32', 'black'),
  P('monitor-32c', '32" Curved Monitor', ELE, 'monitor', 'monitor-curved', 72, 26, 52, '#1f2429', 'black'),
  P('monitor-dual', 'Dual-Monitor Setup', ELE, 'monitor', 'monitor-dual', 112, 26, 46, '#252c32', 'black'),
  P('laptop', 'Laptop', ELE, 'decor', 'laptop', 34, 24, 24, '#b9bdc1', 'grey'),
  P('keyboard-mouse', 'Keyboard & Mouse', DSK, 'decor', 'keyboard-mouse', 46, 16, 3, '#2b2d31', 'black', {}, '#7fb8ff'),
  P('deskmat', 'Desk Mat', DSK, 'decor', 'deskmat', 80, 35, 1, '#2a2d31', 'black', {}, '#ff5a6e'),
  P('headphone-stand', 'Headphone Stand', DSK, 'decor', 'headphone-stand', 14, 14, 28, '#2b2d31', 'black', {}, '#c9a35b'),
  P('pc-tower', 'Gaming PC Tower', ELE, 'decor', 'pc-tower', 22, 46, 48, '#1d1f23', 'black', {}, '#7fb8ff'),
  P('lamp-desk', 'Desk Lamp', DSK, 'decor', 'lamp-desk', 18, 18, 45, '#2b2d31', 'black', {}, '#ffe2b0'),
  P('speaker-set', 'Desk Speaker Set', ELE, 'decor', 'speaker-set', 62, 18, 24, '#2b2d31', 'black'),

  // ---- living room
  P('sofa-2', 'Two-Seat Sofa', SOF, 'sofa', 'sofa-modern', 160, 88, 85, '#9ba3a0', 'grey', { top: 45 }),
  P('sofa-3', 'Three-Seat Sofa', SOF, 'sofa', 'sofa-modern', 220, 92, 85, '#c9bba8', 'grey', { top: 45 }),
  P('sofa-l', 'L-Shaped Sofa', SOF, 'sofa', 'sofa-l', 270, 170, 85, '#8d97a3', 'grey', { top: 45 }),
  P('armchair', 'Armchair', SOF, 'chair', 'armchair', 85, 85, 80, '#b79c85', 'grey'),
  P('chair-accent', 'Accent Chair', SOF, 'chair', 'chair-accent', 70, 72, 82, '#c47a52', 'grey', {}, '#8b664e'),
  P('recliner', 'Recliner', SOF, 'chair', 'recliner', 90, 100, 100, '#5d4a3c', 'walnut'),
  P('table-coffee', 'Coffee Table', TAB, 'custom', 'table-coffee', 110, 60, 42, '#9a7452', 'walnut', { top: 42 }),
  P('table-side', 'Side Table', TAB, 'bedside', 'table-side', 45, 45, 52, '#e7e2d8', 'white', {}, '#b48b68'),
  P('tv-unit-modern', 'Modern TV Unit', TAB, 'tv-unit', 'tv-unit-modern', 160, 40, 45, '#6f5543', 'walnut'),
  P('console-table', 'Console Table', TAB, 'dresser', 'console-table', 120, 30, 78, '#2b2d31', 'black', {}, '#c9a35b'),
  P('table-nesting', 'Nesting Tables', TAB, 'custom', 'table-nesting', 60, 45, 50, '#d6b68e', 'light-wood', { top: 50 }, '#2b2d31'),
  P('lamp-floor', 'Floor Lamp', SOF, 'custom', 'lamp-floor', 35, 35, 160, '#2b2d31', 'black', {}, '#f3e6c8'),
  P('pouf', 'Pouf', SOF, 'custom', 'pouf', 45, 45, 40, '#d8c7af', 'grey', { top: 40 }),
  P('rug-round', 'Decorative Round Rug', 'Rugs & Carpets', 'rug', undefined, 160, 160, 1, '#d8c7af', 'light-wood', { rugShape: 'circle' }),
  P('rug-runner', 'Runner Rug', 'Rugs & Carpets', 'rug', undefined, 70, 220, 1, '#94775f', 'light-wood'),

  // ---- decorations
  P('mirror-wall-rect', 'Rectangular Wall Mirror', MIR, 'mirror-rect', undefined, 60, 3, 90, '#26282b', 'black', { mount: 'wall' }),
  P('mirror-led', 'LED Wall Mirror', MIR, 'mirror-vanity', undefined, 70, 3, 90, '#efeeea', 'white', { mount: 'wall', led: true }),
  P('art-frame', 'Picture Frame', DEC, 'art-frame', 'art-frame', 40, 2, 50, '#26282b', 'black', { mount: 'wall', elevation: 130 }, '#d8c7af'),
  P('art-frames', 'Gallery Frames', DEC, 'art-frame', 'art-frame', 90, 2, 40, '#c9a35b', 'light-wood', { mount: 'wall', elevation: 130 }, '#9aa8a0'),
  P('art-canvas', 'Modern Artwork', DEC, 'art-canvas', 'art-canvas', 80, 3, 60, '#d86f4f', 'white', { mount: 'wall', elevation: 130 }, '#2f4a6b'),
  P('art-clock', 'Wall Clock', DEC, 'art-clock', 'art-clock', 36, 4, 36, '#2b2d31', 'black', { mount: 'wall', elevation: 180 }, '#f4f1e8'),
  P('art-panel', 'Decorative Wall Panel', DEC, 'art-panel', 'art-panel', 120, 3, 240, '#8b664e', 'walnut', { mount: 'wall', elevation: 20 }),
  P('art-sconce', 'Wall Sconce', DEC, 'art-sconce', 'art-sconce', 14, 12, 26, '#c9a35b', 'light-wood', { mount: 'wall', elevation: 160 }, '#ffe2b0'),
  P('art-curtain', 'Curtains', DEC, 'art-curtain', 'art-curtain', 200, 12, 250, '#cdbfae', 'grey', { mount: 'wall', elevation: 0 }, '#8b664e'),
  P('art-blind', 'Blinds', DEC, 'art-blind', 'art-blind', 120, 5, 140, '#efeeea', 'white', { mount: 'wall', elevation: 80 }),
  P('plant-tall', 'Tall Floor Plant', DEC, 'custom', 'plant-tall', 50, 50, 170, '#4f7a46', 'grey', {}, '#b9ada0'),
  P('plant-medium', 'Indoor Plant', DEC, 'custom', 'plant-medium', 45, 45, 95, '#5b8a4d', 'grey', {}, '#cfc4b4'),
  P('plant-small', 'Small Potted Plant', DEC, 'decor', 'plant-small', 18, 18, 28, '#6a9a58', 'grey', {}, '#e0d4c0'),
  P('vase-bottle', 'Bottle Vase', DEC, 'vase', 'vase-bottle', 14, 14, 38, '#3f6f78', 'grey'),
  P('vase-flowers', 'Flower Vase', DEC, 'vase', 'vase-flowers', 24, 24, 56, '#e8e2d6', 'white', {}, '#e07a8f'),
  P('books', 'Decorative Books', DEC, 'decor', 'books', 24, 18, 12, '#8d3b3b', 'grey', {}, '#2f4a6b'),
  P('candles', 'Candles', DEC, 'decor', 'candles', 16, 16, 16, '#efe8d8', 'white'),
  P('basket', 'Storage Basket', DEC, 'custom', 'basket', 40, 40, 35, '#c9a679', 'light-wood'),
  P('cushion', 'Cushion', DEC, 'decor', 'cushion', 45, 45, 12, '#c47a52', 'grey', {}, '#e9e4da'),
  P('blanket', 'Throw Blanket', DEC, 'decor', 'blanket', 110, 70, 6, '#7d8f9c', 'grey', {}, '#d9d2c4'),

  // ---- electronics
  P('tv-43', '43" TV with Stand', ELE, 'tv-stand', undefined, 100, 28, 83, '#202428', 'black', { screenHeight: 56, standHeight: 27, screenInches: 43 }),
  P('tv-55', '55" TV with Stand', ELE, 'tv-stand', undefined, 128, 30, 98, '#202428', 'black', { screenHeight: 71, standHeight: 27, screenInches: 55 }),
  P('tv-75', '75" TV with Stand', ELE, 'tv-stand', undefined, 166, 34, 123, '#202428', 'black', { screenHeight: 96, standHeight: 27, screenInches: 75 }),
  P('art-tv', 'Wall-Mounted TV (55")', ELE, 'art-tv', 'art-tv', 123, 4, 70, '#15171a', 'black', { mount: 'wall', elevation: 100 }),
  P('soundbar', 'Soundbar', ELE, 'decor', 'soundbar', 90, 10, 7, '#25282c', 'black'),
  P('speaker-bookshelf', 'Bookshelf Speaker', ELE, 'decor', 'speaker-bookshelf', 20, 22, 32, '#2b2d31', 'black', {}, '#b48b68'),
  P('console-game', 'Gaming Console', ELE, 'decor', 'console-game', 30, 25, 8, '#f0f0ee', 'white', {}, '#1d1f23'),
  P('pc-desktop', 'Desktop Computer', ELE, 'decor', 'pc-desktop', 60, 46, 50, '#1d1f23', 'black', {}, '#7fb8ff'),

  // ---- garden & outdoor
  P('bench-garden', 'Garden Bench', GAR, 'garden-chair', 'bench-garden', 150, 55, 85, '#9c7a58', 'walnut', {}, '#6e5740', true),
  P('rug-outdoor', 'Outdoor Rug', GAR, 'rug', undefined, 200, 140, 1, '#8c9a86', 'grey', {}, undefined, true),
  P('lamp-garden', 'Garden Lamp', GAR, 'custom', 'lamp-garden', 25, 25, 90, '#2b2d31', 'black', {}, '#ffe2b0', true),
  P('pergola', 'Pergola', GAR, 'custom', 'pergola', 300, 300, 250, '#e9e6df', 'white', {}, '#9c7a58', true),
  P('grass', 'Grass Patch', GAR, 'rug', 'grass', 200, 200, 3, '#5e9a45', 'grey', {}, undefined, true),
  P('stones', 'Decorative Stones', GAR, 'custom', 'stones', 60, 50, 20, '#9a9791', 'grey', {}, undefined, true),
]
