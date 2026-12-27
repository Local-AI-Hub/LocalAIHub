# Static asset refinement in 0.71.0

## Studio and agent access

Choose an image in Studio's generation panel. Keep TripoSR and vertex colors selected and optionally enable **Bake 1K TripoSR color texture**. The default remains vertex color. The same option is available in Image to 3D and its batch pipeline node. A subsequent cleanup should preserve the material. Choosing a solid replacement intentionally discards the original material on the new copy.

For hub_studio_generation use these requests with local absolute paths.

- **generate** takes filePath, mode (lowVram or cpu), resolution (96 is a useful starting point), reconstruction.engine set to triposr and optional bake set to true. The field is available only while generating the asset. A previously exported mesh alone cannot reconstruct it.
- **inspect** takes filePath for a static GLB or glTF. It reports topology and UV issues without saving a new copy. Geometric counts group coincident positions on a diagnostic copy, so intentionally touching components may be counted together.
- **cleanup** accepts the original static file or a saved rawPath or texturedPath. It always creates a separate result. Animated, skinned and morph-target models are excluded from these static operations.
- **status** with jobId reports progress, warnings and results. Use **cancel** while running. **refinements** lists completed Studio records newest first, 25 at a time using offset. Reopen one with status and its id. **import** takes jobId, projectId and revision. Omit variant for the finished mesh or choose raw, textured, high, geometry, photo or detail when available.
- Raw is the original before processing. Multi-file glTFs are bundled with their dependencies. Textured is the baked surface before geometry cleanup. Prop is the processed copy. The JSON record stores settings, input and output hashes, timings and warnings. Keep the Outputs directory intact. Saved records are checked against their files on reopening. Pipeline artifacts follow pipeline run retention.

## Bake limits and verification

The worker temporarily saves the field planes from reconstruction. Blender unwraps the raw triangles before normalization. Import reverses the glTF axis conversion, then division by 0.87 restores field units. Sampling uses covered pixel centers in batches of at most 8,192 and converts linear RGB to sRGB. Nearest covered texels fill up to five gutter pixels. A conflicting overlap gets one retry with smaller charts. The bake is limited to 200,000 triangles and 64 million bounding-box candidate pixels. Unavailable bakes produce a warning and fall back to vertex colors when the underlying generation and cleanup can still complete. Cancellation stops work instead.

Both baked GLBs are checked for UV coordinates, embedded 1K PNG, neutral base factor and absence of vertex color multiplication. These are inferred colors and may contain shadows or invented rear detail. Unwrapping adds seam vertices. Compare triangle corners before cleanup to isolate texture changes. Simplification and other changes to geometry can stretch the mapping.

Run scripts/verify-field-atlas.py using the TripoSR environment. Run scripts/verify-studio-generation.js with Blender and scripts/verify-studio-pipelines.js with HUB_GENERATION_TEST_HOME, HUB_GENERATION_TEST_IMAGE (transparent synthetic fixture) and HUB_TEST_BAKE=1 for the optional integration test. Worker peak RAM and PyTorch CUDA reservations exclude other processes and driver overhead.

## Optional surface stages C through E

In Studio choose a generated or imported static prop. Open **Refine surface**. In Pipelines the same controls belong to Image to 3D, Batch Image to 3D and Mesh Cleanup. Keep the ordinary cleanup ratio at 1 so simplification happens only after the high copy is retained. Original files, high mesh, prior texture and intermediate results remain separate. Surface maps run on CPU using the managed TripoSR Python environment (NumPy, Pillow, SciPy). Geometry transfer uses local headless Blender and Cycles CPU. No new model is required.

For hub_studio_generation, supply refine on generate or cleanup. For pipeline nodes place the same fields directly in the node configuration. Defaults leave all stages off.

```json
{
  "action": "generate",
  "filePath": "<absolute local image path>",
  "mode": "lowVram",
  "resolution": 96,
  "refine": {
    "project": true,
    "target": 8000,
    "quads": true,
    "transfer": true,
    "preset": "plastic",
    "delight": 0.4
  }
}
```

