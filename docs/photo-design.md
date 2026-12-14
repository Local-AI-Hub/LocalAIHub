# Photo design controls

- Choose Shapes → Path or press P. Click for a corner or drag to set tangent handles. Finish open or close the path. Layers also offers a starter pen path and gradient. With Select active, drag cyan anchors and white handles. Split divides the next segment with de Casteljau subdivision. Reset handles separates coincident handles.
- Rectangles, ellipses and closed paths can use solid, linear or radial fills. Drag the gold endpoints to position the gradient. Edit the color, position and opacity of up to 16 ordered stops. A radial gradient uses the first handle as its center and the second to set its radius.
- On an image layer choose Perspective or Mesh. Grid points are constrained to the layer frame. Perspective uses an inverse projective transform. Mesh uses eight affine triangles on a 3 × 3 grid. Move or enlarge the layer frame to change its outer bounds. Folded cells are rejected.
- Brush settings in Layers apply to new strokes. Save width, opacity, spacing, hardness, flow and pressure mode as a named preset. Width is relative to the image width and spacing is relative to the brush diameter. Flow accumulates within a stroke. Layer opacity applies once. Size and opacity dynamics use stored pen samples. Mouse strokes use full pressure. The moving guide is approximate while painting. Finished brush marks use the renderer.
- On a text layer choose a glyph, adjust kerning before it, or insert a character from the Windows font. Positive baseline shift raises the text. Tracking applies across the line. Text on path starts with a new curve or copies a path's geometry. The copy remains independently editable. Path text uses one line, runs from the selected offset in the chosen direction, and omits characters beyond the path. Missing fonts fall back to Segoe UI. Per-character drawing does not provide full OpenType shaping or alternate glyph selection.
- These drawing operations use the 8-bit renderer. Keep the Hub project for editable controls. Strict TIFF and EXR export rejects unsupported edits unless 8-bit fallback is explicitly allowed.

## Agent access

Use hub_editor_update with edit or batch patchLayer. All coordinates below are normalized to the local two-corner frame. The frame itself uses normalized canvas coordinates.

- shape path and text on path use path.nodes with anchor, incoming and outgoing pairs. Use closed for loops. Text accepts path.offset (0–1), path.reverse, kerning (pixel array), tracking and baseline (pixels).
- fill is a hex color or an object with type linear or radial, from, to and stops. Stops use at, color and opacity. noStroke hides the outline.
- Image warp uses mode perspective or mesh and row-major points (4 or 9).
- A brush layer accepts brush with spacing (0.05–2), hardness (0–1), flow (0.01–1), pressure (off, size, opacity or both), plus optional pressures matching the drawing points. For hub_editor_presets use type brush and include width and opacity in the brush settings.
- hub_editor_glyphs accepts font and an optional offset. It returns up to 96 Unicode code points, total and missing.

Run node scripts/verify-photo-design.js for the offline checks.
