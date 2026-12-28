# 3D Studio

See [Character creation and rigging](character-creation.md) for MPFB, guided fitting and experimental image-to-character generation.

See [Generating and preparing props](studio-generation.md) for image-to-3D, cleanup and hardware measurements.

See [Performance in 3D Studio](performance.md) for synchronized footage, range edits and MCP render comparisons.

Open Editors → 3D Studio and create a scene. Each committed change saves locally. Press Enter or leave a field to commit. Escape restores the field. Undo and redo persist across sessions for up to 25 edits. Reload fetches external edits. Refresh list discovers newly created projects.

Add boxes, spheres, cylinders, planes, cameras or groups. Select a mesh in the viewport or an entry in the hierarchy. Drag empty space to orbit, right drag to pan and scroll to zoom. Switch between Move, Rotate and Scale. Drag the colored handles or enter exact coordinates. Parenting keeps local values, so the world pose may change. Remove children or reparent them before removing a group.

Add a camera from the current view. Align an unparented camera to the view or enter its transform and vertical field of view. Choose the active camera and switch to Camera view. The grid and camera icons disappear. Display colors are preview properties.

## Models, materials and libraries

Choose GLB / glTF or Rigged model. Use Frame selected to center the view and Embedded motion to select a clip. Play advances at the scene frame rate. Select Rest pose to disable the clip. The WebGL 2 viewport converts glTF from Y up to Z up. Use uncompressed glTF 2 with embedded data or local BIN, PNG, JPEG and WebP dependencies next to the file or in subfolders. Network resources, references to parent folders and required unsupported extensions are rejected. Keep each model including dependencies under 128 MB.

Use Material to assign a surface preset, color, texture, roughness or metalness. An override replaces imported mesh surfaces. Reset material restores the imported surfaces. Under Assets & presets, save a material, lighting setup or individual object. An object preset keeps its local transform, tracks and files and drops its parent. Publish source locally copies the underlying media into the production library. Choose a production asset to place a new instance. Collect scene creates a separate folder with a manifest and local copies of the assets. Open portable creates a new project linked to those copies. Keep that folder accessible.

## Transparent layers and camera animation

In Photo, select a subject with the existing automatic, contrast or connected selection tools, refine the mask and retain transparency. In Studio, use Link Photo project to render the working photo to a shared PNG and add an upright layer. Alternatively add Image layer directly. Place layers at different Y depths with a Front camera looking toward positive Y. The layer is two meters high at unit scale and preserves the image aspect ratio.

Use the Photo project menu to update the shared PNG after edits or send it into a Video project. Reload linked scenes to refresh cached images. This is an explicit update. Portable copies and published assets are independent snapshots.

Choose a camera, group, layer or other object. Set the playhead, pose it and press Key pose. Move to another frame and change a keyed transform to insert or replace its key. Choose linear, smooth or hold interpolation. Jump between key numbers or remove the current key. Set End for preview playback. Render ranges are separate and inclusive. Focus distance and f-stop apply in Blender. Zero disables depth of field.

## Blender output

Link or install Blender before rendering. Thumbnail frames visible geometry automatically on transparency. Turntable orbits the visible bounds over the specified range. Current frame, camera MP4 and PNG sequence use the active camera. The final camera uses a 16 by 9 frame. Preview proportions depend on the viewport. Blender uses CPU Cycles with the chosen samples. The viewport approximates lighting and materials. Use a small test render before a long shot. Outputs appear in Pipelines. Send to Video adds the last completed single PNG or silent MP4 to a video media bin. A new Blender job supersedes this shortcut.

 The animation scripts in [Reference animation](motion-authoring.md) run separately in Blender.

## Characters and body animation

Import a skinned GLB or glTF with Rigged model. Select the character, choose a skin and switch from an embedded clip to posing. The Character panel shows the hierarchy, an optional bone overlay, and suggested mappings for common joint names. Confirm each side against the character's own left and right. Map hips before using pelvis offsets. Each arm and leg needs its upper segment, lower segment and end joint in hierarchy order. Use uniform object and parent scale for reliable reach.

