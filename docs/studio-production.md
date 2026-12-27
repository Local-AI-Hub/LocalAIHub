# Building and rendering Studio scenes

Open **Scene tools & render queue** in the Studio sidebar. Edits are saved as regular scene revisions and can be undone. Use **Save scene state** before changing a setup. Compare continuity against the saved state or open a copy. States record the scene and its local file references. Collect a portable project to move assets.

## Build a shot

1. Add a room, then a table. Each result is a group of ordinary editable parts. Move groups with the viewport handles. Use **Build a set** for a JSON list of up to 32 construction steps together. The total limit is 100 operations per edit.
2. Use Snap, Align, Array or Group into collection for objects sharing a parent. Align matches the first pivot on the selected axis. Array uses local spacing. Place on box checks a grid of candidate positions against nearby primitive bounds. Placement works in the support’s local coordinates, including grouped and rotated supports. Check tilted surfaces by eye. Terrain uses seeded block heights. Landscape builds a smooth height grid. Chair and door include separate contact targets. Trees, table and facade parts are stylized primitives.
3. Add a light, select it and set power keys such as [[0,50],[48,600]]. Move or rotate the light group in Studio. Choose Environment for ambient intensity, HDR/EXR, contrast, bloom, normal-based outlines and flat or toon shading. Blender is authoritative for final lighting, focus, shaders and compositing. Viewport proxies replace static assets with unit wire boxes. Disable proxies for precise placement.
4. Choose Surface to override the whole object or a zero-based glTF material index. Repeat for different indices to keep multiple overrides. A whole-object override clears per-index choices. Restore model materials clears overrides. Use a local texture path or tint, emission, roughness, metalness, transmission and clear coat. Untouched imported materials retain their original shaders.
5. Frame a top-level subject. Set span to the desired vertical field size in meters, height to the pivot offset and travel for a lateral move. The camera follows the target pivot and focuses at its distance. Move the camera rig group to change framing. Dialogue coverage creates one camera per selected subject, using enabled directed speech start frames or evenly spaced turns. Camera cuts can be edited at the playhead. Automatic placement checks candidate sightlines against primitive obstacles at up to 13 times along the camera move, including eased travel. Review moving subjects and imported geometry manually.

## Render and deliver

Choose **Queue render**. Fit draft to hardware uses reported VRAM, free memory and logical CPUs. On a modest machine start with CPU Cycles, four samples, denoising and a 1024 texture limit. Cycles also supports automatic or explicit GPU selection with CPU fallback. Check the completed job for the device actually used. Eevee uses the local graphics driver. Mesh ratio adds a decimation modifier to dense static geometry. Texture caps reduce loaded image dimensions after decoding. Neither guarantees a peak memory ceiling. Avoid concurrent heavy tools.

Each queued job freezes scene data at submission. Source files remain linked. Keep them unchanged during rendering and recovery. Jobs run one at a time. After an interruption open the project, refresh the queue and resume the item. Frame caches survive cancellation. Rerender uses the current frame through the selected timeline end, inclusive, reusing other finished frames. Each run publishes a separate result. Clear cached frames after delivery to release storage. A Blender export always rebuilds the complete file.

Multilayer EXR adds half-float files under passes alongside PNG or MP4 delivery. Inspect depth, normals, diffuse color and available index passes. Frame checks sample visible luminance, contrast and clipping. An isolation forest learns unusual patterns within shots of at least twelve frames. A flagged frame can be intentional. Optional correction adjusts PNG or MP4 frames in one-stop increments, up to four stops. It measures each attempt, stops when the frame passes the exposure check, and restores the best attempt if the next step fails to improve it. EXR passes retain their source values. Review the per-frame measurements in review.json. These checks cannot judge anatomy, acting or narrative continuity.

For Blender round trips, queue blend, edit the exported Studio root empties in Blender and save. Pull transforms at the matching frame to write position, rotation and scale keys. Preserve root IDs and parentage. Mesh changes and Blender-specific constraints stay in Blender. Use the rig transfer tools for skeletons. For Video select a completed still or MP4 and a project. Send to Video imports media. Append to timeline places it on the first unlocked visual track, adapting duration to project FPS. Stills default to three seconds.

