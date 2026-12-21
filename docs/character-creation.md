# Character creation and rigging

See [Reusable Studio characters](character-packages.md) for modular figures, rigged imports, clothing, face bindings and portable looks.

Open **Characters, image to 3D and mesh cleanup** in Studio. All workflows create new files. Import the completed character before starting another job, or keep the GLB in Outputs. The standard Studio Blender handoff can create a separate editable scene.

## Create a character with MPFB

1. Link Blender in the Library. Install the MPFB extension in that Blender version through Blender Extensions. Select **Check local setup**. The Hub looks for the standard Windows blender_org extension under the active Blender version, including Steam installations. Custom extension repositories are not searched.
2. Under **MPFB character creator**, adjust body shape, outfit, colors and roughness. Sliders are normalized MPFB parameters. Height is not a measurement in meters.
3. **Save template** records the current settings locally. A template can be loaded and changed before regenerating. A Studio profile instead stores adjustments to a rig that already exists.
4. **Build character** uses an isolated copy of the installed extension, the MPFB Mixamo skeleton and its weights. Long and short outfits are raised, colored regions of the same skinned surface. There is no loose fabric simulation or external garment library. Shape settings are baked. This workflow does not generate facial morphs, hair or detailed eyes.
5. Review the bend tests and add the character. Its suggested joint map is already attached in pose mode. Check finger axes and range of motion on your animation.

## Fit a static model

Choose an upright, symmetrical A-pose or T-pose in GLB or glTF. Prefer one closed mesh with arms extended sideways, separated feet and no accessories bridging limbs. Use at most 200,000 vertices. Existing skins, morph targets and animation are excluded.

Choose **Guided humanoid rig** and **Analyze and suggest joints**. The Hub centers the mesh, grounds the feet and scales the working copy to two meters. Automatic orientation compares horizontal spans. It cannot determine which way the character faces. Use a manual turn around Z if necessary and analyze again. The front projection shows sampled vertices with editable mirrored joint markers. Depth is measured along Y. Review the elbows, wrists, leg spacing and knee height before fitting.

**Fit skeleton and test bends** creates a 15-joint biped with Blender automatic weights. The hand and foot bones support contact editing. There are no individual finger joints on this fitted skeleton. The template workflow above includes fingers.

## Experimental image to character

Choose an isolated T-pose image with a transparent background, check the local TripoSR setup, and select the environment, mode and resolution. Open **Experimental image to character**. Reconstruction runs before fitting. Use **Use unrigged copy for guided fitting** to adjust the resulting geometry without repeating inference. Review the orientation before accepting the automatic fit.

Lower midline crossings can indicate a fused foot bridge. They can also indicate intentional geometry. After checking that a gap belongs there, the optional repair cuts a narrow strip around X = 0 below a chosen Z height, caps the openings and recalculates normals. The operation requires a closed input, rejects large cuts and checks for remaining crossings, non-manifold edges and changed component count. It can still damage shoes or clothing. Always inspect the copy.

The worker reimports the output GLB and measures endpoint regions during separate 60-degree forearm and shin bends. It flags driven displacement below 5 cm, opposite-side displacement above 5 mm, missing weights and topology concerns. These are screening thresholds. They do not certify anatomy or prevent clipping. Importing flagged results requires explicitly accepting the warnings.

## MCP

Use `hub_studio_generation`. The `discover` result includes mpfb, blenderReady, environments and modelReady. Example creation request:

```json
{"action":"character","character":{"height":0.6,"muscle":0.55,"gender":0.5,"weight":0.5,"proportions":0.5,"outfit":"long","skin":"#ab7555","top":"#237276","bottom":"#344563","boots":"#463520","roughness":0.6}}
```

- Use `saveCharacter` with a name and character object. `characters` lists reusable settings. Pass the selected character object to the creation request.
- Use `analyze` with filePath and yaw (auto or 0, 90, 180, 270). Poll `status` with jobId. Review rig.front, rig.marks and rig.after. Use `fit` with the same filePath and yaw, plus any edited marks. Optional repair uses gap (half-width in meters), cutHeight and confirmRepair set to true.
- Use `imageRig` with an image filePath, environment, resolution and mode. The completed job includes unriggedPath for subsequent analysis and fitting.
- Poll all jobs until completed, canceled or failed. Use `cancel` while running. Inspect rig.tests, rig.warnings and rig.passed. Use `import` with jobId, projectId and the current revision. Pass acceptWarnings only after reviewing the warnings.

## Automated verification

Run `node scripts/verify-studio-generation.js`. Set HUB_TEST_MPFB=1 for local extension checks. For the original [study fixtures](rigging-study.md), set HUB_TEST_BIPED to the dense reconstruction and HUB_TEST_IMAGE_RIG to the source toy PNG with HUB_GENERATION_TEST_HOME pointing to a Hub installation with compatible Forge and cached weights. These optional checks exercise reconstruction, diagnosis, unconfirmed repair rejection, repair, bend testing and character import through the agent operation handlers.
