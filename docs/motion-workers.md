# Motion capture and evaluated Blender QA

## Capture setup

MediaPipe remains the fast CPU option and the face capture path. Studio Performance offers optional SAM 3D Body for one visible person and one or two fixed cameras. It needs CUDA. Obtain [individual model access](https://huggingface.co/facebook/sam-3d-body-dinov3) and review [SAM](https://github.com/facebookresearch/sam-3d-body/blob/main/LICENSE), [DINOv3](https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md) and applicable MHR asset terms. Local confirmation is an attestation. Hub does not use account credentials or distribute model files.

Choose a trusted local folder containing the following pinned Windows layout.

- env/venv with Scripts/python.exe, pyvenv.cfg and Lib/site-packages
- third_party/sam-3d-body
- models/sam3dbody with model.ckpt, model_config.yaml and assets/mhr_model.pt
- models/torch/hub with facebookresearch_dinov3_main and checkpoints/fasterrcnn_mobilenet_v3_large_fpn-fb6a3cc7.pth

The supported CPython 3.12.16 environment uses Torch 2.7.1+cu126 and torchvision 0.22.1+cu126. See [the lock file](../electron/services/samRuntime.lock.json) for package versions, SAM revision, source and model hashes. Check compares installed distribution names and versions. It does not authenticate every installed dependency file. Use only a trusted installation. Link keeps everything external. Install creates an isolated Python launcher and references the existing dependencies and weights. Repair needs a restored matching installation. Disconnect removes the link. No inference is performed by Check.

## Editable capture

1. Choose a mapped pose-mode skeleton, link a take, select Body capture and SAM. Use up to 600 frames. Set measured height or a known camera baseline for scale. Keep the whole person visible. For stereo use matching in-points, clap synchronization or manual calibration. Supply known lens FOV and axes where possible. Automatic calibration needs varied depth, good correspondence and an upright subject.
2. For MCP use hub_performance_view with action body, backend sam, projectId, revision, objectId, frame, end and a stable requestId. Example body for a linked take is `{"motion":"capture","trackHands":true,"heightMeters":1.76}`. For stereo use motion stereo with two cameras, selfCalibrate and baselineMeters or measured height. Manual cameras take position, lookAt, up, fov and fovAxis. Positions are in a common Z-up coordinate system.
3. Monitor id with hub_worker_jobs status. Settings → Jobs also supports cancellation and explicit resume. A complete observation is verified by camera key, exact frame index, shape and checksum. Resume decodes the interval but only infers missing or damaged records. A recorded detection failure is a valid missing observation. Solve restarts from observations. A new requestId allows changing solve settings while retaining matching observations. Even a cached job currently requests GPU admission.
4. Use hub_performance_view draft with planId, original projectId, revision, objectId and offset/limit. Use check, then hub_performance_edit direct. Source changes invalidate drafts. The motionCapture3D and bodyMotion nodes emit motion and report artifacts. Apply to the same upstream scene and actor. Use existing Blender rig mapping and apply-to-copy for interchange.

Monocular depth, inferred focal length, ground, finger axes and stance are estimates. The solver uses visible landmarks, robust temporal smoothing, segment constraints and a torso clearance proxy. It cannot guarantee correct twist, planted contacts, occluded hands, collision-free skin or rig-specific constraint behavior. Inspect turns and correct keys before relying on the result.

## Evaluated Blender QA

Inspect a trusted local .blend, choose a scene, armature and inclusive frame interval (2–3000 frames). In Studio or Blender controls use motion QA. In hub_blender or hub_studio_action use motionQA with selectionId, scene, armature, start, end and qa. Example options for an annotated left plant are `{"plane":{"point":[0,0,0],"normal":[0,0,1]},"heightMeters":1.76,"plants":{"left":[[2,8]]},"map":{"leftFoot":"Foot.L"}}`. Omit plants to infer stance. An empty side array denotes no plants on that side. For a moving platform replace plane with surface set to its object name. The support is its local XY plane. Set soleMeters for bone height above support. The blenderMotionQA pipeline node accepts these options and requires a trusted source.

Reports contain peaks, gait, stance intervals and up to 2,000 findings per actor. The issue count includes overflow. Use hub_blender motionReport with jobId, offset and limit (1–250) to page through stored findings. Frame times are seconds from the first sampled frame. Missing checks yield incomplete unless a deviation needs review. No corrections are applied.

An expanded QA request can use these options.

~~~json
{
  "plane":{"point":[0,0,0],"normal":[0,0,1]},
  "heightMeters":1.8,
  "heading":[0,1,0],
  "stanceFraction":0.32,
  "actors":[{"actor":"Guest","map":{"hips":"Pelvis"}}],
  "colliders":["Counter"],
  "contacts":[
    {"role":"leftHand","object":"Cup","start":12,"end":18,"offset":[0,0,0.05],"limit":0.04},
    {"role":"hips","object":"Seat","start":1,"end":8,"offset":[0,0,0.12]}
  ],
  "props":[{"kind":"door","object":"Panel","start":1,"end":8}],
  "references":[
    {"role":"head","start":2,"end":2,"position":[0,0,1.6]},
    {"role":"head","start":3,"end":4,"direction":[0,1,0],"limit":20},
    {"object":"Face","shape":"MouthOpen","start":5,"end":6,"value":0,"limit":0.1}
  ],
  "intentional":[{"metric":"rotation speed","role":"leftHand","start":12,"end":14}]
}
~~~

Up to three additional actors inherit the shot interval and support. Specify other settings per actor. Heading uses the moving support frame or world space for a fixed plane. Supply a lateral stance limit as a fraction of height. Without heading the thigh or hip axes give an estimate. Inferred contacts, apparent flight and single-frame reversals can be legitimate. A named intentional interval suppresses only that exact metric and role. Peaks and suppressed counts remain available.

Contact offsets use meters along the target's rotating axes. Mark intervals when a prop or door should stay still. Mesh tests use joint points inside evaluated bounds and nearest surface normals, with a bounded box fallback. Open surfaces and reversed normals can mislead. Torso capsules approximate self and other actor collisions. These tests cannot certify collision-free skin or grasp quality.

Provide expected positions in world meters, gaze as a world direction for the selected bone's positive Y axis, or expected shape-key weights over inclusive intervals. Use known dialogue or viseme timings to supply mouth targets. No automatic speech alignment, frozen-performance judgment or inference of acting intent is made from a scene alone. Reduce the range when the combined rig and object sample budget exceeds 110,000. Interrupted QA evaluates the interval again.

Run node scripts/verify-motion-workers.js with local Blender for tiny evaluated scenes and substituted inference. This test does not measure SAM accuracy or exercise a GPU.
## Clean Windows setup from the matching Hub source

An existing working link needs no upgrade. For a fresh installation use Node with the repository dependencies installed, Windows x64, Git, uv 0.14.0 on PATH and a trusted new local directory. Keep at least 15 GB free plus space for package caches. The following steps are for a person with their own access to each component.

1. Run `node scripts/prepare-sam-runtime.js --plan` from the repository root. This offline command prints the 67 package pins, Python version, source and model hashes. Use a fresh folder such as D:\SAMBody. Leave env absent.
2. Obtain the authorized model.ckpt, model_config.yaml and assets/mhr_model.pt from the approved [model repository](https://huggingface.co/facebook/sam-3d-body-dinov3) and arrange them under models/sam3dbody. Use your provider's access process outside Hub. If the MHR file is unavailable or its terms unclear, stop. No right to redistribute the MHR asset is assumed. Obtain the [TorchVision detector](https://download.pytorch.org/models/fasterrcnn_mobilenet_v3_large_fpn-fb6a3cc7.pth) separately in models/torch/hub/checkpoints.
3. Populate the two source trees. The SAM pin was recorded with Windows line endings, DINOv3 with LF. The DINOv3 cache supplied no Git commit. The command below selects a historical candidate around the snapshot date. Only the exact content hash is accepted. If the candidate differs, check source packaging and line endings or select another official snapshot matching the printed pin. Do not change the lock.

```powershell
$root = 'D:\SAMBody'
$sam = Join-Path $root 'third_party\sam-3d-body'
$dino = Join-Path $root 'models\torch\hub\facebookresearch_dinov3_main'
git clone --no-checkout -c core.autocrlf=true https://github.com/facebookresearch/sam-3d-body.git $sam
git -C $sam checkout --detach b5c765a0d89d789985e186d396315e7590887b94
git clone --no-checkout -c core.autocrlf=false https://github.com/facebookresearch/dinov3.git $dino
$revision = git -C $dino rev-list -1 --before=2026-12-28T19:11:48Z origin/main
if (!$revision) { throw 'No candidate source revision found.' }
git -C $dino checkout --detach $revision
```

4. After reviewing and authorizing the local sources and licenses, run `node scripts/prepare-sam-runtime.js --install-authorized D:\SAMBody`. It checks the supplied model and source hashes before invoking uv, refuses an existing env, installs managed CPython 3.12.16, the pinned CUDA wheels and PyPI dependencies, then verifies the runtime. The antlr4 Python runtime builds from pinned source with the installed setuptools. This command needs network access to dependency providers. No model download or credential input is part of this command. If interrupted, retain the assets and move the incomplete env aside before retrying. Use `node scripts/prepare-sam-runtime.js --verify D:\SAMBody` for an offline recheck.
5. Use Studio Performance setup to confirm individual authorization, Link installation and Check files. A matching file inventory does not establish CUDA compatibility. The package pins identify versions, not individual wheel digests.

## SAM stereo and resource diagnostics

The original epipolar calibration runs first. If inconclusive, SAM alone can fit two cameras using complete confident shoulder-to-ankle observations and 3D segment votes. Allow several seconds of varied upright motion. Known FOVs remain fixed. The fallback estimates a bounded subframe correction for the second view. It cannot repair a gross sync error. The method sam-body-v1 reports raw pixel errors separately from normalized body support. Held-out blocks test camera consistency on the same take. They are not independent ground truth. Support requires under 1% of projected shoulder-to-ankle span and at least 6 degrees parallax. Review the fitted lenses and motion before applying.

Tracking ETA starts after three post-load intervals, uses up to nine intervals and excludes the solve. Worker Settings allows a SAM startup RAM reserve in MiB. Zero warns only. A positive reserve requires that much available memory plus an estimated 5120 MiB startup allowance. This check runs before inference, skips fully cached solves and cannot guarantee peak memory use.