1. Move the playhead and choose a joint. Enter local XYZ rotation offsets in degrees relative to rest. The edit creates a body key. Joint limits bound each local axis, including after IK. Rest key inserts a neutral pose. Delete key removes the current body key.
2. Use the object's interpolation selector for hold, linear or smooth movement. Keys store the entire authored pose. Unwrap angles across 180 degrees to avoid an unintended long turn. The solver applies pelvis offsets in world meters.
3. Under IK targets & foot locks, choose a hand or foot and the number of frames to hold. Lock captures the current joint position and orientation in world space. Edit the world target and bend direction to adjust the pose. The start and end are inclusive. Hold intervals on one limb cannot overlap. Set up the release before a step.
4. A reach warning reports the distance remaining when limits or limb lengths prevent a target from being reached. Center hips over support adds a horizontal pelvis key toward the closest point on the segment between planted ankles, or toward the only planted ankle. This is a geometric aid. Check weight transfer, contact, knee direction and sole clearance visually.
5. Save a named pose inside the character or choose Pose under Assets & presets to reuse the current result in another scene. Pose presets require matching joint indices, names and hierarchy. They capture the solved rotations and pelvis offset. Contact intervals stay with the original character. Active locks and limits still apply to a recalled pose. Save an Object preset for the entire character setup.
6. Render with the Studio camera. The renderer samples the same solver as the viewport and builds a temporary glTF animation. The original file and clips remain unchanged. Choosing an embedded clip suspends body keys. Switching skins starts a new pose setup and can be undone.

The first implementation supports up to 512 joints per skin, 6,000 body keys, 600 contacts, 100 local poses and one million joint samples per character per render. The general Studio scene length and storage limits also apply. Constraints, drivers and control rigs specific to Blender remain in Blender.

### Existing Blender scenes

Use hub_tools to check for Blender. With hub_blender, inspect a trusted local file using action inspect and filePath. Poll action status using the returned id as jobId. At ready, selection.scenes lists cameras, settings and armatures. An armature lists up to 512 bone names, parents, rest endpoints and deform flags. Use action render with selectionId, scene, camera, start, end and format still, sequence or mp4. Set draft to true for Workbench. Poll by the new jobId, or use action cancel with that ID. The UI and agents share one Blender job slot. Inspect again if the source changes.

## Agent operations

Use hub_studio_read with no arguments to list projects or supply projectId to open one. Call hub_studio_edit with action create and a name. Read the returned id and revision. Subsequent calls use projectId, revision and action update, undo or redo. On a conflict, reopen and reconcile changes. Never blindly retry an old revision.

An example update follows. Replace the ID and revision with current values.

```json
{
  "projectId": "replace-with-project-id",
  "revision": 1,
  "action": "update",
  "operations": [
    {"op":"add","type":"group","id":"stage"},
    {"op":"add","type":"box","id":"cube","patch":{"parent":"stage","tracks":{"position":[[0,[0,0,0.5]],[24,[2,0,0.5]]]}}},
    {"op":"add","type":"camera","id":"view","patch":{"position":[1,-6,3],"rotation":[68,0,0]}},
    {"op":"scene","patch":{"camera":"view","fps":24}}
  ]
}
```

For rig inspection use hub_studio_action with action rig, projectId, objectId and frame. The result includes suggested roles, a solvedPose, world positions and XYZW orientations, plus reach warnings and an optional pelvis correction vector. Use the returned joint IDs to build a rig patch for hub_studio_edit. Supply the complete rig on each update. For example, if the hips node is 7 and the spine is 11, the object patch below keys a small dip over 12 frames.

