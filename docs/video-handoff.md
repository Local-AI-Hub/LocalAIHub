# Video delivery and interchange

Open a Video timeline. In **Export settings**, apply the frame range, dimensions, rate and optional SRT or WebVTT sidecar. Then open the **project name menu** to choose a master. Choose a parent folder with enough free space. Each export creates a separate subfolder. Export defaults to H.264/AAC in Outputs. In Export settings choose HEVC (10-bit 4:2:0 MP4 with AAC) or DNxHR HQX (10-bit 4:2:2 MOV with 24-bit PCM). MCP uses delivery.codec with h264, hevc or dnxhr. These SDR exports require the corresponding FFmpeg encoder and suitable dimensions. DNxHR uses its profile rate and ignores CRF and AAC bitrate. An unavailable encoder stops export.

| Project menu | MCP action | Files |
| --- | --- | --- |
| ProRes 422 HQ | `exportProRes` | master.mov, 10-bit 4:2:2 with a black matte |
| ProRes 4444 with alpha | `exportProResAlpha` | master.mov, 4:4:4 with alpha |
| PNG sequence + WAV | `exportPngSequence` | frame-000001.png onward, 16-bit RGBA PNGs and audio.wav |
| Editable timeline | `exportOtio` | timeline.otio and Notes.txt with interchange warnings |

Use `hub_editor_update` with the project ID, current revision and action. The response includes `folder`, `filePath`, `note`, and paths to any companion files. Agents receive a new folder under project storage in editor-assets/exchange. For a sequence, filePath points to frame one. A saved edit remains unchanged. Keep the Hub project for revisions.

## Finishing a narrated timeline

Use **Captions** to edit wording and insert line breaks. The rendered frame and playback use the same subtitle engine as delivery. Font substitution and pixel rounding can change wrapping at different resolutions. Check long words, large type and multiple lines against the picture. A single track shares one style.

In **Export settings**, choose clean picture or burned captions independently of the sidecar. Auto keeps the legacy SDR burn. For PQ ProRes, choose clean picture or leave Auto and supply a sidecar. SRT and WebVTT carry timing and text only. They clip to the selected range and start at its time origin.

Choose **Measure** to report integrated loudness and true peak or **Normalize and verify** for a targeted mix. The selected range is staged once with floating-point audio. Keep free space for that temporary file. The export uses constant gain when possible, otherwise measured dynamic normalization. It measures the decoded result and reduces gain on peak overshoot. The ceiling takes priority over integrated loudness. Silence and very short or quiet selections can be unmeasurable. Normalization requires measurable audio. Timeline playback and individual stems retain their editing levels.

For MCP, set `recipe.delivery` through `hub_editor_update`. Example for clean picture and two caption files

```json
{"burnIn":false,"captionSidecar":"both","crf":18,"audioKbps":192,"loudness":{"mode":"normalize","target":-16,"peak":-1}}
```

CRF 0–40 and AAC 64–320 kb/s apply to H.264 delivery. Loudness accepts targets from −36 to −8 LUFS and ceilings from −9 to 0 dBTP. Inspect `loudness.before`, `loudness.after`, `warning` inside the report and `sidecarPaths` on the result. The first sidecar remains available as `sidecarPath`. Rendered ProRes and PNG handoffs also store loudness.json when metering is enabled.

## Masters

The renderer reads original media directly. It composites in 10-bit SDR by default. ProRes also supports [Rec.2020 PQ grading](video-grading.md). PQ masters use sidecars for captions. The PNG storage depth and a decoder's reported ProRes 4444 depth can exceed the working precision.

Masters bake the visible edit and any enabled burn-in. Generated titles and captions use raster graphics. Source alpha, transparent gaps and empty padding can be seen through 4444 or PNG. Place graphics above a gap to export them on transparency. An opaque clip underneath still fills the background.

The range includes the first frame and excludes the end frame, in sequence frames. A rate change rounds the output to the nearest whole frame, with at least one frame. Import numbered frames at the chosen delivery rate. Audio follows the selected time interval in 48 kHz, 24-bit stereo PCM, embedded in MOV or separate for PNG. Optional caption files clip to the interval and start at its time origin.

Exports can be large. A minute of 3840 × 2160 RGBA frames at 30 fps is about 111 GiB before PNG compression. Cancel from the progress notice to discard unfinished files.

## Editable handoff

