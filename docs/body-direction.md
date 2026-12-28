# Direct full-body movement

In 3D Studio select an upright, skinned character in pose mode. Open **Performance → Directed motion → Full-body performance**. Check the hips, leg and arm mappings in the character controls first. Set In and Out to include the entire action, up to 600 frames. At 24 fps, frames 0–47 give two seconds.

## Draft, review and apply

The walk speed ramps across the opening and closing steps. Step count, distance and time still refer to the whole path. Adjacent actions continue the previous body pose on its last frame or the following frame. Set `body.origin` to `absolute` to use the underlying pose instead. Motion outside the new interval remains editable. Path entries are relative world metres for travel and carry. Idle and gesture stay at the seam. Joint peaks compare consecutive active samples within the range. Check both sides of a deliberate transition separately.

Choose a motion and draft. Inspect tracking gaps, target misses, peak rotation and any warnings. Check the plan below the panel for constraints and changes across both range boundaries. Applying creates an editable direction on the selected actor. Undo restores the previous scene. Outside the range, the underlying pose and placement resume. For continuous travel, cover the full shot or coordinate subsequent placement. Optional blend frames return toward underlying motion and can loosen a contact.

For MCP, call **hub_performance_view** with action **body**, projectId, revision, objectId, frame, end and a body object. Use the returned `planId` with the same project, actor and revision for action `check`, then **hub_performance_edit** action direct at the same revision. For carry use action place with the draft ID, or supply both explicit plan and prop. An object can have 16 transform layers and a rig can have 100 directions. Shorten unusually dense drafts to fit the bridge.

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

For two cameras use motion stereo, with two synchronized clips of one performer. Set each inSeconds to the instant corresponding to the first scene frame, for example the same clap in each recording. Enter the optical center, a point on the optical axis and the vertical field of view in degrees (Studio convention). Use `fovAxis` of `horizontal` for horizontal measurements. Each view uses its own decoded pixel dimensions. A missing axis preserves the earlier equal-span calibration and issues a warning. World coordinates use meters and Z up. The optional up vector describes camera roll. Both views must share the same coordinate system. Use fixed cameras, a clear baseline and undistorted footage. Manual calibration and synchronization are the defaults. See [Two-camera setup and capture limits](#two-camera-setup-and-capture-limits) for optional `selfCalibrate` and `clapSync` settings.

```json
{
  "motion":"stereo",
  "cameras":[
    {"filePath":"<front video path>","inSeconds":0.5,"position":[0,-4,1],"lookAt":[0,0,1],"fov":60,"fovAxis":"vertical"},
    {"filePath":"<side video path>","inSeconds":1.2,"position":[4,0,1],"lookAt":[0,0,1],"fov":60,"fovAxis":"vertical"}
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

## Two-camera setup and capture limits

Manual calibration remains available. For automatic relative poses choose stereo and set selfCalibrate true. Supply two fixed cameras with their own fov and fovAxis, a measured lens separation baselineMeters and synchronized inSeconds. The Body Motion node accepts the same settings in options. Use an upright performer moving through depth with visible hips, shoulders and limbs. The installed capture Python needs NumPy and OpenCV. No downloads occur. The solve assumes centered pinhole cameras with negligible distortion. World orientation uses the estimated upright torso and front camera. Leave scale at 1 for the measured baseline.

Optional clapSync audio locates one isolated transient in the first eight seconds after each in-point. The hands setting instead detects a distinct wrist closure and reopening at 24 samples per second. Both align in seconds before sampling at scene fps. This estimates a constant offset only. Check for camera clock drift on long takes. Review sourceSeconds, inlier fraction, medianPx, p90Px, parallaxDegrees and the estimated cameras in diagnostics. Low reprojection error alone does not guarantee accurate world axes. Leaning, rolling shutter, occlusions or poor lens measurements can bias the solution. Use manual calibration when available.

In a 17-frame 480 by 270 dual-view source check, forward travel was 0.640 m automatically and 0.663 m manually for 0.667 m authored travel. Vertical displacement differed by about 0.10 m between methods. The automatic fit retained 126 of 148 observations with median residual 0.59 px. All frames had at least one incomplete landmark. These are fixture results only.

One camera supplies image-plane translation and relative limb poses. A person approaching 1.25 m and a camera moving the same distance toward a stationary person can produce identical spans. The single-view check recovered zero depth with apparent vertical movement. Shoulder orientation also varies with tracking. No uncalibrated forward travel or guaranteed heading is inferred. Prefer measured stereo or match a specific shot.

## Recorder preflight

Show the webcam preview and opt into Local preflight. Step out, set the empty background, then stand in view. Keep the camera and lighting fixed. Two small luminance samples in memory support contrast and duplicate checks. Preview fps comes from decoded frames. Low light, an unchanged image or a stalled stream prompt checks. Framing estimates a contrasting silhouette near the top or bottom edge. It cannot identify anatomy, distinguish a stationary subject from frozen imagery reliably, or guarantee final recorded fps. Hide preview or start recording to end sampling. No extra device stream, recording or upload is started.

## Reach and dialogue

Reach uses assist by default. Choose contactFrame within the draft or leave it near 85 percent. Beyond arm length, a bounded pelvis and spine hinge, countershift and foot IK reduce the miss. Check contactError, maxError, hingeDegrees and peakDegrees. The solver respects mapped limits and checks approximate trunk and ground clearance. This is not a whole-scene collision or dynamic balance simulation. Keep assist false for the earlier arm solution. Explicit pins take precedence. At a test target with a 316 mm arm-only miss, assistance reduced the maximum miss to 34 mm. A nearby target retained zero miss and a distant target remained unreachable.

For speech, supply timed English words and local audio together. The CPU alignment gate selects active frames near each word. A monotone duration and acoustic fit uses energy and zero crossings to time broad mouth shapes. It cannot reliably distinguish all phonemes, disambiguate noise or infer exact pronunciations. Optional cached Whisper word timing still works. No trained phoneme model is included. Lead shifts cues after alignment. Use zero for strict gap boundaries. Set alignAudio false for word timing alone. Explicit cues or phoneme frames take precedence over inference. Audio alone estimates opening and rounding. Review closures and edit cues as needed.

Focused checks use scripts/verify-external-queue.js with a disposable CPU scene and scripts/verify-batch-b.js with LOCALAIHUB_CAPTURE_PYTHON pointing to an existing capture interpreter. The latter tests synthetic timing and geometry, preview samples, and simulated GPU limits. Physical camera framing, real GPU recovery and production dialogue quality require separate verification.
