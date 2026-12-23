# Roomform — instructions for coding agents (Codex and others)

Local project: `C:\Users\Mohammed Abbas\OneDrive\Desktop\Engezhaly\Websites\RoomForm`

Roomform is a React + TypeScript + Vite interior-design studio (2D SVG plan +
React Three Fiber 3D) that runs entirely in the browser and is published to
GitHub Pages. These rules apply to **every** change. `CLAUDE.md` contains the
same rules for Claude Code — keep both files in sync.

## Permanent requirements

1. Always design new features for **both mobile and desktop** (phones 320–430 px,
   tablets, laptops, desktops). At ≤ 820 px the sidebars are bottom sheets
   opened from the bottom toolbar; desktop keeps the three-column layout.
2. Never introduce **mouse-only interactions** without touch equivalents. Use
   Pointer Events, keep `touch-action: none` on canvases, support pinch /
   two-finger gestures for zoom and pan, keep touch targets ≥ 40 px, and do not
   depend on hover or HTML5 drag-and-drop alone.
3. All new dialogs must be **responsive custom React dialogs** built from
   `src/ui.tsx` (`Modal`, `ConfirmDialog`, `InputDialog`, `useDialogs()`,
   `Toast`) with focus management, Enter/Escape and backdrop handling.
4. Never use **native browser prompts** (`window.prompt`, `window.confirm`,
   `window.alert`) for application UI.
5. **Preserve existing LocalStorage data and saved designs.** Never clear or
   overwrite `roomform-studio` / `roomform-project`; add new fields as optional
   with defaults in `normalizeProject` / `normalizeStudio`; back up unreadable
   data instead of resetting; imports add copies and never replace rooms.
6. Maintain **centimeter-accurate 2D/3D geometry** (1 plan unit = 1 cm, 3D
   metres = cm / 100). Route all placement through `src/geometry.ts`.
7. Keep **furniture manipulation consistent across devices**. On mobile, selecting
   furniture starts in Move mode; resize handles appear only in Resize mode so
   small objects remain easy to drag. Keep Move, Resize, exact dimensions,
   Rotate, Duplicate and Delete accessible without covering the plan. Preserve
   desktop corner handles and keep Undo/Redo visible in the mobile toolbar.