```json
{
  "clip": -1,
  "rig": {
    "skin": 0,
    "map": {"hips": 7, "spine": 11},
    "limits": {"11": [[-25,-20,-30],[35,20,30]]},
    "keys": [
      {"frame": 0, "offset": [0,0,0], "rotations": {}},
      {"frame": 12, "offset": [0,0,-0.08], "rotations": {"11": [12,0,0]}}
    ]
  }
}
```

For a lock add a contacts array. Each entry takes end (leftFoot, rightFoot, leftHand or rightHand), start, until, target and pole. Copy the end joint's position into target and its optional orientation into orientation. Supply a world direction triple as pole. Set kind to pose and supply frame when saving or applying a pose preset.

Use hub_studio_action with action library to discover photos, videos, assets and presets. Use photo or attach with entryId, projectId and revision to place a shared layer or a production asset. For a render supply action render, projectId, revision, mode (thumbnail, turntable, still, mp4 or sequence), start, end, size and samples. Save the returned id as jobId for status, cancel and sendVideo. Supply the destination video project as entryId for sendVideo.

Frame 12 places the box at X = 1. Local position, rotation and scale tracks interpolate linearly by default and hold outside their range. A track overrides its base value. Clear tracks with an empty object. Use op edit with an id and patch to change properties or op remove with an id. A batch either commits every change or leaves the old revision intact.

Use the same right-handed Z-up axes as Blender. One scene unit maps to one meter. Cameras look down local negative Z with positive Y up. Rotation triples are Three.js XYZ Euler degrees. For Blender compose the equivalent quaternion from X, Y and Z axis rotations in that product order and assign it in local space. Avoid copying Euler triples between different rotation conventions. Frame zero corresponds to time zero, or Blender frame one in the reference baker.

## Animation workspace (0.70 development)

Open **Animation** in Studio. The dope sheet shows transform rows and a pose row for configured rigs. Embedded clips and performance directions keep their own controls. Switch from an embedded clip to posing before editing a skeleton.

- Click a diamond to jump to a key. Drag across the frame ruler to select a time range across the displayed rows. Ctrl or Shift toggles individual keys. Click the row label to select its visible keys, or enable **All objects** to edit across objects. Drag to move and Alt-drag to duplicate. Snap sets the frame increment. Fit includes keys beyond playback end. Zoom centers on the playhead.
- For exact timing, enter an offset and choose move or copy. **Scale around playhead** multiplies the selected time distances by a positive factor, rounding to whole frames. Conflicting keys reject the whole edit. Undo restores all affected lanes together.
- In **Graph**, choose the track and X, Y or Z. For a pose choose pelvis translation or a joint rotation. Drag a graph point vertically or type a value at the playhead. A pose key stores the full pose on that track. Select diamonds before choosing an outgoing curve or setting P1 and P2 and applying Bézier. These are normalized value controls with fixed time positions at one third and two thirds, shared by the key's channels. The last key holds.
- In **Layers**, add a transform or pose layer. Set its absolute start and end, fade durations in frames, blend mode and weight. Insert keys on that layer in Graph. Layers run top to bottom. Add mode offsets translation and XYZ angles and multiplies scale relative to 1. Replace blends keyed channels toward their authored values. Pose layers affect pelvis offset and authored joints. Directions and IK run afterward. For a crossfade, overlap the layers and fade in the later replace layer over the earlier one. Mute layers to inspect the base.
- **Motion path** shows the selected origin in world space across the playback range, including parent animation. With a rig selected, use **Pick a joint** and click near a joint, or select its name. Drag a rotation ring to key the base pose. Select a mapped hand or foot IK handle to move a target in world space. Dragging updates the active base lock for its entire interval or creates a one-frame lock. Adjust its duration and pole in the character panel. Return to Object for normal transforms.
- Set **Onion ±** to a positive frame distance to see the previous skeleton in blue and the next in coral. Zero disables it. Guides are for editing only and stay out of camera previews and final output.

### Agent examples

Use hub_studio_edit with action update, projectId, current revision and an operations array. For example, with an existing position track on actor, move two keys together and change the outgoing interpolation of the first moved key.

