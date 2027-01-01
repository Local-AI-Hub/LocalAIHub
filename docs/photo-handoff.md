# Handing off a photo

Save the Hub project and retain its media and linked projects. The project menu writes a separate copy of the current working revision. Choose an unused local filename. Cancel during export to discard the partial copy. The editor runs one handoff at a time.

## Layered PSD and PSB in 8-bit mode

Both formats contain an 8-bit RGB composite with transparency and individual pixel layers on the **source canvas**, before the final crop, image size, canvas size and delivery resize. The source is the bottom layer. Layer names, stacking order, visibility, opacity and normal, multiply, screen, overlay, darken and lighten modes are carried over. Pixel layers can be moved, painted and reordered. A locked layer gets transparency protection only.

Text, shapes, paths used as masks, transforms, filters and linked documents are rasterized. A clipping chain becomes one layer with the base layer's name. Hidden clips are omitted. Visible isolated groups preserve nesting up to six levels, opacity, supported blend modes and simple raster masks. Organizational groups expand. Groups with filters and other complex styles bake to plates. Stack adjustments and source-atop operations become clipping plates. A reader that recomputes these against a different base can differ from the embedded composite. Check the result before sending. These files do not contain editable fonts, vectors, adjustment controls, external links or Hub history. Layered import supports OpenRaster and supported 8-bit and 16-bit RGB raster structures in PSD and PSB. Review import warnings for unsupported Photoshop features.

Transparent margins are trimmed. Channel data is uncompressed. PSD has a 2 GiB ceiling and PSB has an 8 GiB export budget. Allow space for both the destination and a temporary copy of layer channels plus decoded images. Dense full-canvas layers can reach the budget before the layer count limit.

## 16-bit RGB documents

Enable **16-bit RGB document** under Export, then select separate working and output spaces. MCP uses `recipe.depth16` with `working` and `output` set to `srgb`, `linear` (linear sRGB) or `p3` (Display P3). Untagged RGB uses sRGB. Embedded RGB matrix profiles with sampled or parametric curves are converted through D50 XYZ. LUT profiles and non-RGB profiles require prior conversion. Out-of-gamut values clip to the SDR range. The preview converts the working composite to sRGB for display.

Use raster layers with affine placement, high-depth linked projects, adjustment layers, clipping, filters, masks and styles. Group adjacent layers and choose **Isolate group for effects**. Wrap a group or choose its parent. Each isolated level has independent opacity, blend, filters, masks and styles. MCP sets `parentId` on a `groupEffects` entry to another group UUID. Use up to six levels and keep clipping chains together. Deep layer and filter masks use 16-bit coverage and can read 16-bit grayscale PNG mattes. Painted selection strokes, saved selection channels and repair stencils can still have 8-bit coverage. Large deep composites use full image planes with memory checks and tiled blending. Previews can reuse nested and high-depth group and stack checkpoints.

PNG and TIFF carry the selected output ICC profile. EXR requires linear sRGB and stores normalized, untagged SDR float samples. OpenRaster exchanges tagged 16-bit working-space PNG plates on the original canvas. Simple isolated stacks reopen as linked documents. Masks, links, styles and filtered groups bake to pixels. Preserve the native project for full editability. Perspective and mesh warps and local clone, heal, spot and patch repair operate on high-depth pixels. Image masks and tonal controls run in native coordinates before placement. Filter masks and outlines use canvas coordinates. To include editable text and drawing, enable drawing plates (depth16.drawingPlates). These plates rasterize at 8 bits before working-space conversion. Edge refinement and spill correction now run directly on deep RGB. Enable depth16.aiPlate to send an 8-bit sRGB crop to the configured local inpainting tool. The resulting named 8-bit repair plate remains separate. Inference quality depends on that tool and its active model.

For JPEG or WebP enable depth16.deliveryCopy and select the delivery format. The renderer converts a separate full-depth render to sRGB before the final 8-bit encode. JPEG uses white behind transparency. WebP uses lossy color compression with alpha. Use PNG, TIFF or supported EXR to retain high precision. The working profile and source layers stay intact.

For layered PSD or PSB delivery, explicitly enable depth16.photoshop16 under Export. The file carries the working ICC profile and 16-bit raster layers. Untransformed native-size image layers with simple raster mattes preserve separate color, alpha and 16-bit user mask channels. Typography, transformed or combined masks, links, effects and complex composites can bake into plates. Keep the project to revise those controls. The 16-bit document never opts into the master fallback.

## TIFF and EXR from legacy 8-bit documents

TIFF stores unsigned 16-bit RGBA. EXR stores 32-bit float RGBA derived from normalized 16-bit SDR samples. Values follow the working image's display encoding. This does not recover clipped highlights or produce scene-linear HDR. These copies omit the original ICC profile and camera metadata. Use an RGB source already in sRGB.

The strict path decodes to RGBA64, applies effects in 128-row bands, then crops, scales and pads at high depth. It supports full-frame, native-size, untransformed image layers, opacity, blend modes, levels, curves, adjustments, masks and pointwise stack filters. Mask coverage and imported matte values are 8-bit. A low-depth source retains its original precision limits. Editor previews, normal exports and the Photoshop writer remain 8-bit.

