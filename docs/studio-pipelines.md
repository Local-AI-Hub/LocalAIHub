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
## Character and body workflows in 0.73

Body Motion drafts up to 600 frames. Connect the same scene to Body Motion and Apply Motion, connect the motion output to Apply Motion and select the same actor on both. Validation checks known local inputs and saved scene revisions. Dynamically constructed actors need a runtime check. Speech smoothing runs from 0 (hard switches) to 0.95. Explicit cue frames and silence or closed-lip holds take precedence. Smoothing does not realign audio.

Humanoit Character keeps lightweight Mixamo output by default. Identity chooses a preset. faceValues overrides neutral shape controls from -100 to 100. The face switch controls expressions separately. Anatomy adds fitted eye and dental surfaces. Enable face for gaze and tongue morphs. Open the jaw for tongue visibility. Mixamo and Godot use 52 joints without independent eye bones. Generated surfaces use simple materials and vertex colors.

To preserve a finished look, export a self-contained, uncompressed skinned GLB from the official editor with the desired maps, hair, garments and rig. Supply portableGlb instead of fitting settings. This preserves embedded assets byte for byte within Studio's 128 MiB limit. Verify the selected export includes each required component and that usage rights cover it. Hub does not rebake native wardrobe, hair or browser project settings.

### Dressed Humanoit characters

1. Launch the linked Humanoit 1.3.0 editor from Library. In the publisher's editor, finish the body, face, eye color, hair and visible wardrobe. Use only assets whose terms allow the intended use. Review any export notices.
2. In Pose → Rigging build the animation rig with expressions. Leave multi-weight export off for Studio. Export **Animation rig** with textures enabled. **Rigged model** saves the current pose. Keep the editable project separately in Humanoit.
3. In Humanoit Character choose **Choose Animation rig GLB**, or set the pipeline node's `nativeGlb` to the absolute local file path. The file must fit Studio's 128 MiB limit. Reduce map resolution or hair density in the editor if needed. No running editor is required to import it. The node checks publisher A-bind metadata, rig size, embedded body texture and UV binding, and four-weight compatibility. Review the report for mesh names, texture bindings, eye bones, expression count and upstream limitations. Hair may be attached directly to the head. A missing part must be corrected in the editor and exported again.

This handoff preserves the original binary, including credits. No automatic wardrobe selection, project unpacking, browser storage access or local rebaking occurs. Supply only one GLB field. Clear both for local fitting. Game profiles and older files can still use `portableGlb`. Extra weight sets may be ignored during Studio playback. The full 1,185-joint profile is supported for Studio character import and animation. The separate Blender armature mapping tool retains its 512-bone limit. Studio's million joint-frame budget permits up to 843 frames per full-rig bake.

Live garment simulation and procedural shaders stay in Humanoit. Portable maps can differ from the viewport. The tested expression set has no independent Mouth Close or tongueRoll pose. Use jaw opening to reveal the tongue, and avoid applying both bone and morph motion to the same feature.

For a local regression use `node scripts/verify-humanoit-native.js <absolute-glb-path>` with a neutral animation export containing the stock warm-up jacket, track trousers, bun, eyes, teeth and expressions. The optional headless Blender check uses `blender -b --factory-startup --python-exit-code 1 -P scripts/verify-humanoit-native.py -- <absolute-glb-path>`. No character files are included.

## External Blender queue

Inspect a trusted local blend file in Blender Render or with `hub_blender`. Use render with its selection ID, scene, camera, inclusive start and end, format and a queue object. For example, a modest CPU job uses the following settings.

```json
{"engine":"cycles","device":"cpu","size":720,"samples":16,"chunk":8,"restSeconds":5,"fallback":false,"softMB":0,"stopMB":0}
```

Size is the long edge in pixels. Queue settings take precedence over draft. Choose cycles, eevee or workbench. Cycles devices are cpu, cuda, optix and auto. CPU fallback for unavailable GPU selection or EEVEE requires fallback enabled. A runtime error stops processing. Workbench ignores sample count. EEVEE samples depend on Blender version. Check the actual device in the status and frame log. Queue up to 32 additional shots from the same inspected file. They run serially under the shared Blender lock. Poll status or cancel with jobId. Canceling the active job allows waiting work to proceed. Failure cancels waiting jobs. Waiting requests are session-only.

Save the queueId. After cancellation or restart, inspect again and repeat the same request with that ID in queue.resume. The manifest under the runtime folder in external-frames records the source hash, Blender version, linked file stamp and settings. Each attempt writes its own JSONL log. Resume checks PNG checksums and renders missing or damaged frames. Keep source assets fixed. Dependency stamps use size and modification time for ordinary linked files and cannot cover arbitrary caches or every tile of a UDIM. Start fresh after changing external assets. Keep enough disk space for checkpoints and final output. Checkpoints persist for resume. Only a complete job is published to Outputs or the chosen folder.

Memory thresholds are absolute NVIDIA memory usage in MiB across processes on the busiest adapter. Zero disables a threshold. Sampling every two seconds can miss spikes. A configured threshold requires working nvidia-smi. Soft stops before another chunk. Stop interrupts a running worker. Smaller chunks release memory more frequently and incur file load overhead. QC checks decoded dimensions and samples 32 by 32 thumbnails for darkness, whiteout, flatness and transparency. Review flagged frames, including intentional fades. This cannot judge composition or acting.