```json
[
  {"op":"animate","id":"actor","patch":{"channel":"position","frames":[4,12],"action":"move","delta":2}},
  {"op":"animate","id":"actor","patch":{"channel":"position","frames":[6],"action":"curve","curve":[0.1,0.8]}}
]
```

Channels are position, rotation, scale and pose. Omit layerId for the base. Actions include copy with delta, delete, and retime with pivot, factor and optional delta. Curve choices are linear, hold, smooth, easeIn, easeOut or two values in [0,1]. A transform key may have a third element for its outgoing curve. Pose keys use the curve field. The object's interpolation remains the default.

An example object patch for a half-strength additive rotation follows. Preserve other layers when sending a replacement array. For pose layers use rig.layers and replace tracks with keys in the same format as rig.keys. Preserve the other rig properties. Use rig.contacts for IK.

```json
{"layers":[{"id":"turn","name":"Turn","enabled":true,"mode":"add","weight":0.5,"start":0,"end":48,"fadeIn":6,"fadeOut":6,"tracks":{"rotation":[[0,[0,0,0],"smooth"],[24,[0,0,30]],[48,[0,0,0]]]}}]}
```

Use hub_studio_read with projectId, objectId and frames for local blended transforms and worldPosition. Include joints set to true to compare solved skeletons. Request at most 180 path samples or five skeleton frames. Use pose mode for joint samples. There are up to 16 layers per stack, 10,000 keys per transform track and 6,000 keys per pose track. The existing scene size and 100-operation batch limits still apply. Layer ranges and IK intervals are independent of key retiming.

## Pass 32 — Transfer a performance

Add skinned GLB or glTF objects to the scene. Select the destination in the tree, open **Motion transfer & Blender rigs**, then choose the motion source and a clip or Studio pose. The same character can be both source and destination. Use **Check joint mapping** to see matches and skipped joints. Change individual destinations, skip unwanted joints and check again. Each destination takes one source. Manual overrides take priority, followed by mapped character roles and normalized names.

Choose the inclusive source range in project frames. For clips with timing metadata, **Use clip range** fills this in after checking the mapping. Set the destination start and hip travel scale, then **Bake to editable layer**. The target switches to pose mode. The new replace layer can be muted, faded, edited or undone. Underlying keys and source files are preserved. Rotation-only layers leave existing hip travel alone. Toggle **Hip travel** in Layers to include or exclude layer offsets.

The sampler converts joint changes through both rest orientations. Imported channels support dense floating-point LINEAR, STEP and CUBICSPLINE rotations and mapped hip translation. Other translation channels, object motion, scale, morph animation and sparse accessors are outside this transfer. Studio poses include solved joint rotations. Different proportions and starting poses can still require adjustment or contact correction. Transfers cover at most 6,000 frames and 500,000 source joint samples within the scene size limit.

For MCP, use hub_studio_action with projectId and current revision for every motion action. For example, first check the mapping with the following arguments.

```json
{"action":"mapMotion","projectId":"PROJECT_ID","revision":4,"sourceId":"actor","objectId":"double"}
```

Read sourceBones, targetBones, entries, unmatched, clips and clipEnds. Use glTF node IDs from that result. The following example changes one match and skips another. Use clip -1 for Studio motion. With an embedded clip, omitting end samples to its last supported channel time. The returned revision and layerId identify the edit.

```json
{"action":"transferMotion","projectId":"PROJECT_ID","revision":4,"sourceId":"actor","objectId":"double","clip":0,"start":0,"end":48,"at":12,"rootScale":0.9,"mapping":{"7":15,"8":null}}
```

## Pass 33 — Work with an existing Blender rig

Inspect a trusted local .blend file in the same panel, choose its scene and armature, and export a frame range to GLB. Add the exported rig to Studio, then pick its embedded clip as the motion source. For the reverse direction, choose **New .blend copy** as the destination, check the mapping and save. Studio uses the inspected file as the starting point and writes a separate output. Blender runs in the background with script auto-execution disabled and offline mode enabled.