Text, drawing, links, clipping, adjustment layers, image placement, edge refinement, matte filter masks, softening and conversions through the Windows profile renderer require the 8-bit path. Strict export stops in that case. Allowing fallback renders the edited document to an 8-bit PNG first. The result message reports the path used. The master includes final crop, image and canvas sizing and delivery dimensions.

## Limits and automation

Documents allow 256 layers above the source, 32,000 drawing points, 16,384 pixels per side and 50,331,648 total pixels. Repair operations retain their separate 32-megapixel budget. Mask brush and repair stroke limits are independent. History keeps up to 32 snapshots per direction with an approximate 8-million-character budget per stack and at least one available snapshot. The compositor bounds linked depth, cumulative active canvas area and cached link bytes. It still holds full canvas buffers in memory.

Use `hub_editor_update` with the current projectId and revision and action `exportPsd`, `exportPsb`, `exportTiff` or `exportExr`. The call returns filePath, revision and note. The master actions default to strict precision. Set allow8Bit to true only when a fallback is acceptable. Run `node scripts/verify-photo-handoff.js` for the offline service and file checks.

## Opening PSD and PSB

Choose **Open layered ORA, PSD or PSB** or supply a local filePath to `hub_editor_create` with type `photoEditor`. The importer makes new PNG assets and leaves the original document untouched. For 16-bit RGB it accepts a restricted subset of in-bounds raster layers with supported matrix ICC profiles and raw, RLE or ZIP channels without prediction. Unsupported deep structures require prior conversion. Raster user masks retain their precision and remain editable as PNG mattes. Masks align to the layer bounds or group canvas. Disabled masks are omitted with a warning. The file limit is 512 MiB. The following fallback rules apply to 8-bit import only.

It accepts RGB 8-bit documents through 512 MiB, 50.3 MP, 256 records and 200 MP of combined layer and mask area. It supports raw, PackBits RLE and ZIP without prediction. In-bounds pixel layers retain names, visibility, opacity, supported blend modes and ordinary grayscale layer masks. A disabled mask is omitted with a warning.

Check `importWarnings`. Unsupported structures such as clipping chains, text, smart objects, advanced masks or unknown blend descriptors can cause the entire document to open as its merged compatibility image. An absent or unreadable merged image can prevent import. Unsupported, hidden and pass-through groups can be refused. The 8-bit writer tags sRGB. The reader refuses unrecognized 8-bit profiles. The deep path retains supported working profiles and reports conversion for other supported matrix profiles. Save a native project for subsequent edits. This is a bounded raster import, with no guarantee of native Photoshop round-trip fidelity.

## Composite previews

Advanced composites blend in strips of up to 1 MiB. Preview checkpoints store bounded copies of the stack below independent layer boundaries, with a shared limit of 256 MiB or a tenth of free RAM, whichever is smaller. Editing a late layer can reuse the lower stack. Changes to linked project revisions and media stamps invalidate dependent previews. MCP photo preview reports `reusedPlates`, including the source. Full-resolution layer rasterization, filters and group buffers still require memory. Large composites check free memory and temporary disk space. Final delivery bypasses the preview snapshots.

Run `node scripts/verify-photoshop-import.js` and `node scripts/verify-photo-tiles.js` for generated document fixtures and repeated full-resolution edits. The latter compares PNG bytes with uncached composition on 4K and 24 MP stacks of adjustment layers.

## Interactive preview behavior

During longer UI renders the canvas may show a labeled partial stack sampled at a maximum 640 pixels. Upper layers can be missing in this intermediate view. The completed preview uses the full stack and a display thumbnail. The snapshot budget is shared by 8-bit and 16-bit previews. Snapshots store immutable planes in strips. Oversize planes skip caching. Earlier edits can invalidate the entire remaining prefix. Linked dependencies are conservative. Edits cancel obsolete jobs at process, layer or tile boundaries. A running CPU filter may finish before cancellation.

Use hub_editor_preview with projectId, revision and asyncPreview true to start or poll a photo preview. Running results may report completed and total stack entries. Completed results are consumed on retrieval and expire after one minute. Use cancelPreview true to cancel. Up to four async requests can be retained. Synchronous previews remain available. Export reads original assets.

Run scripts/verify-editor-ij.js for pixels, cache invalidation and portable history, scripts/verify-editor-windows.js for decoded playhead windows and sample positions, and scripts/benchmark-editor-ij.js with the archived neutral fixture directory for scale comparisons.

## Artboards and layer comps

Use **Export all variants + manifest** or hub_editor_update action exportVariants. A new folder in editor-assets/exchange contains numbered deliveries using the current export settings and a variants.json manifest with names, crops and layer states. Rendering runs serially against the requested revision. The original document stays unchanged.

PSD and PSB store Hub variant states in a private resource for one-to-one layer exports. Reopening checks layer names and order before remapping states to new IDs. Native Photoshop layer comps and artboard objects are unsupported. Other applications may discard private resources. Use the native project package for the full editable recipe, links and media. Export variants separately when a clipping chain would combine layers.
