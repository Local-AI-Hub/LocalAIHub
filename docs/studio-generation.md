# Generating and preparing props

## Agent maintenance

Use `hub_tools` with `catalog: true` to list Store IDs alongside installed tools. For a new installation, call `hub_tool_action` with `toolId`, `action: "install"` and a unique `requestId`. Use the same request ID only to retry the same request. Poll `hub_job_status` with the returned job ID. Stop a managed tool before repair or removal. The `repair` action uses the existing installation. The `uninstall` action can remove local models and files. Obtain explicit user approval and supply `confirmUninstall` matching the tool ID. External installations are excluded from agent maintenance.

Standalone TripoSR startup allows up to four minutes for readiness. Studio generation uses the selected Python environment directly and does not require a running Gradio server.

For a portable handoff, call `hub_studio_action` with `action: "openPortable"` and the local `folderPath`. This creates a separate editable project. Keep the folder and its referenced assets together.

See [Character creation and rigging](character-creation.md) for templates and [Reconstruction and skeletons](reconstruction.md) for image sets, turntables, repair, A-poses and custom rigs.

Open **Characters, image to 3D and mesh cleanup** in Studio. Link Blender and choose **Check local setup**. Generation uses a compatible TripoSR or Forge environment. The Store entry installs TripoSR. Studio can reuse Forge without installing packages into it. The first explicit model download needs a connection and about 1.68 GB for the checkpoint. A matching cached [TripoSR checkpoint](https://huggingface.co/stabilityai/TripoSR) is reused after SHA-256 verification.

Choose an isolated subject image, ideally a transparent PNG with a clear silhouette. Start at resolution 96 with low VRAM on CUDA or CPU otherwise. Higher resolutions increase surface detail, time and memory. Inspect unseen sides, symmetry and tilt. A single view can produce plausible but inaccurate geometry.

For cleanup alone, choose a static GLB or glTF. Skinned and animated assets are excluded. Welding merges nearby vertices. Reduction keeps approximately the requested fraction of triangles. Keeping only the largest connected piece can discard separate handles or legs. Normalization centers the prop on the floor and scales its longest dimension to one meter. Preserve existing materials, use vertex colors or choose a solid finish. Inspect the new GLB in Outputs or import it into the current scene. The source stays intact.

## Agent workflow

Use `hub_studio_generation` with `discover`. If necessary, explicitly request `prepare` and poll `status` with the returned job ID. For `generate`, supply a discovered environment ID, filePath, mode (`lowVram` or `cpu`) and resolution. For `cleanup`, supply a static model path instead. Poll until completion or request `cancel` while running. Use `import` with the completed job ID, project ID and current revision before starting another job. The current job is held in memory. Saved outputs survive restart.

## Local benchmark

One synthetic colored stool image at 96³ with PyTorch 2.3.1, CUDA 11.8 and a 6 GB GTX 1060. Times include Python imports and inference through mesh export. They exclude checkpoint verification, Blender cleanup and Studio import.

| Mode | Seconds | Peak process working set | Peak PyTorch CUDA allocation |
| --- | ---: | ---: | ---: |
| Low VRAM | 7.34 | 2,244 MiB | 251 MiB |
| CPU | 63.84 | 2,292 MiB | — |

PyTorch reserved up to 378 MiB on CUDA. Driver and other GPU memory are outside these counters. Both runs produced watertight meshes with 23,500 triangles. A separate end-to-end run took about 19 seconds through saving a 14,054-triangle GLB at 60% retention. These are single-machine observations. The stool retained its color but had a visible tilt.
