# Direct full-body movement

In 3D Studio select an upright, skinned character in pose mode. Open **Performance → Directed motion → Full-body performance**. Check the hips, leg and arm mappings in the character controls first. Set In and Out to include the entire action, up to 600 frames. At 24 fps, frames 0–47 give two seconds.

## Draft, review and apply

Choose a motion and draft. Inspect tracking gaps, target misses, peak rotation and any warnings. Check the plan below the panel for constraints and changes across both range boundaries. Applying creates an editable direction on the selected actor. Undo restores the previous scene. Outside the range, the underlying pose and placement resume. For continuous travel, cover the full shot or coordinate subsequent placement. Optional blend frames return toward underlying motion and can loosen a contact.

For MCP, call **hub_performance_view** with action **body**, projectId, revision, objectId, frame, end and a body object. Use the returned plan with action check, then **hub_performance_edit** action direct at the same revision. For carry use action place with both plan and prop. An object can have 16 transform layers and a rig can have 100 directions. Shorten unusually dense drafts to fit the bridge.

### Natural motion and corrections

Natural gait and gesture timing (`body.natural`, default true) uses measured leg lengths, a planted interval around each walking step, ankle roll, pelvic rotation, opposing shoulder motion and eased arm swing. Gesture accents include a wind-up and a delayed wrist response. Expressiveness ranges from 0 to 1 and defaults to 0.7. Keep the existing style, breathing and weight transfer controls for pace and character.

Limit poses and correct contact (`assist`) defaults on for walking, running, turning and gesturing. It estimates lateral load from mapped body parts during walking, leaves room for knee flexion, and moves free wrists outside a torso capsule. It also lifts low feet on capture or refinement when planting is enabled. Explicit contact targets take priority over wrist clearance. Rest-relative rotation caps are conservative estimates for spine, chest, head, neck, forearm, shin and wrist. Authored rig limits take priority. IK can still require larger angles. Check reach warnings and the transitions into and out of a plan. Collision review remains necessary for clothing, props and other actors.

Enable Coordinate face, gaze and posture (`coordinated`) to use the existing face director with the chosen emotion, look toward a reach target and add breath and speech accents. Custom face options override the defaults. For example, include `{"motion":"walk","natural":true,"assist":true,"expressiveness":0.65,"coordinated":true,"face":{"emotion":"warm","targetId":"partner"}}` as the body argument. Use the actual partner ID. Diagnostics include measured leg length, step distance, cadence and counts of adjustments. These settings affect new drafts. Existing performances stay unchanged.

### Paths and actions

A body example for a walk with dialogue and a hand pose follows.

```json
{
  "motion":"walk",
  "path":[[0,0,0],[0,-0.8,0],[0.5,-1.6,0]],
  "steps":6,
  "style":"normal",
  "balance":0.5,
  "breathing":0.35,
  "hands":[{"side":"left","gesture":"relaxed"}],
  "face":{"emotion":"warm","words":[{"word":"hello","start":0.5,"end":0.95}]}
}
```

- **walk**, **run** and **turn** use alternating foot targets with IK, lateral weight shift, torso rotation and opposing arm motion. Start with short level paths. Path coordinates are world-meter offsets from the initial placement. Without a path, distance follows the character's forward direction. Set follow to false to preserve facing. Yaw is additional turn in degrees. Turn defaults to 90 degrees. Range length controls speed. Steps controls cadence and stride length. Styles are normal, slow, heavy and energetic.
- **sit** and **stand** use seatHeight measured from the ankle plane to seated hips. Both start from the standing reference proportions. Position the actor in front of the seat. These actions do not detect furniture or collision.
- **reach** targets an object origin using targetId or a world point using target. **carry** requires a top-level prop, approaches it during the first 30 percent of the range and then moves the prop by the path or distance. Choose the nearer hand and keep the intended travel inside arm reach. The prop layer and actor direction apply in a single undoable transaction. They are separately editable afterwards. Use a grip gesture for fingers. The baked grip is positional and does not simulate friction or collisions.
- **idle** shifts weight. **gesture** adds an arm beat. Optional gestures, breathing, hands and face can accompany other actions. Use the advanced body options field for two hands, finger curl overrides, recorded hands or captured facial speech. For example, use `{"hands":[{"side":"left","capture":true},{"side":"right","gesture":"point"}],"face":{"capture":true,"emotion":"warm"}}`. Each capture stage uses the linked reference and runs sequentially. The resulting keys share the scene frame range. Review wrist axes and the face mapping before applying.

