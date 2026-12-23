export type Tool = 'smart' | 'select' | 'line' | 'poly' | 'rect' | 'circle' | 'measure' | 'pan' | 'door' | 'window' | 'eraser' | 'text' | 'free' | 'trim' | 'extend' | 'split' | 'offset' | 'fillet' | 'chamfer' | 'join' | 'arc' | 'angle' | 'dimension' | 'constraint' | 'rotate'
export const TOOL_LABEL: Record<Tool, string> = {
  smart: 'Smart Draw', arc: 'Arc', angle: 'Angle', dimension: 'Dimension', constraint: 'Constraint', rotate: 'Rotate',
  select: 'Select', line: 'Line', poly: 'Polyline', rect: 'Rectangle', circle: 'Circle', measure: 'Measure', pan: 'Pan',
  door: 'Door', window: 'Window', eraser: 'Eraser', text: 'Text', free: 'Freehand', trim: 'Trim', extend: 'Extend', split: 'Split', offset: 'Offset', fillet: 'Fillet', chamfer: 'Chamfer', join: 'Join',
}
export const TOOL_HINT: Record<Tool, string> = {
  smart: 'Draw walls freehand. Close the loop to make a room.',
  arc: 'Tap the start, a point on the arc, and the end.',
  angle: 'Tap two edges to annotate the angle between them.',
  dimension: 'Choose a dimension type, then tap the geometry.',
  constraint: 'Choose a constraint, then tap the line to change.',
  rotate: 'Select an object and drag its round rotation handle.',
  select: 'Tap an object to select it. Drag to move. Drag empty space to pan.',
  line: 'Drag, or tap two points, to draw a line.',
  poly: 'Tap points one by one. Tap the first point or press Close to finish a shape.',
  rect: 'Drag a corner to the opposite corner, or tap two corners.',
  circle: 'Drag from the centre outwards, or tap centre then edge.',
  measure: 'Tap an object or wall, then another, to measure the distance between them.',
  pan: 'Drag to move the view.',
  door: 'Tap a wall to place a door.',
  window: 'Tap a wall to place a window.',
  eraser: 'Tap an object to delete it (Undo brings it back).',
  text: 'Tap where the note should go.',
  free: 'Sketch freely. Freehand lines are annotations, not measured geometry.',
  trim: 'Tap the part of a line to remove, up to the next crossing line.',
  extend: 'Tap near the end of a line to extend it to the next line.',
  split: 'Tap a wall or line, then type the distance where to split it.',
  offset: 'Tap a shape or line, then type the offset distance.',
  fillet: 'Tap a corner, then type the radius of the round.',
  chamfer: 'Tap a corner, then type the cut distance.',
  join: 'Tap one line, then another that touches it, to join them.',
}
/** Toolbar order. 'shapes' and 'more' open a menu of further tools. */
export const PRIMARY: (Tool | 'shapes' | 'more')[] = ['select', 'smart', 'line', 'shapes', 'door', 'window', 'measure', 'text', 'more']
export const SHAPES: Tool[] = ['rect', 'circle', 'poly', 'arc']
export const MORE_GROUPS: [string, Tool[]][] = [
  ['Drawing', ['free', 'dimension', 'angle']],
  ['Geometry editing', ['split', 'trim', 'extend', 'offset', 'join']],
  ['Transform and constraints', ['rotate', 'constraint', 'fillet', 'chamfer']],
  ['Utilities', ['pan', 'eraser']],
]
export const PICK_TOOLS: Tool[] = ['split', 'offset', 'fillet', 'chamfer', 'join', 'angle', 'constraint']
