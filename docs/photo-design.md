# Photo design controls

- Choose Shapes → Path or press P. Click for a corner or drag to set tangent handles. Finish open or close the path. Layers also offers a starter pen path and gradient. With Select active, drag cyan anchors and white handles. Split divides the next segment with de Casteljau subdivision. Reset handles separates coincident handles.
- Rectangles, ellipses and closed paths can use solid, linear or radial fills. Drag the gold endpoints to position the gradient. Edit the color, position and opacity of up to 16 ordered stops. A radial gradient uses the first handle as its center and the second to set its radius.
- On an image layer choose Perspective or Mesh. Grid points are constrained to the layer frame. Perspective uses an inverse projective transform. Mesh uses two affine triangles per cell with independently selectable rows and columns from three to nine. Changing grid size resets the vertices. Move or enlarge the layer frame to change its outer bounds. Folded cells are rejected.
- Brush settings in Layers apply to new strokes. Save width, opacity, spacing, hardness, flow and pressure mode as a named preset. Width is relative to the image width and spacing is relative to the brush diameter. Flow accumulates within a stroke. Layer opacity applies once. Size and opacity dynamics use stored pen samples. Mouse strokes use full pressure. The moving guide is approximate while painting. Finished brush marks use the renderer.
- On a text layer choose a glyph, adjust kerning before it, or insert a character from the Windows font. Positive baseline shift raises the text. Tracking applies across the line. Text on path starts with a new curve or copies a path's geometry. The copy remains independently editable. Path text uses one line, runs from the selected offset in the chosen direction, and omits characters beyond the path. Missing fonts fall back to Segoe UI. Per-character drawing does not provide full OpenType shaping or alternate glyph selection.
- Drawing and text rasterize into 8-bit plates. Image mesh and perspective warps also support native deep pixels. Keep the Hub project for editable controls. Strict TIFF and EXR export rejects unsupported edits unless 8-bit fallback is explicitly allowed.

## Agent access

Use hub_editor_update with edit or batch patchLayer. All coordinates below are normalized to the local two-corner frame. The frame itself uses normalized canvas coordinates.

- shape path and text on path use path.nodes with anchor, incoming and outgoing pairs. Use closed for loops. Text accepts path.offset (0–1), path.reverse, kerning (pixel array), tracking and baseline (pixels).
- fill is a hex color or an object with type linear or radial, from, to and stops. Stops use at, color and opacity. noStroke hides the outline.
- Image warp uses mode perspective or mesh and row-major points (4 for perspective, 9–81 for mesh). Supply warp.columns for a rectangular mesh.
- A brush layer accepts brush with spacing (0.05–2), hardness (0–1), flow (0.01–1), pressure (off, size, opacity or both), plus optional pressures matching the drawing points. For hub_editor_presets use type brush and include width and opacity in the brush settings.
- hub_editor_glyphs accepts font and an optional offset. It returns up to 96 Unicode code points, total and missing.

Run node scripts/verify-photo-design.js for the offline checks.

## Everyday layer finishing

Use **Mask and tone** on the source, placed pictures, links, text, drawings and adjustments. Image masks follow the placed picture in native coordinates. Other masks and filter masks use the canvas. Draw selections in replace, add, subtract or intersect mode. Expand or contract up to 64 pixels, feather boundaries, paint or erase and apply the result as a mask. Edit a mask as a selection to revise it. Layer styles use the masked silhouette. Reduce fill opacity independently to keep the outside outline, glow or shadow. Adjustment layers change existing color and support masks and blending. Put styles on drawable layers or their group.

Existing groups remain organizational. Select adjacent layers, group them and choose **Isolate group for effects** to composite the members together before applying group tone, masks, filters, styles, blend and opacity. Keep clipping chains within the group. Isolated adjustments see only members below them. Unlock members before editing group effects. Isolate up to six nested levels. Native 16-bit documents support isolated groups, styles and neighborhood filters. Legacy strict master conversion can decline those edits. OpenRaster preserves simple isolated stacks and bakes styled groups. Keep the native project for revisions.

**Composite layers and filters** includes shadows, highlights, channel balance, hue, vibrance, sharpening, local contrast and edge-aware denoise. Radius uses canvas pixels. For sharpening and local contrast, increasing threshold suppresses weaker detail. For denoise it permits smoothing stronger variations. Use a small radius for fine detail and a wider radius for local contrast. Inspect the final pixels at intended size.

Text supports bold, italic, underline, strikeout, paragraph spacing and one case-sensitive highlight token per layer. Matches use a separate color and optional added bold or italic. Clear the highlight for path lettering, tracking or manual kerning. The highlight operates within each rendered line.

MCP uses `hub_editor_update` with the current revision and recipe. Supply `effects` on a stroke, `sourceEffects` on the recipe, or `groupEffects` keyed by group UUID with optional opacity and filters. An example effect object follows.

```json
{"blend":"soft-light","fillOpacity":0.85,"mask":{"shape":"all","combine":[{"op":"subtract","selection":{"shape":"ellipse","points":[[0.3,0.3],[0.7,0.7]],"feather":0.02}}]},"shadow":{"color":"#111827","radius":8,"x":4,"y":6,"opacity":0.6}}
```

Use `node scripts/verify-photo-daily.js` for neutral pixel, history, shared document and portable package checks.

## Artboards and layer comps

Open **Artboards, layer comps and authoring**. Save a crop as an artboard, capture visibility and opacity as a layer comp, or store both together. These named views share one canvas and one editable stack. They do not create independent transforms or style copies. Applying a view participates in history. **Export variant** renders one directly using current delivery settings. Recapture a comp after removing a referenced layer. New layers keep their current state.

MCP recipes accept up to 32 variants. Each takes a name, optional normalized crop and optional layers array of id, hidden and opacity. Pass a zero-based variant to hub_editor_export with a separate requestId per export.

## Authoring and retouch

- On a text layer enable OpenType for Windows shaping with optional kerning, standard ligatures, small caps and tabular numerals. Font support varies. Up to 64 sorted runs use UTF-16 start and exclusive end, color, scale, bold, italic and underline. Clear manual spacing, path text, emphasis, paragraph spacing, outline and shadow first. Keep the font installed on the receiving PC.
- On a brush layer edit round or square tip, angle and aspect. Mixer combines paint with underlying pixels. Smudge samples in the overall direction from first to last stroke point. These editable pickup strokes do not simulate a bristle reservoir or follow a changing path tangent. Use short strokes for bends.
- Blend If gates the current or underlying luminance with low, high and softness. It sees the backdrop inside the current isolated group. Bevel uses alpha gradients and signed depth. Overlay interpolates two colors across the canvas. Set both to one color for a solid overlay. Styles bake into interchange plates. Destination-dependent blends can differ when other applications recomposite exported layers.
- Add **Frequency separation** to a layer or adjustment. Radius sets the split, texture gain controls the signed detail band, and low exposure and smoothing affect the low band. Neutral gain 1, exposure 0 and smoothing 0 recombine the original. Low-pass and high-pass filters are also available separately. Dodge and burn work through the same filter masks. Radial lens correction samples premultiplied pixels around the center and can expose transparent borders. It does not load lens profiles.
- With a color selection, click a point for a connected area. Entering a color restores a global match. Apply the mask and choose fine strand confidence for hair or semitransparent edges. This weights foreground and background estimates by local color separation and residual error. Poor contrast and busy backgrounds still need manual masking.