The [OpenTimelineIO file](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-file-format-specification.html) describes the **whole sequence** at its original rate. Delivery range, resize and rate overrides do not alter it. Optional caption sidecars also cover the full sequence.

- The regular export contains absolute local file URLs. Copy referenced media separately or use exportPortableOtio to collect them in a sibling media folder with relative references. Review paths before sharing, and relink on the other machine.
- Cuts, gaps, source in-points, durations, track names and placements are editable. Source offsets use the sequence clock. Overlaps use extra tracks. Embedded camera audio uses a separate track. Sync and cut links resolve to their current time positions.
- A fade between picture clips becomes a dissolve starting at the cut. Allow outgoing source handles for its duration. Hub can hold the final frame when handles run out. Other transitions become cuts.
- Titles appear as offline placeholders. Recreate titles, motion, corrections, framing, opacity, speed, freezes, loops and audio processing. Check muted and soloed tracks. Hub stores settings in LocalAIHub metadata, including captions and sequence markers. Receiving applications may ignore metadata.
- Review Notes.txt and compare to a rendered reference. OTIO readers may interpret audio and transitions differently.

Run `node scripts/verify-video-handoff.js` for automated render, precision, range, alpha, audio, caption, cancellation and timeline structure checks.

## Importing cuts

Open a local .otio file in Video or use hub_editor_create with type sceneEditor and filePath. Review importWarnings. The importer accepts a Timeline.1 with a Stack.1 of Video and Audio tracks, Clip.1 or Clip.2 external references and Gap.1. Use explicit whole-frame ranges at one supported rate and existing local drive files, file URLs or relative paths without parent traversal. Limits include 4 MiB JSON, 61 tracks, 4,095 placements including gaps and two hours. Nested video stacks open as separate editable projects at the same rate. Convert effects, unsupported transitions and offline references before import.

A bottom video track with SMPTE dissolves uses the main lane. Other video tracks become independent lanes over black. The first video sets canvas dimensions. Separate audio goes to effects tracks and mutes embedded video audio to prevent doubling. Check routing and sync. Stack marker starts and global timecode origin are retained. Track and clip markers, range lengths and Hub finishing controls need manual review.

## Media and delivery

- Set the OTIO origin in sequence frames with timeline.startTimecode. A two-sided SMPTE dissolve uses incoming handles, starting the second picture earlier while keeping total duration. The original offsets are retained on re-export. Check embedded sound at these cuts. Use a separate audio track when sound needs a hard cut. The import requires available handles. Hub-created nested placements export as Stack items. Receiver behavior for nested audio and track mutes varies.
- To remap local references when opening OTIO, set mediaRoot to one replacement folder. Each original filename must be unique. Check the replacement contents before continuing. Portable collection copies whole referenced files. Review source rights, disk space and metadata before sharing. It does not collect external grading LUTs, fonts or editor-only effects.
- In **Media**, refresh the camera index and save search phrases. MCP actions indexCamera and smartBins return a camera snapshot and binMatches keyed by query. Supply queries as an array of up to 32 phrases. Words match together against path, kind, usage, availability, production tags and recorded metadata. Refresh after replacing footage. Indexing covers up to 256 video sources. Available fields depend on the container and camera.
- Import MXF from the media bin. Choose the first numbered PNG, JPEG, TIFF or EXR and the consecutive frame count for importSequence. The import creates a separate 16-bit FFV1 RGBA working copy at the current sequence rate. Use uniform dimensions and a single display-ready RGB(A) image per frame. Original images stay untouched. Supply EXR samples as display-ready BT.709. The working copy declares full-range RGB with BT.709 transfer and primaries. SDR MXF uses limited-range BT.709 YUV. EXR values outside 0–1 clip. No scene-linear conversion, multipart, deep data, AOV or arbitrary channel preservation is provided. Limit 10,000 frames and 32 MP per frame, subject to disk space.
- exportExrSequence writes display-referred SDR float RGBA and separate 48 kHz WAV. The working pipeline limits effective precision. exportMxf writes SDR DNxHR HQX with stereo 24-bit PCM and requires supported dimensions and rates. Disable delivery normalization for MXF.
- exportPolyWave writes 48 kHz float PCM in discrete stereo pairs and keeps separate stems and a reference. Configure timeline.busPairs as an ordered array of two to eight distinct bus names. The default order is dialogue, music, effects. Check channel interpretation in the receiving application. The file contains bus pairs before the master limiter, without surround spatialization.