## Calibrating cameras

Single-camera capture uses the linked reference, MediaPipe pose task, confidence threshold, crop, mirror, smoothing, yaw and scale. Select a calibrationFrame with clearly visible shoulders and hips. The hip center at this frame establishes zero travel. Projected torso size sets the scale of lateral and vertical motion. Motion toward the camera is ambiguous in this mode. Disable root for in-place movement. Short gaps interpolate between reliable detections within maxGap. Longer gaps use earlier tracking or the underlying pose. Check missing and partial samples carefully.

For two cameras use motion stereo, with two synchronized clips of one performer. Set each inSeconds to the instant corresponding to the first scene frame, for example the same clap in each recording. Enter the optical center, a point on the optical axis and the field of view across the longer image dimension. World coordinates use meters and Z up. The optional up vector describes camera roll. Both views must share the same coordinate system. Use fixed cameras, a clear baseline and undistorted footage. No automatic camera calibration or audio alignment runs.

```json
{
  "motion":"stereo",
  "cameras":[
    {"filePath":"<front video path>","inSeconds":0.5,"position":[0,-4,1],"lookAt":[0,0,1],"fov":60},
    {"filePath":"<side video path>","inSeconds":1.2,"position":[4,0,1],"lookAt":[0,0,1],"fov":60}
  ],
  "confidence":0.55,
  "tolerance":0.12,
  "maxGap":4,
  "smoothing":0.3
}
```

The tracker resamples each stream at scene FPS. Each accepted point is the midpoint between closest positions on the two viewing rays. Points behind the cameras, nearly parallel rays and separations beyond tolerance in meters are rejected. Review rejected landmarks before trusting reconstructed depth. The system infers limb directions and pelvis travel. Axial twist, hidden joints and multiple people remain ambiguous.

## Assistant review and corrections

Use the reference sheet and rendered comparison tools described in [Performance](performance.md). The user or a vision-capable assistant interprets the pictures. Studio does not select or contact a vision provider. Use the plan check, peak frame, tracking gaps, slide warnings and contact misses to select close-up frames. To revise, pass the prior plan alongside body with motion refine, keeping the same frame and end. In the panel select **Correct current plan**. Each correction adds local degrees or world pelvis meters with an optional falloff radius. A temporary pin aims the specified extremity at an absolute world target with a nonzero bend direction.

```json
{
  "motion":"refine",
  "spikeDegrees":45,
  "plant":true,
  "corrections":[{"frame":12,"radius":5,"rotations":{"spine":[4,0,0]},"offset":[0,0,-0.02]}],
  "pins":[{"end":"leftHand","start":10,"until":14,"target":[0.4,-0.3,1.35],"pole":[0,1,-1]}]
}
```

Use spikeDegrees to replace isolated joint outliers between consistent neighbors. Zero disables repair. Automatic planting estimates support from low ankles, limits pelvis height to leg reach and applies bounded balance correction. Check foot slides and extreme poses after refinement. Tight joint limits or pre-existing contacts can override the generated motion. Use directionId with direct to replace an existing direction. Repeat review on the new revision.

Run **npm run verify:body-direction** for synthetic capture, local MCP processor and headless Blender checks. The automated camera tests inject deterministic observations. Real tracking needs the local MediaPipe setup.
