# Direct a performance in 3D Studio

Open **Editors → 3D Studio → Performance** and link a local recording. A project holds one reference at a time. Relink to keep notes and timing when moving the file. The project stores the path and annotations locally. Portable exports omit the recording and reference notes. Motion edits travel with the rig. Requesting a frame, sheet or comparison through MCP shares those pixels with the connected assistant.

## Find the action

Match the video in-point in seconds to a scene start frame. At 24 fps, a recording aligned at 2.5 seconds on frame 10 shows 3.5 seconds on frame 34. Mirroring changes the reference view. Label limbs by the performer's anatomical side.

Loop a short range at quarter speed beside the camera view. Step through the weight transfer and mark the last frame of contact, the first frame of flight and the landing. Use beat, pose, contact or fix notes. Contact notes document timing only. Use a rig contact to pin a hand or foot. If browser playback is unavailable, inspect paused frames and sheets.

## Capture body and face separately

Under **Performance → Local MediaPipe setup**, check local installations. The Hub probes the linked, default and managed interpreters and known InvokeAI and Forge environments. Each readiness check loads the selected task files. You can link a trusted python.exe and local task files manually.

**Install MediaPipe** prepares isolated Python 3.11 and downloads the selected pose model and both face and hand models. Choose Lite, Full or Heavy. **Download models only** uses the selected environment. **Repair** creates a fresh managed copy. These actions require a connection. Failed setup leaves the previous selection intact. Paths are stored locally. Environment defaults are LOCALAIHUB_CAPTURE_PYTHON, LOCALAIHUB_POSE_TASK, LOCALAIHUB_FACE_TASK and LOCALAIHUB_HAND_TASK.

For MCP, call `hub_capture_setup` with action `discover`. Use `select` with a returned environment ID or installed variant. An agent cannot submit an executable path. Actions `install`, `repair` and `models` accept variant `lite`, `full` or `heavy`. Poll `status` for job.state and call `check` for pythonReady, bodyReady and faceReady. Keep the Hub running until setup finishes.

Select a skinned character in pose mode and link your reference.

1. Confirm the hips, spine and limb mappings. Choose In and Out inside the reference. Start with a short section. Choose **Draft body**, then check the plan and apply it. The CPU tracker estimates in-place torso tilt and limb swings for one person. It leaves root travel, finger movement, axial twist and foot locks to the animator. Inspect occluded limbs and depth carefully.
2. Use the same timing or link a separate aligned facial take. For a small face, crop using normalized [left, top, width, height] after mirroring. For example, [0.25, 0, 0.5, 0.5] samples the upper middle half. The crop affects capture only. Higher smoothing reduces jitter and can delay quick movements.
3. Choose **Draft face**. MediaPipe expression names match glTF morph target names ignoring case and punctuation. Supply a JSON mapping such as `{"jawOpen":"Jaw","eyeBlinkLeft":"Blink.L"}` for other names. Only mapped channels are included. For a bone-only face, bind local rotations in **Face rig and secondary controls**. See [Facial direction](facial-direction.md). The same named target on multiple meshes moves together.
4. Check and apply the face draft as a new direction. Mute, replace or remove it independently of the body. Compare a render with the reference. Outside a direction, underlying animation or the model's original expression values resume. Save or apply one draft before generating another.

With MCP use `hub_studio_action` action `rig` to inspect `expressions`. Call `hub_performance_view` action `capture` with projectId, revision, objectId, frame, end and mode `body` or `face`. Optional arguments include crop, expressionMap and smoothing (0 to 0.95). The returned plan is unsaved. Inspect missing and partial frame lists. The solver interpolates gaps and holds individual channels at their first and last samples inside the plan. Shorten the range or add manual keys for long gaps. A facial key looks like `{"frame":24,"weights":{"jawOpen":0.45}}`. Use check and direct as below. The 600-frame limit and project size limit both apply. Dense expression sets can require shorter takes.

## Expressions, dialogue and eyes

In **Performance → Directed motion → Facial animation**, set In and Out, draft one layer, check it and apply it before creating the next. Use the mapping field to route standard names to custom morph targets. Only selected controls are written. Excluding a slider leaves that channel available to earlier layers. Setting the slider to zero overrides it.

The MCP tool `hub_facial_animation` returns editable plans. Pass projectId, revision, objectId, frame and end to draft. Optional strength is 0–1. Use `hub_performance_view` check and `hub_performance_edit` direct to preview and commit. Use directionId to replace a previous layer.

