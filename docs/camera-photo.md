# Camera development and print preview

## Set up darktable

Search Store for darktable under Photography. Choose Install. Hub downloads the [official darktable 5.6.2 Windows x64 installer](https://github.com/darktable-org/darktable/releases/tag/release-5.6.2), checks its published SHA-256, runs setup for the current Windows user under the selected Store folder in tools/darktable/app and connects the editor automatically. If installed elsewhere, choose Link existing install and select the trusted installation folder or its bin subfolder. Hub checks for darktable.exe and darktable-cli.exe. Launch opens the desktop application. Windows manages installation, updates and removal. Hub keeps only the linked folder in its configuration and does not redistribute [darktable (GPL 3.0)](https://www.darktable.org/about/).

## Develop a photograph

Open Camera & print in the Photo editor. Choose a supported local RAW file. Use Edit in darktable to adjust exposure, lens corrections and other RAW settings. Save the editing history to an [XMP sidecar](https://docs.darktable.org/usermanual/5.6/en/overview/sidecar-files/sidecar/) before returning. Hub can use the adjacent filename with .xmp appended or a manually selected darktable XMP, including a numbered duplicate. Without a sidecar the initial import uses darktable defaults. Edits stored only in the darktable catalog are unavailable to the CLI.

Develop on a blank project to use the camera photo at its native dimensions. In an existing composition it becomes an image layer. Save the project to retain development history. Select a version to reuse its settings or choose Use latest RAW.xmp to apply changes made in darktable. Restore this version uses the previous developed image without rerunning darktable. Updates retain placement, opacity, effects and layer ID. A changed RAW needs a new import. Keep the original in place for repeat development.

Hub stages a copy and calls [darktable-cli](https://docs.darktable.org/usermanual/5.6/en/special-topics/program-invocation/darktable-cli/) locally with OpenCL disabled. Each version retains a 16-bit sRGB TIFF, a 16-bit PNG working image, the chosen XMP if any, and development details including the original path, hash and command options. Show master in Explorer locates the TIFF. Budget disk space for both outputs per version and one temporary RAW copy. The usual Hub image dimensions apply. Settings using external LUTs or other files still need those dependencies. Defaults and camera support can change between darktable releases.

## Color and proofing

Levels and the master curve run before independent red, green and blue curves. The editor preview uses 8-bit samples. Strict TIFF and EXR master export uses 16-bit lookup tables on supported edits. See [photo handoff](photo-handoff.md) for precision limits.

For a soft proof choose a local CMYK output ICC or ICM file supplied for your press and paper. Windows performs relative colorimetric sRGB to CMYK and back on an 8-bit preview composited on white, up to 1,200 pixels per side. The optional magenta overlay marks pixels where any RGB channel shifts by 16 or more levels. This is an approximate warning. It cannot measure the exact device gamut, model paper white, calibrate a display or produce CMYK separations. The proof leaves the RGB document unchanged.

## Agent access

Use hub_editor_update with projectId and current revision.

- developRaw takes a local filePath or an existing versionId, optional sidecarPath, and optional target layerId. Set useCurrent to read the original's adjacent XMP. The project response includes cameraVersions.
- useCameraVersion takes versionId to restore the saved derivative.
- proofCmyk takes the CMYK profile filePath and optional warn boolean. It returns a preview PNG path.
- Set sourceEffects.channels or an image layer's effects.channels with red, green and blue point arrays. Use ordered normalized coordinates with x endpoints 0 and 1.

Run node scripts/verify-camera-photo.js for offline integration tests. Its CLI stand-in emits a real 16-bit TIFF from synthetic samples. Live camera decoding needs an installed darktable and a supported RAW.
