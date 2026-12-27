# Create a human from photos or video

Open **3D Studio → Characters, image to 3D and mesh cleanup → Create a human from photos or video**. The existing object, visual hull and creature workflows are independent.

## Capture

1. Use one upright person facing the camera. Include shoes and hair with a little margin. Aim for a level camera, diffuse lighting, a plain background, straight arms angled away from the body, open hands and separated legs.
2. Choose a front photo or a front-facing interval of a video. The video scanner compares 2–12 evenly spaced frames over 0.1–120 seconds. It scores separation, exposure, sharpness and clipping. It does not identify people or guarantee a frontal pose.
3. Optionally add a full-body profile facing left, a back view and a neutral frontal face close-up. Hold the same pose and keep framing consistent. Covering the torso with the arms in profile can distort depth estimates.
4. Select subject isolation for a busy background, alpha for a cutout or border for a solid background. Automatic uses alpha or border. Subject isolation needs the local U²-Net model. The TripoSR or Forge Python environment supplies Pillow, SciPy and NumPy. MediaPipe body and face models from Capture setup are optional. Blender is required for the final package.
5. Choose **Review capture**. Check the silhouette, warnings and suggested views. Select a guide and click its intended height or enter overrides under **Landmarks and appearance**. Review again after changing inputs. Set height explicitly for metric scale. The default is 1.75 metres.
6. Choose **Build fitted character package**. Inspect any warnings before adding the actor. The package appears in the character library. It contains likeness data and should be treated as private.

## MCP

Call `hub_studio_generation` with `action` of `reviewHuman` or `human`, `filePath` of the local front photograph or video, and optional `name`, `environment`, `mode`, `resolution` and `human`. Poll `status` with the returned job ID. A review returns measurements and a mask outline without publishing a package. A build also returns the file path, rig, expression bindings and diagnostics. Use `import` with the current project ID, revision and completed job ID. If warnings are present, review them before setting `acceptWarnings`. Use `packages` or `openPackage` for reuse. Cancel with the active job ID.

Example of the nested `human` options for a transparent still

```json
{
  "height": 1.8,
  "isolation": "alpha",
  "landmarks": true,
  "tripo": false,
  "guides": {"hip": 0.51, "depthScale": 1.03},
  "sleeves": "short",
  "hem": "long",
  "hair": "auto",
  "beard": "auto",
  "accessory": "none"
}
```

- Optional `side`, `back` and `face` are absolute local image paths. Set `video` to true with `start`, `duration` in seconds and `count` for front-frame selection. Use `threshold` from 0.01 to 1 to refine segmentation.
- Height ranges from 0.9 to 2.4 metres. Position guides measure fractions down from the crown. Chin 0.09–0.20, shoulder 0.14–0.29, hip 0.40–0.62, knee 0.65–0.84 and ankle 0.85–0.96 must leave room for adjacent joints. Shoulder width 0.15–0.34 and arm length 0.23–0.43 are fractions of height. Depth scale ranges from 0.7 to 1.4.
- Hair accepts auto, none, short or long, with optional six-digit hex `hairColor` including #. Beard accepts auto, none, short or full. Sleeves and hem accept auto, short or long. Accessory accepts none or glasses.
- `landmarks` defaults to true. With no local detectors, check the estimated guides carefully. A face close-up requires successful face detection. Without it the worker falls back to the front view.
- `tripo` defaults to false. Enabling it on build adds single-view depth samples from a verified local checkpoint. Review skips neural reconstruction. TripoSR runs separately from MediaPipe and Blender. Use CPU mode if CUDA is unavailable.

## How the fit works

Normalized silhouette heights and per-row centers register the views under a weak perspective approximation. The fitter combines measured widths and estimated depths with bounded anatomical proportions. The side image has priority over optional TripoSR depth. The rest mesh uses independent closed sections in an A-pose with elliptical limbs, palms, separate modeled fingers and shoes. Sections overlap at joints. This is a skinned character rather than a continuous sculpt.

The head uses a contoured grid and optional interpolated face depth samples. An embedded 1536-pixel square UV atlas blends the face, torso and trouser projections. Unseen surfaces use sampled colors. A single profile is shared across both sides. A fitted hair cap, beard relief, sleeves, trouser length and optional glasses approximate appearance. Loose garments, arbitrary accessories, hair strands, exact unseen anatomy and precise camera calibration are outside this fit.

## Phase 15 anatomy and movement