- **Expressions** — use `expressions` to list presets and `saveExpression` with name and weights to store a local preset. Use `expression` with presetId or weights and optional fade in frames. For example, `{"mouthSmileLeft":0.6,"mouthSmileRight":0.7}` controls the two sides independently.
- **Lip sync** — choose clean dialogue, set Audio in and estimate mouth shapes. The `speech` action accepts a local filePath and optional inSeconds and gate. The quick estimator uses energy and frequency bands. For word recognition, choose **Speech timing and performance**. You can also enter timed phonemes. Each cue holds until the next one. Use playhead insertion, frame, shape and level to correct cues, then draft again. A cue list such as `[{"frame":10,"shape":"MBP","level":1},{"frame":12,"shape":"AA","level":0.8},{"frame":16,"shape":"rest","level":0}]` can replace the audio input. Other shapes include EE, OH, OO, FV and SS. The solver uses available viseme targets such as viseme_PP or individual mouth controls. Applied layers retain cue timing. Select the layer to reload cues. Reselect the audio file for review after reopening. Audio is preview-only and should be mixed in Video.
- **Blink** — choose closure and reopening duration, plus repeat interval in frames. The first blink starts at In. Only complete cycles are inserted. The `blink` action writes eyeBlinkLeft and eyeBlinkRight.
- **Gaze** — choose a fixed direction or a scene object. The `gaze` action takes x and y from -1 to 1, positive right and up, and optional targetId. Tracking samples the target object's origin relative to the mapped head, assuming neutral forward along Studio negative Y. It uses directional eye morphs. Redraft after changing head motion or the target path.

## Work with an assistant

1. Open the project with `hub_studio_read`. Include `projectId` on all calls and the current `revision` on edits. Refresh after each change. If another editor saved, reopen and review before retrying.
2. Use `hub_performance_edit` with action `link` and an absolute `filePath` if needed. Set `keep: true` for relinking. Action `sync` takes `start`, `inSeconds` and `mirror`.
3. Call `hub_performance_view` with action `sheet`, a starting `frame`, `step` in scene frames and `count` up to 12. Use the returned frame metadata. Inspect ambiguous moments with action `frame`. Record observations with `hub_performance_edit` action `note`, supplying `frame`, optional `end`, `kind` and `text`. Flag uncertain depth or hidden joints.
4. Inspect the character using `hub_studio_action` action `rig` with `objectId` and `frame`. Confirm pose mode (`clip: -1`), joint mapping, contacts and the pose on both boundaries. Preserve the existing boundary values for a continuous transition.
5. Use `hub_performance_view` action `check` with `objectId` and a proposed `plan`. Review reach warnings, balance correction and the largest frame-to-frame rotation, including transitions at the edges. To check existing animation, supply `frame` and `end` instead of a plan.
6. Apply with `hub_performance_edit` action `direct`, the same object and plan. Save the returned `directionId`. Pass it to both check and direct when revising the same edit.
7. Render the affected frames using `hub_studio_action` and poll status with the returned `jobId`. Call `hub_performance_view` action `compare` with that completed job and a rendered `frame` from the same project revision. Inspect reference on the left and render on the right. Compare silhouette, planted feet and timing. Render again after changes. Use Studio undo to revert or mute an edit in Performance.

## Polish and reuse a performance

Use **Check range** to inspect contact misses, support correction, the fastest turn and possible sliding. Click a warning to jump to its frame. Turns over 45 degrees per frame and horizontal foot travel above 25 mm per frame with both samples at or below 12 cm in world Z are review hints. A deliberate kick or fast camera-facing turn may be correct.

**Draft smoother motion** samples the solved pose at each frame and blends interior poses toward the midpoint of their neighbors. It uses quaternion interpolation for rotations. Both endpoints remain fixed. Start with a low strength to preserve quick expressions. Check the draft before applying it as a separate direction. Existing contact constraints still apply. Via MCP use `hub_performance_view` action `polish` with projectId, revision, objectId, frame, end and smoothing from 0 to 1. Use the returned plan with check and direct.

To reuse a performance, choose **action** in Assets & presets, set First frame and Last frame under Blender output and save a named preset. Place the playhead on the destination start and apply it to a matching skeleton at the same scene fps. Actions store sampled joint motion, pelvis offsets and named expression weights. Reference video, notes, camera, object placement and editable contact definitions stay in the original project. The target character must have matching expression targets. Actions use the same 600-frame and project size limits as other directions.

For MCP use `hub_studio_action` with action `savePreset`, kind `action`, name, projectId, revision, objectId, start and end. Find the ID via library. Apply with usePreset, entryId, destination projectId, revision, objectId and frame.

