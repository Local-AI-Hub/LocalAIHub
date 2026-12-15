# Video delivery and interchange

Open a Video timeline. In **Export settings**, apply the frame range, dimensions, rate and optional SRT or WebVTT sidecar. Then open the **project name menu** to choose a master. Choose a parent folder with enough free space. Each export creates a separate subfolder. The ordinary Export button and existing presets still produce H.264/AAC in Outputs.

| Project menu | MCP action | Files |
| --- | --- | --- |
| ProRes 422 HQ | `exportProRes` | master.mov, 10-bit 4:2:2 with a black matte |
| ProRes 4444 with alpha | `exportProResAlpha` | master.mov, 4:4:4 with alpha |
| PNG sequence + WAV | `exportPngSequence` | frame-000001.png onward, 16-bit RGBA PNGs and audio.wav |
| Editable timeline | `exportOtio` | timeline.otio and Notes.txt with interchange warnings |

Use `hub_editor_update` with the project ID, current revision and action. The response includes `folder`, `filePath`, `note`, and paths to any companion files. Agents receive a new folder under project storage in editor-assets/exchange. For a sequence, filePath points to frame one. A saved edit remains unchanged. Keep the Hub project for revisions.

## Masters

The renderer reads original media directly. It composites in 10-bit SDR by default. ProRes also supports [Rec.2020 PQ grading](video-grading.md). PQ masters use sidecars for captions. The PNG storage depth and a decoder's reported ProRes 4444 depth can exceed the working precision.

Masters bake the visible edit and captions. Generated titles and captions use raster graphics. Source alpha, transparent gaps and empty padding can be seen through 4444 or PNG. Place graphics above a gap to export them on transparency. An opaque clip underneath still fills the background.

The range includes the first frame and excludes the end frame, in sequence frames. A rate change rounds the output to the nearest whole frame, with at least one frame. Import numbered frames at the chosen delivery rate. Audio follows the selected time interval in 48 kHz, 24-bit stereo PCM, embedded in MOV or separate for PNG. Optional caption files clip to the interval and start at its time origin.

Exports can be large. A minute of 3840 × 2160 RGBA frames at 30 fps is about 111 GiB before PNG compression. Cancel from the progress notice to discard unfinished files.

## Editable handoff

The [OpenTimelineIO file](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-file-format-specification.html) describes the **whole sequence** at its original rate. Delivery range, resize and rate overrides do not alter it. Optional caption sidecars also cover the full sequence.

- Copy referenced media separately. The file contains absolute local file URLs. Review paths before sharing, and relink on the other machine.
- Cuts, gaps, source in-points, durations, track names and placements are editable. Source offsets use the sequence clock. Overlaps use extra tracks. Embedded camera audio uses a separate track. Sync and cut links resolve to their current time positions.
- A fade between picture clips becomes a dissolve starting at the cut. Allow outgoing source handles for its duration. Hub can hold the final frame when handles run out. Other transitions become cuts.
- Titles appear as offline placeholders. Recreate titles, motion, corrections, framing, opacity, speed, freezes, loops and audio processing. Check muted and soloed tracks. Hub stores settings in LocalAIHub metadata, including captions and sequence markers. Receiving applications may ignore metadata.
- Review Notes.txt and compare to a rendered reference. This is a one-way export. The Hub does not import OTIO.

Run `node scripts/verify-video-handoff.js` for automated render, precision, range, alpha, audio, caption, cancellation and timeline structure checks.
