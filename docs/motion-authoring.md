# Reference animation for people and AI assistants

See [Performance in 3D Studio](performance.md) for synchronized footage, range edits and MCP render comparisons.

Use this workflow with any image-capable assistant or human animator who can inspect stills and run local commands. A text-only assistant needs pose observations from someone who can see the images. No video API, remote service or model download is required. The scripts run from the repository with Node dependencies installed and Blender 5.2 on PATH.

## Protect the production

Work in a separate private directory. Keep source video, reference sheets, rig maps, pose plans and renders out of version control. Use a disposable local copy of the character. Run Blender in background with automatic scripts disabled. Inspect only material the owner authorized. Never send private references to a provider without permission. The commands below use new output names. Keep source projects unchanged.

## Prove the setup

From the repository root run the following commands in PowerShell. Replace the work path with an empty private folder.

```powershell
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $work
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/motion/verify.py -- "$work/practice.blend"
blender -b --factory-startup --disable-autoexec "$work/practice.blend" --python-exit-code 1 -P scripts/motion/author.py -- scripts/motion/practice.json "$work/action.blend"
blender -b --factory-startup --disable-autoexec "$work/action.blend" --python-exit-code 1 -P scripts/motion/review.py -- scripts/motion/practice.json "$work/review"
```

The synthetic skeleton dips at frame 25 and returns at 49. Its pelvis falls by 23 cm. Each ankle stays within 1 mm of its target throughout. The practice fixture has no camera or character mesh, so review produces measurements only. A production scene with an active camera and review frame numbers also produces Workbench images. For a second angle, change the camera in another working copy and use a new review directory.

## Read the performance

1. Make an overview with `node scripts/motion/sheets.js input.mp4 private-overview 0 8 4`. The final three arguments are start seconds, duration and samples per second. Use a fresh directory per call. Confirm orientation and whether the source is mirrored.
2. Read each 4 by 3 sheet left to right, then down. Count samples from zero across sheets. Approximate time is start plus sample index divided by rate. Ignore unused final tiles. Verify critical timing against source timestamps for variable frame rate video.
3. Write a beat list. For each beat record time, support foot, pelvis position, facing, torso lean, gaze, left and right hand targets, contacts and confidence. Distinguish observations from estimates. Hidden feet are hypotheses. Do not mirror anatomical left and right just because a subject faces the viewer.
4. Resample each rapid transition at 12 to 24 samples per second. Mark anticipation, deepest compression, first release, weight transfer, landing and settle. Preserve long holds by duplicating the pose at both ends. Allow gaze and shoulders to lead a turn.
5. Measure the target rig in its rest pose. Use its proportions and establish a ground plane. Keep planted ankle targets constant until release. Allow a brief lifted arc during a step. Check how far the wrist can reach before moving a shoulder or the pelvis. Recheck contacts after any change to the root.

## Encode the plan

Copy `scripts/motion/practice.json` privately. Map each semantic role to the actual bone name. The adapter assumes a local armature with a parentless root, ordinary inherited rotations, upright rest pose, Z up, forward along negative Y and anatomical left along positive X. Use meters in armature space. The hand landmark is a finger base beyond the wrist. Map spine to the torso pivot and neck to the head turn pivot. Control rigs, twist constraints, drivers and differently oriented skeletons may need a custom adapter. Inspect the evaluated result.

Each key is a flat row of 20 numbers.

| Positions, counting from 1 | Meaning |
| --- | --- |
| 1 | Seconds from zero, strictly increasing |
| 2–4 | Pelvis midpoint XYZ |
| 5–8 | Heading, forward lean, head turn relative to heading, absolute head pitch in degrees |
| 9–11 and 12–14 | Left ankle XYZ and left wrist XYZ |
| 15–17 and 18–20 | Right ankle XYZ and right wrist XYZ |

Unwrap heading across turns, for example 175 to 185. Keys are interpolated with cubic tangents that flatten at reversals. The two-bone solver uses the rest lengths and fixed bend preferences. It clamps unreachable targets. Feet follow heading, so a stationary ankle alone cannot guarantee a planted sole. Hand direction is approximate. The baker starts a new body action, keeps the previous active action as a data block, disables NLA playback on that armature in the copy and resets its pose. It does not merge facial or finger animation.

## Evaluate and revise

Supply one-based inclusive contact intervals under contacts and camera sample frames under review. Run the author and review commands with the private rig and plan. Check maximum reach shortfall, measured ankle displacement, knee angles and neighboring frames. Inspect silhouettes, floor penetration, foot rotation, seat contact, elbow flips and balance from two angles. Compare source and render at normal speed and slow motion. Change the smallest set of poses that fixes the issue. Re-bake to a new file and verify unaffected holds. Record the source interval, inferred details, measured errors and remaining defects. A plausible interpretation from one camera carries no guarantee of true depth.
