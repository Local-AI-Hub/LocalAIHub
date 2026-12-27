# Studio photo tools

Open **Characters, depth shots, photogrammetry and mesh cleanup**. Link Blender in Library first. Studio stores local links to separately installed software. Choose only trusted folders, since Studio runs the programs they contain. Unlinking forgets a location and keeps the installation, source files and previous results. Pipeline files and MCP calls cannot choose executable paths.

## Depth camera shot

Choose an image and a matching white-near, black-far depth map. A supplied map or flat control can run with the TripoSR Python environment if NumPy and OpenCV are installed. For optional CPU inference, link a Python environment folder containing the following files.

- `Scripts/python.exe` with PyTorch, torchvision, OpenCV, Pillow and NumPy
- `model/depth_anything_v2/dpt.py` and the rest of the [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) Python package
- `model/depth_anything_v2_vits.pth` from [Small](https://huggingface.co/depth-anything/Depth-Anything-V2-Small). Only the verified Small checkpoint is accepted. The Small weights use Apache 2.0. Larger checkpoints have separate noncommercial terms. Keep the binary outside Python's site directories.

Depth is relative. Eight or fewer planes move at different rates. The nearest available colors extend behind silhouettes, so hair, transparent edges, reflections and fine objects can smear. Horizontal and vertical travel are percentages of the frame, jointly limited to 2%. The output is an MP4 preview, a 16-bit depth PNG and a Blender scene with packed plane textures and animated camera. The flat control uses one plane and a zero map. The preview uses CPU compositing. Blender sampling can change edge pixels.

Use the **Depth Camera Shot** pipeline node (`depthShot`) with image and optional depth inputs, or call `hub_studio_generation` with `action: "parallax"`, `filePath`, and `reconstruction` containing optional `depthPath`, `flat`, `travelX`, `travelY`, `frames` (2–240), `fps` (1–60) and `size` (256–1280, longest edge, no enlargement).

## Multi-photo photogrammetry

Use the folders containing [COLMAP](https://github.com/colmap/colmap) 4.2.1 CPU colmap.exe and [OpenMVS](https://github.com/cdcseacave/openMVS) 2.4.0 InterfaceCOLMAP, DensifyPointCloud, ReconstructMesh and TextureMesh executables. Keep their DLLs in place. These are external programs. COLMAP uses the new BSD license and OpenMVS uses [AGPL](https://github.com/cdcseacave/openMVS/blob/develop/COPYRIGHT.md). The Hub invokes standalone programs through files and command-line arguments. Review their dependency notices before redistribution. Neither is bundled.

Supply 8–48 distinct JPEG or PNG photos with matching dimensions (256–4096 pixels per side), one fixed lens and substantial overlap around a still, textured object. Avoid changing focus, reflective objects and moving backgrounds. Use zero focal length for automatic estimation. A nonzero value assumes square pixels, a centered principal point, and undistorted pinhole images. Enter pixels at original resolution. Dense processing uses up to 1024 pixels on the longest side and requires at least 4 GB free at startup. Use a visual hull instead for a few calibrated silhouettes.

The camera check requires at least 80% of images, 100 sparse points and at most 2 pixels mean reprojection error. These checks cannot establish surface accuracy. Studio requires a dense triangle mesh that passes Blender inspection. Sparse camera points alone cannot produce a finished asset.

OpenMVS global and local seam leveling are disabled because both can darken the atlas. Color changes at patch boundaries may remain. Studio reopens the packed GLB and samples visible triangles from up to six registered cameras. It compares their UV colors with the corresponding undistorted photos. A dark surface can pass when the photos are also dark. This is a check for major color failures, not an accuracy guarantee for every patch.

If texture creation, embedding or color verification fails, Studio exports **Geometry.glb** with a geometry-only warning. The JSON report includes `textured`, warnings, mesh statistics and per-view color errors when available. A successful textured job produces **Reconstruction.glb**. Review the component count, boundaries, UV warnings, scale and orientation before use. The app copies inputs to a fresh workspace and removes temporary reconstruction files when finished or canceled.

Use **Photo Reconstruction** (`photogrammetry`) with an image collection and `focalPx`, or `hub_studio_generation` with `action: "photogrammetry"` and `reconstruction: {images, focalPx}`. The completed job provides a self-contained GLB and a JSON report. Use `import` with the job ID, project ID and revision to add a new asset.

For both actions use `discover` to check external links. Poll `status` with `jobId` set to the returned `id`. Use `cancel` during processing. Failed registration, unusable geometry and canceled jobs do not publish assets. Check the report before using the mesh in any step that requires a texture.
