# Studio and Pipelines | Integration assessment

> Historical assessment before the follow-up changes. All eight reproduced Studio findings have since been addressed. See [Studio production](studio-production.md) and [Studio pipelines](studio-pipelines.md) for current behavior.

December 21, 2026. Proposal only. No new nodes, pipeline schema changes or execution changes are included.

## Current boundary

The installed hub_node_types catalog and electron/shared/pipelineSchema.cjs both list 43 types. The Photo Editor accepts an image and the Scene Editor accepts an image or video plus optional captions and outputs video. Neither opens a 3D scene. File Input and File Output can carry generic file references but cannot reconstruct, inspect or render meshes. The current artifact classifier treats unrecognized media as files. Studio writing a result into Pipelines → Outputs does not make the operation available as a connected node.

The existing Studio generation service successfully took a local synthetic image through TripoSR in low-VRAM mode, simplified the result and imported it into an isolated Studio scene. This validates the backend for the proposed workflow. No image-to-mesh pipeline ran.

## First useful workflow

1. Image Input supplies a PNG, JPEG or WebP. Photo Editor can optionally prepare a mask.
2. **Image to 3D** accepts the image. Offer TripoSR, rounded silhouette and brightness relief. Show runtime availability, isolation method, threshold, depth, resolution and memory mode only where supported. Default to the available local engine selected by the user. Never install or download weights as a side effect of running a graph.
3. Send the mesh to **Mesh Output** for a reusable GLB and optionally to **3D Preview** for a still or turntable. The preview can feed existing Image Output, Video Output or Scene Editor. It should not require manually creating a Studio project.
4. Optional **Mesh Cleanup** between generation and output exposes repair, weld, simplification and UV settings. Keep the original and include before/after topology diagnostics.

Use a dedicated reconstruction node. The existing model prompt step has a different input and output contract. Keep engine choice in configuration so additional backends can reuse graphs. Reuse studioGeneration.js, studioReconstruction.js, studioMedia.js, studio_mesh.py, studio_tripo.py and the Blender worker.

## Priorities

| Priority | Proposed operation | Inputs and outputs | Reason |
| --- | --- | --- | --- |
| 1 | Mesh Input, Image to 3D, Mesh Cleanup, Mesh Output | Image or GLB/glTF → mesh, report and optional mask | Covers the requested image conversion and makes existing assets equally usable. |
| 1 | 3D Preview | Mesh or character → still or turntable | Allows visual review and delivery through existing media nodes. |
| 2 | Multi-view Reconstruction and Turntable Reconstruction | Ordered image collection with angles, or video with time range, direction and view count → mesh | Preserve view order and validate one revolution. A collection map over independent images would create separate meshes. |
| 2 | Character Preparation | Mesh → skinned character and deformation report, or existing skinned asset → portable character | Reuse fitting, skeleton families, weights, package variants and facial mappings. Gate warning acceptance per asset. |
| 2 | Studio Scene Input, Review and Render | Saved scene revision or portable scene → reviewed scene → PNG, MP4, sequence, EXR or Blender file | Reuse editor review and resume plus the existing render queue. Give long jobs persistent IDs, progress and cancellation. |
| 3 | Motion extraction and application | Video, audio or embedded motion plus a mapped character → motion data and revised actor or scene | Separate expensive capture from repeatable retargeting, facial timing and rig-specific review. |
| 3 | Scene assembly and physics bake | Scene template, named asset slots and timed actions → new scene revision and warnings | Reuse construction, lighting, camera coverage, grips and simulation. Start with parameterized templates instead of one node per edit. |
| 3 | Render review and delivery | Render set → per-frame findings, flagged frames and optional corrected media | Integrate with existing validation, retry, collection, video and export operations. Bound retries and keep the original render. |

Keep viewport gestures, bone picking, individual keyframe editing and manual landmark placement in Studio. A review node can pause, open a disposable scene with the input already selected, and resume with the reviewed revision. This avoids duplicating the editor in the pipeline canvas.

## Implementation dependencies and acceptance checks

- **Artifacts.** Add a mesh type with a stable file handle, format, units, bounds, materials, rig status and dependency manifest. Preserve GLB as a single file where possible. For glTF, carry buffers and textures together. Introduce separate character, motion, scene and render-set contracts as needed. Allow explicit conversion to a generic file. Avoid passing model bytes as graph JSON.
- **Execution.** Extract a per-run generation operation from the single current job in studioGeneration.js. Never let a later Studio generation replace the pipeline's result handle. Tie cancellation, progress, output ownership and retries to the pipeline run and node IDs. Share a bounded heavy-work queue with interactive rendering and simulation. On a 6 GB GPU, run only one heavy job at a time unless available resources support more.
- **Persistence.** Work on a private copy for every branch. Preserve source projects, retain the last good artifact, and include asset identity, model version, settings, source revision and frame range in cache invalidation. Resume should detect changed dependencies before mixing old and new frames.
- **Parity.** Register ports and validation in pipelineSchema.cjs, readiness in pipelineCapabilities.cjs, execution in pipelineExecutionService.js, storage and output inspection in pipelineArtifactService.js, and controls in PipelineBuilderPanel.jsx. Update wizard and template discovery, MCP node introspection and graph validation together.
- **Release checks.** Build the same graph from the UI schema and through MCP. Exercise cached weights, absent weights, invalid masks, transparent inputs, cancellation, retries, a second concurrent request, an offline restart and a batch of two distinct images. Reopen the GLB independently in Blender and verify dimensions, nonempty geometry, textures and source preservation. Test optional review with both approval and cancellation. Verify the resulting video or still is accepted directly by the existing downstream nodes.
