# Handing off a photo

Save the Hub project and retain its media and linked projects. The project menu writes a separate copy of the current working revision. Choose an unused local filename. Cancel during export to discard the partial copy. The editor runs one handoff at a time.

## Layered PSD and PSB

Both formats contain an 8-bit RGB composite with transparency and individual pixel layers on the **source canvas**, before the final crop, image size, canvas size and delivery resize. The source is the bottom layer. Layer names, stacking order, visibility, opacity and normal, multiply, screen, overlay, darken and lighten modes are carried over. Pixel layers can be moved, painted and reordered. A locked layer gets transparency protection only.

Text, shapes, paths used as masks, transforms, filters and linked documents are rasterized. A clipping chain becomes one layer with the base layer's name. Hidden clips are omitted. Organizational groups are expanded. Stack adjustments and source-atop operations become clipping plates. A reader that recomputes these against a different base can differ from the embedded composite. Check the result before sending. These files do not contain editable fonts, vectors, adjustment controls, external links or Hub history. Import of layered files remains OpenRaster only.

Transparent margins are trimmed. Channel data is uncompressed. PSD has a 2 GiB ceiling and PSB has an 8 GiB export budget. Allow space for both the destination and a temporary copy of layer channels plus decoded images. Dense full-canvas layers can reach the budget before the layer count limit.

## TIFF and EXR

TIFF stores unsigned 16-bit RGBA. EXR stores 32-bit float RGBA derived from normalized 16-bit SDR samples. Values follow the working image's display encoding. This does not recover clipped highlights or produce scene-linear HDR. These copies omit the original ICC profile and camera metadata. Use an RGB source already in sRGB.

The strict path decodes to RGBA64, applies effects in 128-row bands, then crops, scales and pads at high depth. It supports full-frame, native-size, untransformed image layers, opacity, blend modes, levels, curves, adjustments, masks and pointwise stack filters. Mask coverage and imported matte values are 8-bit. A low-depth source retains its original precision limits. Editor previews, normal exports and the Photoshop writer remain 8-bit.

Text, drawing, links, clipping, adjustment layers, image placement, edge refinement, matte filter masks, softening and conversions through the Windows profile renderer require the 8-bit path. Strict export stops in that case. Allowing fallback renders the edited document to an 8-bit PNG first. The result message reports the path used. The master includes final crop, image and canvas sizing and delivery dimensions.

## Limits and automation

Documents allow 256 layers above the source, 32,000 drawing points, 16,384 pixels per side and 50,331,648 total pixels. Repair operations retain their separate 32-megapixel budget. Mask brush and repair stroke limits are independent. History keeps up to 32 snapshots per direction with an approximate 8-million-character budget per stack and at least one available snapshot. The compositor bounds linked depth, cumulative active canvas area and cached link bytes. It still holds full canvas buffers in memory.

Use `hub_editor_update` with the current projectId and revision and action `exportPsd`, `exportPsb`, `exportTiff` or `exportExr`. The call returns filePath, revision and note. The master actions default to strict precision. Set allow8Bit to true only when a fallback is acceptable. Run `node scripts/verify-photo-handoff.js` for the offline service and file checks.
