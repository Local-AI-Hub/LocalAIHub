# Pass 19 · Character generation and automatic rigging

**Decision:** Prefer an optional MPFB character template workflow for humanoids. Offer guided skeleton fitting and Blender automatic weights for clean T-poses only after mesh checks and user review. Keep TripoSR character reconstruction experimental. These scripts are a feasibility study. They add no runtime dependency or production UI.

## What ran locally

Windows, Blender 5.2.6 LTS, MPFB 2.0.16 and GTX 1060 6 GB. All runs used synthetic fixtures, offline Blender processes and existing local weights. Times are individual observations, excluding Blender startup.

- MPFB created a base body and applied the built-in Mixamo skeleton and weights in 1.53 s including add-on registration. Studio read 52 joints, suggested 16 body roles and identified five three-joint finger chains per hand. No facial morphs survived this simplified export. The test did not cover clothing, textures, facial rigging or other body shapes.
- A separate procedural T-pose toy provided ground truth. A small fitter used height, width, arm depth, shoulder elevation and lower leg bounds with fixed anatomical ratios for a 15-joint skeleton. Blender assigned automatic weights. Fitting through export took about 2 s on the original. This assumes upright, centered, symmetric anatomy, separated limbs and lateral arms. The width check cannot determine front versus back.
- The same toy rendered to one transparent 512 px frontal image was reconstructed by the Hub's [TripoSR](https://huggingface.co/stabilityai/TripoSR) worker. 96³ took 9.13 s for 8,092 triangles and 192³ took 10.29 s for 33,240 triangles. Both reported 251 MiB peak PyTorch allocation and 378 MiB reserved. These counters exclude driver memory. The runs used the existing compatible Forge environment.
- An initial axis error in the study fitter confused depth and width. The results below use spans measured directly from transformed vertices. Earlier results are excluded.

## Deformation test

All five assets had zero unweighted vertices. Studio opened each GLB in a fresh project, mapped its rig, keyed the left forearm and left shin separately at 60 degrees and baked 13 frames. Blender reimported the animation and measured peak world-space vertex displacement in each extremity region relative to rest. The table reports centimeters, with the toy variants normalized to 2 m tall.

| Source | Driven hand | Other hand | Driven lower leg | Other lower leg |
| --- | ---: | ---: | ---: | ---: |
| Original toy | 50.55 | 0 | 50.01 | 0 |
| TripoSR 96³ | 49.87 | 0 | 50.15 | 18.24 |
| TripoSR 192³ | 50.04 | 0 | 50.13 | 20.20 |
| Same 192³ mesh after separating feet | 50.04 | 0 | 50.13 | 0 |
| MPFB template | 41.97 | 0.05 | 49.85 | 0 |

The two raw reconstructions had 12 and 17 edges crossing the lower midline. A narrow mesh bridge visibly stretched between the feet. Removing vertices inside the known gap and filling the holes on a disposable 192³ copy eliminated the bridge and the measured crossover. This intervention uses prior knowledge of the fixture. Cutting there on arbitrary meshes could damage shoes, clothing or intentional connections. Higher resolution alone did not help. The other-hand measurement for MPFB was about 0.52 mm.

The test measures isolation under two rotations. It does not certify joint anatomy, plausible motion over full ranges, topology quality or retargeting accuracy. An export warning reported truncation to four weights on some meshes. The measurements include the resulting exported deformation.

## Product implications

1. Detect a compatible user-installed MPFB extension. Generate in an isolated Blender process, retain the editable source and import a separate skinned GLB. Keep the body template, wardrobe and facial targets distinct. Check redistribution terms before shipping any external data.
2. For imported meshes, preview orientation and scale, let the animator mark joints and confirm gaps, then bind a copy. Measure unweighted vertices, disconnected parts, likely bridges, joint reach and movement on the opposite side. Include an animated bend test before accepting the result. For this fixture the verifier uses >5 cm driven and <5 mm opposite displacement. These thresholds are specific to this study.
3. Treat neural skeleton prediction as a separate experiment. [UniRig installation instructions](https://github.com/VAST-AI-Research/UniRig#installation) involve specialized compiled dependencies. No UniRig benchmark ran here. Its fit on a 6 GB GPU is unknown.

## Reproduce

Use an empty scratch directory outside tracked source. For each Blender script run Blender with `-b --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 -P scripts/<script>.py -- <scratch>`. The scripts use fixed fixture names, so do not point them at a project directory.

1. For the optional template test, copy the installed MPFB extension to `<scratch>/user/extensions/blender_org/mpfb`, set BLENDER_USER_RESOURCES to the absolute `<scratch>/user` for the child process, and run study-template. No preference save is needed.
2. Run study-mascot. For the optional reconstruction tests invoke electron/helpers/studio_tripo.py with a job JSON containing source (toy.png), output (inferred.glb or dense.glb), mode (lowVram), resolution (96 or 192) and weights (verified local checkpoint). Use absolute paths and the environment from Studio discovery.
3. Run study-bind. Read the BIND rows. Missing optional inputs are skipped. The dense input also creates a separated copy.
4. Run `node scripts/study-rig.js <scratch>` with Blender discoverable. Check that the expected cases ran. DEFORM columns are in meters in the same order as the table. With all toy variants present, run study-compare using the printed studio subfolder as its argument for a three-way render.

