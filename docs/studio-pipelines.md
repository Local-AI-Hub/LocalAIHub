# 3D Studio in Pipelines

Open Pipelines and choose the **3D Studio** template category. The five starters are **Image to 3D mesh**, **Mesh turntable**, **Review and render a scene**, **Animate a speaking character** and **Falling object**. These are editable graphs. Check local requirements on the relevant node before starting a long run.

## Make a prop from a photo

1. Open **Image to 3D mesh**. Choose a PNG, JPEG or WebP in Image Input. Use a clear silhouette and leave space around the object.
2. In Image to 3D, select the local Python environment. TripoSR needs its cached checkpoint. Use low VRAM with CUDA or select CPU. Start at 96. Rounded and relief use the subject outline or brightness and do not require TripoSR weights. All three need a compatible local environment and Blender. The graph never installs these prerequisites.
3. Choose the mask method. Alpha uses existing transparency, border estimates the background, and subject needs local U2-Net weights. Zero uses the method's default threshold. Increase thickness for deeper relief. Connect the mask to Image Output to inspect it.
4. Adjust Mesh Cleanup as needed. A ratio of 0.5 targets half the faces. Set the maximum hole edge count or smoothing passes to zero to skip that operation. UV generation is optional. Retain a second branch from the original mesh for comparison.
5. Run the graph. Mesh Output writes a model to Outputs. For a rotating preview, connect the mesh to 3D Preview in turntable mode, then connect Video Output. Use Image Output for a thumbnail.

## Node reference

MCP clients can use `hub_node_types` with the type identifiers below to inspect defaults and ports. Use the regular pipeline validation and run tools. Poll the returned run ID and handle pending review. The catalog has 64 node types, including 21 Studio nodes. This count is separate from the number of MCP tools.

For a node's dropdown values, read `choices` or the corresponding `configSchema.properties` enum. Numeric constraints and supported advanced settings are listed in the schema. Supply the intended config to `hub_node_types` and connect the ports in `configuredPorts`. For example, Studio Render with `{"mode":"mp4"}` exposes video and render outputs. A still exposes image and render outputs.

Run `hub_validate_pipeline` after changing settings or connections. Check `executable` and review the node issues before starting. Validation can catch invalid methods, ranges and graph connections before a job begins. Checks that depend on local media, rig contents and hardware still run when processing the input.

| Node types | Usage |
| --- | --- |
| meshInput, meshOutput, studioFile | Read local GLB or glTF, save a model, or pass a typed artifact to a generic file node. Standalone GLBs retain their original bytes. Models with external buffers and textures are bundled into glTF. |
| imageTo3D, meshCleanup, studioPreview | Reconstruct, repair static geometry or render a model directly. Reports carry geometry or dependency information. Cleanup rejects skins, morph targets and animation. |
| batchImageTo3D | Convert an image collection to separate models sequentially. Use Collection Output. |
| multiView3D, turntable3D | Build one visual hull. Use 2 to 16 ordered images, or sample 3 to 16 video frames over one revolution. Two images default to front and side. Supply an array such as [0,90,180,270] for custom image angles. Video start and duration are seconds. Reverse changes the direction. |
| characterPreparation | Package an existing skinned model, fit an A/T-pose or generate a skeleton. Additional settings accept marks, bones, weights or avatar options as applicable. Review deformation warnings before approving the asset. |
| studioScene, studioAssembly, studioReview | Start from a scene ID and optional revision, a portable folder, or a new assembly. Connect actor, prop and extra slots. Review opens a working copy. Save edits, return to Pipelines and approve to resume. |
| studioPhysics | Bake rigid bodies or cloth, or scan for collisions. Additional settings accept Studio physics fields such as ids, colliders and joint. |
| motionCapture3D, facialMotion, applyMotion | Connect a scene with a mapped actor. Draft body or face motion from local MediaPipe video tracking, or draft facial keys using audio, expressions, blinks or gaze. Connect both the scene and resulting motion to Apply Motion. The skeleton signature and frame rate must match. |
| retargetMotion | Map source motion to a second actor. Choose an embedded clip by index or use -1 for authored keys. Supply a source-to-target joint ID mapping for overrides. |
| studioRender, renderReview, renderDelivery | Queue a still, movie, turntable, sequence or Blender scene. Enable EXR passes where supported. Review returns measurements and flagged frame numbers. Optional correction makes a new render. Match delivery to image, video or file. An explicit Video project ID imports a still or movie there. Append also places it on the timeline. |

## Assembly and review

Assembly adds slots before applying up to 32 set construction steps, then scene edit operations, then actions. The following example uses a connected prop with the default ID. Enter the first array in Operations and the second in Actions.

```json
[{"op":"edit","id":"prop","patch":{"position":[0,0,2]}},{"op":"add","id":"floor","type":"plane"}]
```

```json
[{"task":"camera","target":"prop","height":-0.5,"span":4}]
```

Connect Physics Bake with the same prop ID, then Studio Render. See [Studio production](studio-production.md) for shot and recovery controls. Further settings use the same structured fields as Studio actions. A warning under a JSON field means the last valid settings are still in effect.

## Storage and boundaries

- Transforming nodes create separate local project copies. These can accumulate in Studio. Original scene revisions are preserved. Referenced local assets must remain available. Use Studio's portable collection for a self-contained handoff. A scene reference or sequence manifest alone does not contain its assets or frames.
- Render jobs can be recovered through Studio's queue. Restarting the app does not resume the entire pipeline automatically. Keep inputs in place. A changed dependency or an older unverified frame cache requires a fresh render.
- Generation jobs run independently of interactive result IDs. Local generation, simulation and Blender renders check for busy workers. Batch generation runs one image at a time. A competing interactive job may require waiting or retrying. Avoid running other GPU workloads during reconstruction.
- Tracking depends on the installed detector and the recording. Character packaging preserves supported controls. It cannot infer every custom rig. Review contact and expression results. Frame quality checks measure exposure, contrast and unusual changes within shots.
- Run `node scripts/verify-studio-pipelines.js` for local graph tests. Set BLENDER_EXE if discovery needs help. HUB_GENERATION_TEST_HOME and HUB_GENERATION_TEST_IMAGE opt into the cached reconstruction tests. Use a synthetic image. No personal media is needed.
