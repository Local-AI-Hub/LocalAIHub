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

The first implementation supports up to 512 joints per skin, 600 body keys, 200 contacts, 100 local poses and one million joint samples per character per render. The general Studio scene length and storage limits also apply. Constraints, drivers and control rigs specific to Blender remain in Blender.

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