## MCP

Use hub_studio_action with action production, projectId, current revision and a production object. Read the returned revision after each scene edit. Sample production objects follow.

```json
{"task":"set","steps":[{"task":"room","width":7},{"task":"table"},{"task":"light","kind":"AREA","keys":[[0,150],[48,450]]}]}
```

```json
{"task":"dialogue","ids":["actorA","actorB"],"turns":[[0,"actorA"],[60,"actorB"]],"height":1.5,"span":1.2}
```

```json
{"task":"queue","mode":"mp4","start":0,"end":119,"size":720,"samples":4,"quality":{"engine":"cycles","textureLimit":1024,"lod":0.6,"denoise":true,"qc":true,"correct":false}}
```

Use task list for queue progress and state keys. Supply key to resume, stop, clearCache, restore, continuity, sync, rerender or deliver. Rerender requires start and end. Sync accepts frame and optional ids. Delivery takes the Video project ID as top-level entryId and optionally production.append true. To save a reference use task save with name. Restore always creates a new project.

Run scripts/verify-studio-panels.js, scripts/verify-reconstruction.js and scripts/verify-studio-stage.js with Node. TEST_EEVEE=1 includes a headless Eevee render. Blender 5.2 is the reference for the compositor and multilayer outputs.


## Recovery and reuse

- Search the render and saved state list by name or ID. Page through older entries. A damaged record is identified separately so other entries remain accessible. Continuity compares the performance reference, including timing and notes.
- Queueing and resuming check file contents, including external model buffers, textures and environment maps. A changed file or a legacy cache with unverified frames requires a new render. Keep source files unchanged during rendering. Saved states keep references to files.
- Object presets carry material slots and their textures. Lighting presets copy the HDRI, ambient setting, background, legacy lighting and standalone lamps with their animation. Applying a preset reuses standalone lamps in order and hides surplus ones. Parented lamps, lamps with children and constrained lamps are excluded. Viewport spot and area lights are previews. Use Blender for final lighting.
- Hide a collection to exclude its children from collision, obstacle and sightline checks. Mute position layers before automatic placement. Removing a new transfer restores the previous grip range unless a later interaction conflicts. Older transfers lack the original end frame.
- Use GLB or glTF for scene assets. Use Blender inspection and extraction for Blender files. During the current session, generation status and import can also address up to ten previous completed file jobs by ID. Retain output files for long-term reuse.

## Frame checks and selective repair

In Queue render enable Check frames. Choose a subject or use the active camera's tracking target. MCP uses `hub_studio_action` with action `production`, projectId, revision and a production object such as `{"task":"queue","mode":"sequence","start":0,"end":47,"quality":{"qc":true,"subject":"actor"}}`. Replace actor with an existing object ID. Cameras without an explicit or tracked subject still receive image checks. Automatic thumbnails and turntables skip subject framing checks.

Blender projects the evaluated subject bounds and casts three sightlines to estimate obstruction. The review lists cropping, near edges, size, depth, missing geometry and possible blockers. Bounds can include empty corners and rays may hit transparent surfaces. Intentional close-ups and foreground objects can trigger warnings. The image checks use luminance, transparency, contrast, detail and a small spatial grid. Temporal comparisons stop at camera cuts. Flashes, intentional blur and fast movement can be flagged.

Inspect the issue count and first 20 frame reasons in the render list. The published review.json includes per-frame flags, measurements and camera information. The repair button or `{"task":"repairFrames","key":"render-key"}` rechecks the cache, retries flagged frames once with exposure correction, and reuses complete unflagged frames. Cycles doubles the requested samples on retried frames up to 128. Isolated flashes use adjacent same-shot levels as a correction target. The new output is reviewed again. Previous published files remain available. Resume incomplete caches first. A changed scene needs a fresh queue entry. Repair never moves cameras or deletes scenery, so composition issues may remain.

See [Studio in Pipelines](studio-pipelines.md) for automation and review.