1. Call hub_blender with action inspect and filePath. Poll action status using jobId from the returned id. Read selection.id, scenes and armatures.
2. Call hub_studio_action with action extractRig, projectId, revision, selectionId, scene, armature and optional Blender start and end frames. Poll hub_blender again. Use the completed filePath as the source of a skeleton in hub_studio_edit.
3. To apply directly, use mapBlender then applyBlender with the same inspected selection, projectId, revision, scene, armature and sourceId. Supply clip, start, end, at, rootScale and mapping as above. Mapping values are Blender bone names or null. Source frames use Studio fps. The destination at frame uses Blender timing, with fractional key times when rates differ. Poll hub_blender status for the new .blend filePath. Use cancel with jobId to stop an active job.

Use an editable armature with up to 512 bones. Extraction needs visible, bound meshes and a GLB within the 128 MB media limit. Applying saves a separate copy. The prior active action moves to the NLA stack with its slot and blend settings. A new Replace strip without extrapolation controls only mapped moving channels during the requested interval. Existing rotation modes are retained. The default root translation uses rest space. With `rootMode` set to `relative`, travel is the delta from the first offset added to the destination start pose. Constrained or driven targets and unsupported stacks can be refused. The worker checks sampled transforms before saving. Custom control rigs may need manual mapping. Linked dependencies remain external. Keep exported files available to projects that reference them.

## Pass 34 — Dense animation and storage

Scenes support 1,000 objects and eight million serialized characters. Individual track limits and the overall size limit both apply. Project history stores compressed snapshots and reads older uncompressed entries. New edits trim older undo entries at 25 steps or about 16 MiB of encoded history, keeping at least the latest step. The dope sheet pages 40 rows at a time. Closely spaced key markers share screen space. Zoom to edit individual keys. Range selection includes all keys in the chosen interval on the current page.

Large MCP scene responses include compact object summaries. Call hub_studio_read with projectId and objectId. Concatenate the returned json strings using nextOffset as offset until null, then parse the result. For keys, also pass channel (position, rotation, scale or pose), optional layerId and limit from 1 to 100. Restart paging if revision changes. The 2 MiB bridge message limit and 100 operations per edit still apply.

Automated checks run with node scripts/verify-studio-transfer.js and node scripts/verify-studio-scale.js. The transfer check needs a locally discoverable Blender installation.

See [Physics and interactions](studio-physics.md) for pickups, handoffs, seating, hinges, collision review and simulation.
## Camera evaluation and motion transfer in 0.73

Studio uses right-handed Z-up coordinates, local XYZ angles in degrees and quaternion product Qx Qy Qz. Blender cameras look along local negative Z with positive Y up. Use that product directly or convert its matrix to the desired Blender Euler order. To import world camera motion remove the parent transform first. Aim constraints affect the evaluated orientation. A level side camera at positive X looking at the origin was checked in a reopened blend with Studio angles [90, 90, 0].

Setting the scene camera changes an existing frame-zero cut and retains later cuts. An explicit shots list defines the whole edit. The last cut at or before the frame wins. Diagnostics report the start camera and subsequent cuts. Camera objects carry `studio_camera_id` and `studio_name` even when Blender disambiguates duplicate names.

MPFB detection uses the five-part spine. Choose `preset` of `standard` for one-to-one matching or `mpfb` to force the preset. Manual overrides reserve targets first. A spine rotation is divided among assigned segments in their rest bases. Limb pairs split axial twist and keep hinge swing on the first segment. Review weights, confidence and skipped bones before applying.

Hardware advice can recommend EEVEE for compatible GPUs. Automatic selection considers turntables and sequences of 24 or more frames at up to 16 samples. Explicit engine choices take precedence. Short shots can favor CPU Cycles due to startup and shader costs. Check the job device. Failed renders stop before mixing engines in a cached sequence.
