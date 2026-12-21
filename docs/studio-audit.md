# 3D Studio audit | December 21, 2026

> Historical assessment before the follow-up changes. All eight reproduced Studio findings have since been addressed. See [Studio production](studio-production.md) and [Studio pipelines](studio-pipelines.md) for current behavior.

Scope covers Studio in the 0.70.0 working tree, the shared editor services, the assistant interfaces and the pipeline boundary. Tests used disposable local projects. The live installation was queried for its pipeline catalog. The implementation tests ran against source through isolated services, MCP, React server rendering and headless Blender. No interactive Windows, WebGL or installer test was performed.

## Changes verified in this pass

- Delayed handoffs now preserve the last held transform. A second hinge uses the held position and orientation as its starting pose. The regression checks sample the timeline, undo and redo, open a legacy scene and inspect the exported Blender transforms. Old scene files are left untouched on open. If their solver inputs are unavailable, Studio retains the saved samples.
- Layout tools explain how to remove a controlling attachment or hinge before editing. Array remains a static layout operation. The regression test checks the message and separately exercises static arrays.
- The optional exposure adjustment measures successive one-stop changes, up to four stops, and stops when exposure passes or stops improving. The bright test shot went from 65.8% clipped to 15.6% at minus two stops. One stop had left 42.4% clipped. The frame report retains the measurements. Severe clipping can remain.
- Camera placement checks up to 13 points along eased travel. A blocker at a quarter of the move now changes the selected side. Character collision scans account for cylinder sides and caps. A near-corner test clears the former box approximation while a nearer segment still reports penetration.

## Additional findings left open

The following behaviors were reproduced with the source services or shared scene evaluator. Priorities reflect likely impact on a production. No fixes for this table are included.

| Priority | Finding and reproduction | Effect and acceptance test | Code |
| --- | --- | --- | --- |
| High | A malformed queue record prevents listing every render and saved state for the project. A single truncated JSON record beside valid entries reproduced this. | A user loses access through the list. Valid records should remain usable and identify the unreadable entry without deleting it. | studioPipeline.js, list and read |
| High | An object preset lost a material override. Apply colors to glTF slots 0 and 1, save an object preset, then insert it. The original returned both indices and the new object returned only 1. | A reused asset can render differently. Preserve all overrides and their texture dependencies when the source folder moves. Ordinary scene edits and portable collection have separate paths. | studioMedia.js, savePreset and usePreset |
| High | A hidden group's child still registered a character penetration. A synthetic limb inside the hidden box returned one collision. | Review can report invisible obstacles. Check effective ancestor visibility across scans, physics, placement and sightlines. Only the scan was reproduced directly. | studioCollision.js, studioDynamics.js, studioStage.js |
| Medium | Place accepted a prop with an additive position layer. The support was centered at X = 3 m. The evaluated prop landed at X = 8 m. | Account for the evaluated layer or reject it before committing. Check support bounds at the requested frame. | studioStage.js, place |
| Medium | A scene accepted an existing path ending in .blend as an asset with no missing-file warning. Scene preparation rejected the extension before reading its contents. | Validate the asset type at entry and direct users to Blender inspection or extraction. Direct Blender rendering and rig extraction are distinct workflows. | shared/studio.cjs and studioMedia.js |
| Medium | The 101st saved item pushed the oldest item outside the 100-row list. There is no page or older-results control. | The record still exists on disk. Support paging and finding a named state even after many renders. | studioPipeline.js and StudioStage.jsx |
| Medium | Adding a performance reference after saving a state produced empty object and scene change lists. | Continuity can appear unchanged after timing or reference changes. Compare reference metadata and notes without disclosing private paths. | studioPipeline.js, continuity |
| Medium | A transfer at frame 4 shortened a grip ending at frame 8 to frame 3. Removing only the transfer left the old grip ending at 3. | Removing a link and undoing the operation have different consequences. Preserve the displaced range or explicitly explain the destructive trim. | studioInteractions.js, transfer and unlink |

## Limits and risks by subsystem

These are design bounds and code-review observations. They are separate from the reproductions above.

