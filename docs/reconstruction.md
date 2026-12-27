# Reconstruction and skeletons

For a fitted human with a body rig, facial controls and a portable package, see [Human reconstruction](human-reconstruction.md).

Open **Characters, image to 3D and mesh cleanup** and check local setup. Through MCP, call `hub_studio_generation` with `action` set to `discover`. Select a compatible environment. All image methods use the local Python environment and Blender. Only TripoSR requires its reconstruction checkpoint. Mesh cleanup and skeleton binding only need Blender.

## Capture and reconstruction

Choose one centered subject. Automatic isolation uses transparency or a border-connected background. Use existing alpha for carefully masked images. Subject isolation requires local U²-Net weights and ONNX Runtime. Keep largest foreground only if disconnected accessories can be discarded. Check the saved cutout before refining a mesh.

For `generate`, supply an absolute local `filePath`, discovered `environment`, `resolution` and a `reconstruction` object. Choose its `engine` as follows.

| Engine | Appropriate input | Limitation |
|---|---|---|
| triposr | One image, lowVram or cpu mode | Hidden geometry is inferred |
| rounded | One silhouette, adjustable depth | Inflates the outline symmetrically |
| relief | One image with useful brightness gradients | Shadows can become dents |
| hull | Ordered views around an upright rigid subject | Silhouettes cannot resolve hidden concavities |

CPU geometry methods cap resolution at 128. For hull, set `filePath` to the first image and include all 2–16 paths in `reconstruction.images`. Two views default to front and side. Longer sequences default to equal angles around one turn. Supply `angles` in degrees in matching order for uneven spacing. Keep framing and elevation consistent and avoid strong perspective.

For video use `action` of `turntable`, a local clip as `filePath` and e.g. `{"engine":"hull","start":0,"duration":4,"count":8,"reverse":false}` as `reconstruction`. Select one full, constant-speed revolution in seconds and 3–16 samples. Freehand camera movement and moving limbs violate the alignment assumptions.

Poll `status` with the job ID. Inspect results before `import` with job ID, project ID and current revision. Import before starting the next job. Review any warnings before setting `acceptWarnings`.

## Mesh and rig refinement

Use `cleanup` on a static GLB or glTF. For example, `repair` of `{"holes":8,"smoothing":1,"uv":true}` fills small boundary loops, smooths interior geometry and adds a packed UV layout. Check the non-manifold edge count. Leave holes at zero for intentional openings. UV generation does not bake a texture.

For symmetric humanoids use `analyze` then `fit`. Inspect the shoulder, elbow and wrist heights for sloping arms and adjust the guides before binding. Keep the arms clear of the torso.

For other static meshes use `skeleton` with a `skeleton` object. Choose chain, quadruped, creature, mechanical or custom as its type. Mechanical binding treats connected parts as rigid pieces. Separate the moving pieces first. It creates no physical constraints.

Use normalized bounding-box coordinates, Z up and animals facing negative Y. A custom hierarchy has one root and up to 96 bones in parent-first order. This example includes one of up to 64 local weight corrections.

```json
{
  "type": "custom",
  "bones": [
    {"name":"Base","head":[0.5,0.5,0],"tail":[0.5,0.5,0.5]},
    {"name":"Tip","parent":"Base","head":[0.5,0.5,0.5],"tail":[0.5,0.5,1]}
  ],
  "weights": [
    {"bone":"Tip","center":[0.5,0.5,0.9],"radius":0.2,"strength":1}
  ]
}
```

Review `rig.samples`, `rig.tree` and `rig.deformations`. Studio reopens the GLB and bends bones individually. Inspect high stretch and low displacement. An assistant can adjust the returned tree and weight patches and rerun on the original mesh. The test cannot certify anatomical correctness or every combined pose.

## Local measurements

Single runs of `scripts/verify-reconstruction.js` at resolution 96 on a GTX 1060 6 GB system. Synthetic colored shapes supplied the front and side images. The video used a separate rotating object.

| Worker | Seconds | Peak working set in MiB | Triangles |
|---|---:|---:|---:|
| Rounded | 1.45 | 103 | 40,040 |
| Relief | 1.45 | 98 | 30,064 |
| Two-view hull | 1.49 | 103 | 40,680 |
| Four-frame hull | 1.93 | 111 | 50,980 |
| TripoSR low VRAM | 7.72 | 2,377 | 25,200 |

TripoSR allocated 251 MiB and reserved 378 MiB through PyTorch. These worker measurements exclude video decoding, separate preparation stages, checkpoint checks, Blender cleanup and import. They measure resource use only. Triangle count does not indicate reconstruction accuracy. TripoSR was the only learned reconstruction model benchmarked.