## Hands and fingers

Choose a rigged character and map the wrist and arm. Inspect the suggested finger chains for each side. Each finger needs three joint IDs in base-to-tip order. Correct unfamiliar names manually. Test a relaxed pose and a fist to verify the curl axis and sign for each digit. Open, fist, relaxed, point, pinch, grip and peace can be adjusted with individual curls and strength.

For capture, link a take, choose a visible hand and a short frame range. Check the side labels on mirrored footage and swap if needed. Crop to the hand if it is small. Review missing samples and thumb placement. Wrist orientation is optional. Single-view estimates of finger curl and palm rotation can drift or flip during occlusion.

A grip follows a scene object's transform with a local offset and an elbow pole in world space. It takes precedence over tracked wrist rotation. Check reach and intersections manually. There is no collision solver.

For MCP use `hub_hand_animation` with `inspect`, then `gesture` or `capture`. Supply the scene revision, character object ID, side and range. Review the returned plan with `hub_performance_view` before applying it through `hub_performance_edit` in direct mode.

## Customize and reuse a character

In pose mode, open **Character customization**. Adjust a joint's distance from its parent (0.5 to 1.5 times the original translation) or a named morph (0 to 1). Moving a joint moves its descendants. Check the mesh at bent joints and recheck contacts after changing proportions. Facial animation overrides the corresponding base morph while active. Reset a single control to restore the model default.

Select **profile** in **Assets & presets** to save the base scale, joint distances, morphs, role map, limits and named poses. Apply to a matching skeleton in pose mode. The destination keeps its source, placement, animation tracks and motion edits. Animated scale takes precedence over base scale. The profile contains settings only. It does not generate a character or transfer skinning.

For MCP, inspect with `hub_studio_action` action `rig`. Merge `lengths` (joint IDs) and `appearance` (morph names) into the existing rig with `hub_studio_edit`. Use `savePreset` with kind `profile`, then `library` and `usePreset` with the matching entry ID.

## Coordinate two characters

Map both characters in pose mode. Under **Shared contacts**, choose the partner and a hand or foot on each rig. Meet halfway samples their midpoint. Follow samples the first limb. A scene object uses its animated transform, so two characters can carry a common prop. Offsets are local to that object, otherwise in world coordinates. The starting frame is the playhead. Each frame preserves the incoming wrist or foot orientation.

Check reach before adding the pair. The report counts misses greater than 1 mm and gives the maximum error for each participant. The solver respects limb reach and joint limits. It does not move the characters' roots, simulate forces or avoid collisions. Later contacts override earlier ones for the same limb on overlapping frames.

Contacts are sampled over 1 to 600 frames. After changing the motion or the prop, set the desired range and controls again and choose **Replace pair**. Remove the pair before deleting a participant or switching to an embedded clip. Adding, replacing and removing the pair each take one undo step.

For MCP call `hub_studio_action` with `previewContact` and then `shareContact` at the same revision. Example parameters for a prop with two handles follow.

```json
{"action":"previewContact","projectId":"scene-id","revision":3,"objectId":"actorA","partnerId":"actorB","limb":"rightHand","partnerLimb":"leftHand","mode":"anchor","anchorId":"box","offset":[-0.25,0,0],"partnerOffset":[0.25,0,0],"start":24,"end":72}
```

Use the returned entryId to replace the pair or call `removeContact` with the two object IDs and the latest scene revision. Optional pole and partnerPole vectors adjust bend direction in world space.

## Secondary motion

In **Performance → Directed motion → Secondary motion**, select an existing accessory chain on a posed rig. Set In and Out to cover 2–600 frames. Select the first joint to rotate and a descendant tip 1–24 segments below it. Each joint rotates toward its child. The tip marks the final endpoint. Choose a dedicated branch because other children of a rotated joint will also move. The solver rejects chains that would drive active limb contacts.

Start with hair, tail, strap or soft. Frequency controls how quickly joints return to the animated pose. Increase damping to reduce bounce. Gravity pulls toward negative Z. Wind is a constant XYZ acceleration in world space. Swing caps each segment's deflection and strength blends toward the simulation. The first frame starts at rest in the incoming pose. Include lead-in and settling frames where possible.

The optional floor and one sphere test joint endpoints. The sphere follows a scene object's world origin and uses a fixed radius in meters. Check the unresolved count for endpoints that remain inside after projection, strength blending and joint limits. Neither mesh surfaces nor self-collisions are simulated.