| Area | Current behavior and remaining coverage |
| --- | --- |
| Project editing and history | Dense project checks covered 1,000 objects and 100,000 keys. Individual tracks are capped at 10,000 keys. A scene is capped at eight million serialized characters and edits at 100 operations. The 25-edit history can shorten under the compressed size budget. Test responsiveness near both limits on lower-memory hardware. |
| UI and viewport | Sidebar uniqueness, component rendering and reference-backed project checks pass. These tests cannot measure real GPU context loss, pointer drag accuracy, accessibility or prolonged tab switching. Viewport area and spot lights use point-light previews. Final lighting and compositing require Blender. |
| Assets and materials | Direct Studio models use GLB or glTF. The media reader caps a model and its resources at 128 MB. Check large textured characters before building a full set. Static proxy boxes do not reduce skinned actor memory. Lighting presets capture the legacy light and background, without the complete light rig or environment. |
| Reconstruction and generation | Single images leave unseen geometry ambiguous. Hulls require consistent, ordered views. TripoSR remains an optional backend with its own runtime and weights. The generation service tracks one current job, so starting another can invalidate an older job ID for import. Persist the output path for reuse. |
| Characters and performance | MPFB generation, modular avatars, variants, warning acceptance, facial controls, body direction, transfer and spring chains have automated coverage. The MPFB test package reported missing mouth and eye bindings. Facial availability depends on the asset. Capture setup checks use local models and mocked download responses. They do not establish tracking accuracy under occlusion or with real performers. |
| Interaction and dynamics | Contacts can warn about unreachable goals. Collision checks are approximations, with up to 300 frames per scan, 300,000 tests and 100 returned groups. They cannot guarantee a collision-free pose. Full-body corrections need pose constraints and review. Rigid bakes use up to 32 top-level primitives. Cloth is a 4–28 grid on a free plane for up to 120 frames. Hair uses rig chains. Arbitrary garment simulation and strand dynamics remain outside this implementation. |
| Sets and cameras | Buildings use modular walls and decorative window panels. Placement checks a finite grid on a box. Camera obstruction sampling can miss short crossings, arbitrary imported meshes and terrain. A selected angle can still be blocked if every candidate is blocked. |
| Rendering and recovery | The queue freezes scene properties but references local assets. Replacing an asset can make cached and rerendered frames inconsistent. Cache cleanup retains published results. Hard termination of the installed app was not tested. The isolated verifier simulates interruption and missing frames. Exposure checks measure luminance, clipping and within-shot anomalies. They cannot judge acting or composition. |
| Handoff and portability | Blender synchronization imports matching root transforms at one frame and caps changes at 100 roots. It is not a complete round trip for topology, shaders, constraints or animation curves. A portable project intentionally omits performance footage and its notes. This was confirmed by reopening a collected copy. |

## Verification references

Run the Node verifiers under scripts with a local Blender installation. The enhanced GPU, MPFB, reconstruction and tracker integrations require their documented local inputs. No private media belongs in fixtures.

- verify-home-page.js, verify-studio-panels.js, verify-studio-3d.js and verify-studio-scale.js cover navigation, sidebar structure, persistence, history, conflicts and scale.
- verify-animation-desk.js, verify-body-direction.js, verify-character.js, verify-motion-reduction.js and verify-studio-transfer.js cover interpolation, motion, rigging and Blender transfer. The isolated animation probe needed its empty object registry initialized after interaction bindings were added.
- verify-studio-physics.js checks interactions, warnings, negative inputs, Bullet, cloth and exported transforms. verify-studio-stage.js covers construction, camera blocking, materials, queue operations, state recovery, quality control and video delivery.
- verify-studio-generation.js, verify-reconstruction.js, verify-capture-setup.js and verify-studio-maintenance.js cover local generation and runtime handling. Optional generation runs exercised MPFB and low-VRAM TripoSR separately. The full reconstruction verifier's optional external-image and turntable sweep was not rerun in this pass.
- verify-blender.js, verify-blender-render.js and verify-studio-production.js cover discovery, fixture-based installer handling, Blender exports and rendered formats.

See [Pipeline integration assessment](studio-pipeline-audit.md) for the separate node recommendations.
