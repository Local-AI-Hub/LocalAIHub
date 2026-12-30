# Baking garments, bedding and Hair Curves

Studio → Physics & interactions → Garment cloth, bedding & strand hair opens a trusted local Blender file for inspection. The same controls appear in Blender scene inspection. Simple plane draping and bone-chain animation remain separate Studio operations.

1. Save the source, make links local, pack textures and bake any upstream motion to deterministic animation. Use the inspected object names. A mesh uses its own vertices as the cage. Hair needs Blender Hair Curves with at least two points per strand. Cards, legacy particle hair and generated-only geometry are unsupported.
2. Pick a frame range, target and mesh colliders. Select any pin groups for garments. For head-relative rest motion, pick the actor and the actual bone name. Object-relative roots are the default. Check the proposed resource and cache sizes.
3. Bake into a new Blender project. Use Settings → Jobs for progress, cancellation and explicit resume. After interruption, restore changed inputs or start a new request. Resume checks the full prefix and regenerates the suffix beginning at the first damaged or incomplete frame. No partial project is published.
4. Review the measurements and scrub the baked interval and its boundaries. Keep the result intact. Create an editable copy before making changes. Move the entire folder, including scene.blend, motion.pc2, manifest.json and any layer caches. A copied .blend on its own cannot play the bake.
5. To layer hair over a baked garment, inspect the garment result as the next source. Choose the garment as a collider. Add it to twoSided for a thin open sheet. Earlier PC2 layers are copied alongside the new bake.

## Inputs

Use outward-facing closed collider meshes or specify thin surfaces in twoSided. Inspect at rest and leave room for the requested clearance. The solve runs in meters with evaluated mesh colliders, animated object transforms and leading garment armature modifiers. Keep topology and point order fixed. Subsequent appearance modifiers evaluate after playback. Check stacks that modify point positions or attach strands to a surface for double motion. Use low-resolution base meshes with subdivision after playback. Dense grooms still simulate every point even when guide attraction is enabled.

- steps sets substeps per frame (1–32). iterations controls constraint sweeps (1–24). settle adds initial substeps (0–120) at the start and each reset in cuts. More iterations can limit stretch at extra cost.
- gravity is acceleration in m/s². clearance and cloth selfDistance are in meters. Zero selfDistance disables self separation. Friction, damping, bend, memory and cohesion are fractions from zero to one. Use lowercase friction in JSON.
- pins uses named weighted vertex groups. grabs attaches a disjoint patch to a bone in its local coordinates for an inclusive interval. The saved anchor follows the evaluated bone. Keep pin and grab groups separate.
- guideStride assigns followers to nearby guide roots. zones uses inclusive zero-based strand ranges. hold follows the rigid rest pose, free uses ordinary dynamics, tuck increases rest attraction and prefers the reverse side of thin colliders near contact.

## Pipelines and MCP

The clothBake and hairBake nodes take a trusted local filePath, trusted true, scene, target, start, end and options. They return a file reference to the baked scene and a report with its folder. Keep all sidecars when exporting. The job manager owns the original result.

Use hub_blender inspect with filePath and poll status using its jobId. Read selection.id and scenes[].surfaces. Use detail full to inspect armature bones. On hub_blender or hub_studio_action, provide the selected ID, scene, inclusive bounds and bake options. Example garment request with generic names follows.

```json
{
  "action":"clothBake","phase":"plan","selectionId":"inspection-id",
  "scene":"Scene","start":1,"end":48,
  "bake":{"target":"Coat","rig":"Actor","colliders":["Body"],
          "pins":["Shoulders"],"clearance":0.006,
          "grabs":[{"group":"Cuff","bone":"Hand.L","start":6,"end":24}]}
}
```

For bedding omit the rig and pins when the entire sheet should fall freely. For hair use action hairBake and a bake object such as the following.

```json
{"target":"Groom","rig":"Actor","head":"Crown","colliders":["Body","Coat"],
 "twoSided":["Coat"],"guideStride":3,"cuts":[25],
 "zones":[{"first":0,"last":5,"mode":"tuck"}]}
```

Repeat with phase start and a stable requestId. Use hub_worker_jobs status, inspect, cancel and resume with the returned jobId (the id field). Use the original bake action with phase review and jobId for verified frame measurements. Phase apply creates a new editable folder from the verified result.

## Interpreting the report

Peak length error includes compression and stretch. A ratio of 1.10 means a 10% extension. Shape RMS and peak frame displacement describe movement. Velocity change can indicate jitter or intentional acceleration. High values immediately after a cut need separate interpretation. Contact counts include repeated substep corrections. Residual clearance failures are sampled at simulated points and include locked points. No collider means no collision assessment. Review outliers against the actual garment or groom after modifiers.

Point-to-triangle contact can miss thin features, fast crossings and intersections between samples. Cloth self separation is point-based. There is no full triangle self-collision, cross-strand collision, automatic groom adoption or automatic garment remeshing. Open surfaces, rapidly deforming geometry and intersecting animation can still clip. The implementation uses Blender's bundled NumPy and geometry utilities, with no external native solver, model or groom requirement.