Choose **Draft secondary motion**, **Check plan**, then **Apply plan**. The result is a reversible layer of sampled local joint rotations. Mute or remove it before recalculating after a change to the underlying animation. Playback, action export and Blender use the sampled motion without a live physics simulation.

For MCP call `hub_secondary_motion` with action `inspect`, projectId, revision and objectId. Use the returned joint IDs for a draft such as

```json
{"action":"draft","projectId":"scene-id","revision":3,"objectId":"actor","start":0,"end":96,"root":21,"tip":25,"preset":"hair","frequency":3,"damping":0.5,"wind":[1,0,0],"floor":0,"colliderId":"prop","radius":0.15}
```

Review the peak swing and endpoint counts, then pass the returned plan to `hub_performance_view` with action `check` and `hub_performance_edit` with action `direct` at the original revision.

## Motion review and handoff

Select **Motion review and handoff** and set the frame range shared with Blender output. Review covers 1–600 frames inclusive. It checks all posed characters, including those outside the camera view. Click a finding to jump to the affected frame. The summary counts all findings and displays a limited sample.

- Review turns above 45 degrees per frame, possible foot slides, missed contact targets, overlapping contacts, foot joints below the world ground plane and abrupt morph changes. A morph jump above 0.5 or a foot joint below −1 cm is a warning. Check context before editing intentional cuts, stairs and stylized motion.
- **Remove redundant keys** simplifies linear object transforms and enabled linear motion layers by channel. It retains the endpoints and verifies each discarded value against interpolation within 1e-9 in the original units. It leaves base pose keys, shared contacts, cue layers, muted layers, smooth curves and held curves alone. Counts refer to channel samples, not whole frames. The size estimate covers object data before undo history. A single undo restores the batch. One batch can change up to 100 objects.
- **Save production handoff** collects a new local folder. Errors block delivery. Warnings remain in review.json. Reference footage, annotations and undo history are excluded. Scene assets, names and all editable animation are included, even outside the selected range. Review the folder before sharing.

Open the folder as a portable Studio scene for the full timeline, camera, placement, parenting and editable constraints. Each actor glTF contains the selected range of solved joint motion and morphs, with its first sample at zero seconds. Object placement and scene-level motion remain in the portable scene. Only posed rigs get separate files. The README and review.json identify the source revision, timing, actors and diagnostics. SHA256SUMS.txt covers the other files. Keep the folder together.

For MCP use `hub_studio_action` with action `diagnose`, `optimize` or `handoff`, plus projectId, revision, start and end. After optimization use the returned revision. The handoff response includes folderPath, clips and report. To deliver all characters together in Blender with scene motion, also use the existing editable Blender scene export.

## Hand off to Blender or Video

Choose **Editable Blender scene** in Blender output. Set an inclusive range, then export. Blender packs textures and saves the animated scene in Outputs. Object tracks are sampled on whole frames. The rig and expression animation remain editable in Blender. The reference recording and annotations are excluded. The original Studio scene retains its editable plans and constraints.

Via MCP use `hub_studio_action` action `render` with mode `blend`, projectId, revision, start and end. Poll status with the returned id as jobId and use filePath when complete. For the Video media bin, render MP4 or a still and use sendVideo with jobId and the video project's entryId.

## Example plan

This example assumes a mapped head with zero offsets at both boundaries. Check the rig's local axes before choosing the rotation.

```json
{
  "name": "Head turn",
  "start": 24,
  "end": 48,
  "curve": "smooth",
  "keys": [
    {"frame": 24, "rotations": {"head": [0, 0, 0]}},
    {"frame": 36, "rotations": {"head": [0, 0, 18]}},
    {"frame": 48, "rotations": {"head": [0, 0, 0]}}
  ],
  "contacts": []
}
```

Each plan spans up to 600 inclusive frames. Rotations use mapped roles or joint IDs and local XYZ degrees from rest. An optional key `offset` gives the pelvis displacement in world meters. Each channel independently holds its first and last values inside the range. Curves support `linear`, `smooth` and `hold`. Later enabled directions override the channels they specify. The solver still applies constraints. Optional contacts use Studio's `end` effector, `start`, `until`, `target`, `pole` and optional `orientation`.

The animator or connected assistant interprets the footage and authors the keys. The Hub performs local sampling, validation, solving and rendering. See [motion-authoring.md](motion-authoring.md) for the broader animation workflow.

## Full-body performance

See [Body direction](body-direction.md) for calibrated capture, procedural movement, dialogue and hand coordination, assistant review and correction examples.