8. Ensure new features **work on GitHub Pages** (built with base `/roomform/`,
   live at https://mohammed-hossam11.github.io/roomform/).
9. Avoid breaking **GitHub Pages asset paths**: no absolute `/…` asset URLs, no
   `localhost`, no client-side routes without a Pages fallback.
10. Keep the application **lightweight and responsive** (procedural assets,
    reduced render cost on touch devices, no per-frame React state updates).
11. **Preserve existing functionality** unless explicitly asked otherwise.
12. Do not introduce **paid APIs, services or dependencies** without approval;
    there is no backend and designs do not sync between devices.

## Workflow

- Develop with `npm run dev` (http://127.0.0.1:5173/).
- Static check: `npx tsc --noEmit -p tsconfig.json`. The owner tests manually;
  do not run browser automation or builds unless asked.
- For relevant changes, verify touch drag, deliberate resize, undo/redo, pinch,
  pan, dialogs and 3D at phone/tablet sizes as well as desktop. Use isolated
  browser storage during automation; never clear the owner's saved rooms.
- Deployment is automatic via `.github/workflows/deploy.yml` on pushes to
  `main` (see "Publishing every change" below).

## Publishing every change (permanent rule)

**After completing ANY future code change, automatically commit and push all
intended project changes to GitHub's `main` branch without asking again.**
Repository: https://github.com/Mohammed-Hossam11/roomform (remote `origin`).
Pushing to `main` deploys https://mohammed-hossam11.github.io/roomform/ via
`.github/workflows/deploy.yml`.

- Commit only intended project files (never `node_modules/`, `dist/`, secrets,
  `.env*`, or local settings — `.gitignore` covers these). Use a clear commit
  message describing the change.
- Before pushing, `git fetch origin` and integrate remote changes with a normal
  (non-destructive) pull/rebase if needed. **Never force-push, never rewrite
  published history, never overwrite remote changes.**
- If the push fails or the remote has diverged in a way that cannot be merged
  cleanly, stop and report the problem instead of forcing anything.
- Every pushed update must work on both desktop and mobile, keep the GitHub
  Pages base path `/roomform/` working, and must never delete or reset saved
  room data in LocalStorage.
- Report the commit hash and whether the deployment could be verified.

## RoomForm Draft (keep in sync with CLAUDE.md "Key files")

`Draft.tsx` (shell) + `draft/` + `draft.css` (RoomForm Draft v2, a parametric CAD sketcher for laser readings:
documents live in `roomform-drafts-v2` (v1 `roomform-drafts-v1` is read once for migration and never written),
never in `roomform-studio`. `draft/model.ts` = entities in cm + confirmed values as integer mm (`parseMm`/`formatMm`),
`ops.ts` = pure edits (setMeasurement, setDim moves only the non-fixed object, openings, cutouts, rectilinear `slideEdge`),
`edit.ts` = split/offset/fillet/chamfer/join/convert, `geom.ts` = snapping/hit-testing, `Canvas.tsx` = pointer/Pencil
gestures, `Keypad.tsx` = floating dark keypad, `dimsLayout.ts` = dimension labels, `exporter.ts`/`ExportPanel.tsx` =
SVG/PNG/PDF-print/DXF/JSON, `convert.ts` + `GenerateRoom.tsx` = reviewed Draft-to-3D conversion with polygon geometry, wall-relative openings and object mapping,
`WardrobeViews.tsx`. Never touch `wardrobe.ts` from Draft; pointer events only; palm touches ignored while the pen is down).


## Phase 3 geometry and model export

- `roomBoundary.ts` defines the finished interior outline in centimeters and wall joins outside it.
  `roomSurfaces.ts` partitions walls around openings. `PlanArt.tsx`, `geometry.ts` and
  `Polygon3D.tsx` consume that boundary. Rooms saved without a boundary keep their
  rectangular wall behavior. Change a generated outline in Draft and generate a new room.
- Draft works with the existing v2 storage key. Phase 3 fields are optional. Studio
  recovery writes a backup before it saves a partially recovered studio.
- GLB, glTF, USDZ and OBJ/MTL export use the same model geometry as the editor.
  Model units are meters. OBJ carries material colors. GLB and glTF are the preferred
  formats for full materials. USDZ uses Quick Look compatibility mode. The Quick Look
  link requires validation on physical Apple devices. Editor door animation stays in RoomForm.
  Use project JSON for editable room data. STL requires a separate watertight-mesh workflow.
- `npm test` runs geometry and regression tests. With Playwright installed and a
  production preview running at `http://127.0.0.1:4173/roomform/`, run
  `npx tsx tests/phase3.browser.mjs`. Install Playwright separately for a clean checkout
  with `npm install --no-save playwright` and install Chromium and WebKit binaries.
  The browser test uses isolated contexts and writes screenshots and sample exports
  to ignored paths. Set `ROOMFORM_WEBKIT_EXECUTABLE` to use an existing WebKit binary.


## Phase 4: drafting, construction stages and walkthrough

- `draft/smart.ts` (Smart Draw) turns strokes into editable polygons. Uncertain strokes stay as freehand
  annotations; never force geometry. `draft/survey.ts` (Quick Measure) applies room-wall readings with
  confirmed lengths held fixed; a confirmed reading is only cleared through the explicit unlock action.
- The Draft toolbar is Select, Smart Draw, Line, Shapes, Door, Window, Measure, Text, More (`draft/tools.ts`).
  New tools go in Shapes or a More group, not the primary row.
- `appearance.surface` (`brick`, `block`, `cement`, `paint`; absent = finished) is render-only: it must never
  change geometry or furniture. `surfaces.ts` holds the procedural textures and world-space UVs.
  `Furniture.structural` marks columns and internal walls that stay visible while unfinished.
- `walk.ts` is the pure Inside Room collision model (walls as segments, open doors as gaps). The joystick
  shows on coarse pointers only; desktop uses WASD / arrows.
- Browser tests: build, then `npx vite preview --base /roomform/ --port 4173` (in Git Bash prefix
  `MSYS_NO_PATHCONV=1`), then run `tests/phase3.browser.mjs`, `tests/phase4.browser.mjs` and
  `tests/draft-ipad.browser.mjs` with `npx tsx`. The Phase 4 screenshots need `ffmpeg` on PATH.


## Phase 4.1: multi-room apartments

- One Project per apartment: `room.spaces` (`apartment/types.ts`), `room.wallThickness`, `appearance.spaces`,
  `Furniture.outline`; all optional. An apartment has no `room.boundary`; openings use a space's `wallIds`.
- Walls are derived, never saved: `apartment/walls.ts` `planWalls` is the single source for 2D, 3D, collision
  and export, so a shared wall exists once. It is centred on the drawn line; external walls go outward.
- `apartment/detect.ts` finds rooms in a Draft; `draft/convert.ts` `planApartment` converts them. Never drop a
  detected room silently: list it and block "Entire floor plan" until it is fixed or explicitly excluded.
- Test both ways of drawing a neighbouring room (closed loop, and open stroke ending on the first room).
  Browser acceptance: `npx tsx tests/apartment.browser.mjs central <webkit|chromium> <landscape|portrait> <loop|openstroke>`.
- Windows WebKit captures the immersive (position:fixed) 3D stage as blank; Chromium renders it. Unconfirmed on iPad.