New human fits use 54 joints, including an upper spine, clavicles, arm twist helpers, wrists and three segments per digit. Studio distributes twist and drives shoulder, elbow and knee volume corrections from the solved pose. Explicit helper keys and corrective weights take priority. Other applications can use the exported bones and morphs, but Studio's procedural rules need to be baked into motion for playback elsewhere.

The face has openings with deforming lid and lip edges, separate eyes with movable irises, teeth, tongue and a mouth interior. Landmarks guide eye and mouth height when available. The 53 expression targets include independent left and right controls. Jaw motion uses shape keys. The fit estimates depths and uses generic oral geometry and iris color. Check a profile, closed eyes and speech before production. A tight portrait can still leave shadows or photographed features on moving skin.

Under **Hands and grips**, choose a hand, inspect the proposed joint IDs and draft a gesture. Spread fans the fingers. Frames to close interpolates from open. Grip diameter in centimetres estimates the default curl. Individual finger values override the estimate and three joint values override the finger. Use a grip target and offset to track a prop with the wrist. This does not solve collisions or detect the shape of a handle.

With `hub_hand_animation` use `action: "gesture"`, `gesture: "grip"`, `diameter: 0.045` in metres, `closeFrames: 6`, `spread: 0.15` and optional `jointCurls: {"index":[0.2,0.5,0.7]}`. Include the actor, side, revision and frame range. Confirm the plan before applying it.

The Blender worker reopens its GLB, checks all expected parts and weights, measures section depths and tests isolated shoulder, elbow and knee bends on both sides. It also curls each digit, checks neutral shape values and measures target displacement in the reimported geometry. Inspect job.rig.testsPerformed for fingerTests and targetTravel in metres. The package retains warnings and measurements. These tests cannot certify likeness, natural deformation or contact-free clothing.

## Verification

Set `HUB_GENERATION_TEST_HOME` to a local Hub data root with the TripoSR environment and link Blender. Run `npm run verify:human` for the isolated MCP and headless Blender checks. The full `npm run verify:reconstruction` suite includes them when the data root is configured. Fixtures are synthetic and disposable.

## Humanoit 1.3.0

Humanoit is an optional local editor. Install Node.js 22.18 or newer with npm. Store can install the pinned source and locked dependencies or link an existing trusted checkout with dependencies installed. Linking authorizes execution of that checkout. Select its folder containing package.json.

Under Library settings, **Run official setup** opens Humanoit's interactive terminal. Choose a private asset location outside the checkout, read the publisher terms and decide personally whether to accept. An existing prepared checkout can skip this step. **Verify character assets** loads the model and materials using upstream verification. Launch builds the local web editor on first use and opens the official preview on loopback port 5848. Stop the editor before changing the installation. Disconnect preserves files. The optional Companion is outside this integration.

The **Humanoit Character** pipeline node creates a fresh measurement fit and returns a reduced Mixamo GLB plus a report. Set height and shoulder width in centimeters, muscularity, A or relaxed pose, solid hex material color and facial shapes. Use Mesh Output to save the binary or Scene Assembly to use the mapped actor. Check the achieved height in the report. The fit is approximate. Disabling facial shapes can trigger Studio review. Use the external editor for detailed edits and import a reduced export through Mesh Input and Character Preparation. The pipeline does not read unsaved editor state, fit photographs, or export a complete wardrobe or dental system.

MCP clients can discover humanoit via hub_tools, install, launch headlessly or stop via hub_tool_action, then discover humanoitCharacter with hub_node_types. Local trust, publisher acceptance and disconnect stay in the app. The editor source license does not cover all assets. Review [upstream notices](https://github.com/azakhary/humanoit/blob/36021fae83065b0112b2a4b4ccc165bb79826857/LICENSES.md) and [publisher terms](https://www.unrealengine.com/eula/unrealengine) before use or redistribution.

## Captured body orientation

Capture uses the hip and shoulder pairs to resolve pelvic and upper-body orientation before limb aiming. Place left and right thigh and arm joints correctly in the rig map. Use a mapped spine and neck or head for independent shoulder twist. Short gaps use capture interpolation and longer gaps hold the last reliable pose. Automatic single-camera calibration prefers an in-frame torso near the typical apparent size with visible ankles. Earlier frames hold translation. Set a calibration frame explicitly to filter in both directions. Camera motion, depth travel and subject scale remain ambiguous with one view. Inspect root holds, fast changes and foot contact before applying a plan.