- **C** uses project on a TripoSR image to request the field bake and reuse its atlas. To project onto an existing textured GLB, use cleanup with views. An explicit list replaces the automatic input view, so include the front again if needed. Use one to six distinct photos. Batch jobs project each input independently. A view has filePath and yaw in degrees. Optional pitch, zoom (0.5–2), dx and dy (±0.5 crop widths/heights, right and down), isolation, threshold and single adjust camera and mask. In Blender coordinates zero looks from +X, 90 from +Y. Fit is orthographic using object bounds and the foreground crop. It does not solve arbitrary camera poses or lens distortion. Check directions manually on symmetric objects. Scores below 0.58 are skipped and those below 0.78 warn. If no usable view remains the job stops. Silhouette agreement cannot promise feature alignment.
- Projection uses EXIF-oriented full-resolution RGB with a bounded foreground mask. Records include original size, orientation, thumbnail dimensions, crop, 435-pixel fit, integer offsets inside the 512-pixel canvas and fitted camera. A depth buffer, angle weights and distance from the mask boundary control blending. Unseen areas retain the previous base color. Coverage measures the share of occupied texels receiving a contribution.
- **D** sets one triangle target per copy (64–200,000, or 0 for no reduction). Run additional targets from the high copy for more LODs. Reduction prioritizes boundary, sharp and material edges. Connectivity, boundary groups, Euler characteristic and maximum high-vertex deviation are checked before export. These checks cannot guarantee exact silhouettes or rule out every intersection. Input limit 300,000 triangles. Optional quads pairs compatible neighboring triangles for a geometry OBJ. GLB remains triangular. This is not an animation edge-flow solver.
- Transfer unwraps a fresh 1K atlas on up to 100,000 low faces. Blender projects opaque high-mesh color and tangent normals onto it. Inspect recesses, thin surfaces and small detached parts for ray misses. The high copy retains the original material. Other maps are not transferred. Without transfer the reducer keeps existing UVs and materials.
- **E** selects none, matte, plastic, ceramic, wood or metal. Optional delight ranges from 0 to 1. A low-frequency object-space luminance estimate raises dark areas by up to 34%. It can brighten dark pigment. Roughness and metallic are uniform estimates. AO uses 12 visibility directions. BaseColor is sRGB. Roughness, Metallic, AO, Normal and packed ORM (R occlusion, G roughness, B metallic) are data maps. An existing tangent map is reused, otherwise the normal is flat with a warning. These are artist starting values, not measured materials.
- C and E require one opaque, untinted, non-repeating UV surface on a square 128–2048 base-color texture, up to 200,000 triangles. For vertex-only sources, use transfer before E. For complex materials, first prepare a single atlas with transfer and project onto that saved copy in a separate job.
- Status includes stages with elapsed seconds, worker peak working set in MiB on Windows, GLB bytes, triangle counts, diagnostics and warnings. These are process measurements, not total system memory. Import variants high, geometry, photo and detail select retained stages. Omit variant for the finished copy. Sidecar file sizes and hashes are in refinement.artifacts. The pipeline report uses the same records.

### Source checks

Use managed Python with scripts/verify-surface.py for known camera, EXIF, mask, visibility, fallback and map checks. Run Blender headless with scripts/verify-lod.py for an open corrugated panel and selected-to-active transfer. HUB_TEST_REFINEMENT=1 in addition to HUB_TEST_BAKE=1 enables the combined pipeline check on a resolution-96 synthetic bottle.

## Optional calibrated geometry fit (F)

Use **Fit geometry to calibrated silhouettes** in Studio, Image to 3D or Mesh Cleanup. Batch inputs remain independent. This fit needs two to six known orthographic views of one static subject. Use a shared rotation center at the high mesh bounds center. Include a side view. Measure the horizontal frame width in units of the longest original mesh dimension. For example, a 2.9 m frame and a 2 m object give 1.45. Keep the background margin. With geometry enabled, shifts are fractions of the full frame, zoom is relative to the shared scale, and pitch is elevation in degrees. The worker does not estimate cameras, perspective, symmetry or depth from photographs.

Example for the refine object on generate or cleanup, or the equivalent node fields

```json
{
  "geometry": true,
  "frameSpan": 1.45,
  "views": [
    {"filePath": "<front>", "yaw": 0, "pitch": 9.65},
    {"filePath": "<right>", "yaw": 90},
    {"filePath": "<rear>", "yaw": 180}
  ],
  "project": true
}
```

With geometry enabled, omit project to fit without recoloring. Geometry alone works with vertex colors. Color projection still requires a suitable atlas. The order is high copy, geometry, optional projection, detail transfer and material maps. The field atlas stays attached through unchanged UV coordinates. New LODs bake from the corrected high surface. Saved records include geometryPath, candidate IoUs, the calibrated frame and any reason for retaining the prior.

The solver compares the original, half and full bounded axis scaling about the common center. It weights silhouette constraints by initial overlap. It accepts only an average gain above 0.008, no individual loss over 0.003 and minimum fitted IoU above 0.55 at 192 pixels. Use near-level views within 35 degrees and include two directions separated by roughly 57 to 123 degrees. Clipping, poor overlap, insufficient angles or no gain retain the geometry. Failed image decoding or invalid masks can still stop the job. A fit cannot create missing holes, fix a false cavity, remove invented detail or guarantee agreement on unseen views. Positive scaling preserves thin parts and connectivity but changes thickness. Normals use the inverse transpose. The fit skips transformed, multi-primitive, tangent-bearing or normal-mapped assets and meshes over 200,000 triangles. Rigged, animated and morph assets remain excluded.

## Transfer diagnostics (D1)

The Blender worker probes opaque white separately from pigment. It measures coverage before and after five pixels of extension and rejects unresolved holes or over 1% raw misses after bounded cage retries. The initial cage depends on measured deviation. The maximum remains 2.5% of span with rays limited to 2.4 times the extrusion. A negative tangent Z can indicate another wall or a normal facing away from the low surface. It is reported without flipping or clamping.

A direct single-image square base color atlas of 128 to 2048 pixels with one UV layer gets temporary padding in unoccupied bilinear footprints. The nearest occupied surface point supplies color. Occupied black pixels remain valid. Close surfaces can still borrow the wrong color. Complex material graphs do not get this padding. The low UV layout retries smaller charts on detected overlap.

Run scripts/verify-geometry.py and scripts/verify-surface.py with managed Python. Run scripts/verify-transfer-gaps.py and scripts/verify-lod.py with headless Blender. Set HUB_GEOMETRY_FIXTURE to a private geometry worker JSON with source, photos and frameSpan for the focused scripts/verify-studio-pipelines.js branch, with HUB_GENERATION_TEST_HOME configured.
