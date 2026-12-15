# Long sequences and camera timing

In the Video editor, use **Sequence → Frame rate** to set the project clock. A new timeline opened directly from a supported constant-rate video takes its native rate and full duration. Adding footage to an existing sequence keeps the project rate. Export settings can override the delivery rate independently. Older integer-rate sequences still use their stored rates. An omitted sequence rate defaults to 30.

The supported rates are 24000/1001, 24, 25, 30000/1001, 30, 50, 60000/1001 and 60. Choose the fraction for camera footage. The nearby integer runs on a different clock.

## Navigation

The transport displays the playhead and exclusive end as timecode. Enter a label and press **Go**. The tooltip includes elapsed seconds and the frame index. The ruler uses elapsed seconds. In and out positions, keyframes and cut points use integer sequence frames starting at zero.

- Non-drop uses HH:MM:SS:FF. At fractional rates it counts nominal frames and diverges from elapsed wall time.
- At 30000/1001 and 60000/1001, **Drop-frame timecode** changes numbering only. Use HH:MM:SS;FF. The first minute starts at 00:01:00;02 or 00:01:00;04 respectively. Every tenth minute starts at ;00. Skipped labels are rejected. No picture frames are discarded.
- Timecode is sequence-relative. There is no automatic conform to embedded camera time-of-day or variable-frame-rate timestamps.

## MCP

For a full video import, call `hub_editor_create` with `type` set to `sceneEditor`, a `filePath` or `outputId`, and `timelineWorkspace: true`. Omit the recipe so the editor can use the source duration and supported frame rate. An explicit recipe or reopened edit keeps its own settings. Without this flag, a standalone file still opens as a legacy scene.

Use the exact string fraction in `recipe.timeline.settings.fps` and optionally `recipe.delivery.fps`. For example, use `{"width":1920,"height":1080,"fps":"30000/1001","dropFrame":true}`. Validated fractional settings return numeric fps for compatibility and a canonical timebase string. Send the fraction or the returned numeric value when editing. Decimal shortcuts such as 29.97 are rejected.

For `hub_editor_preview`, choose one of `frame`, `timecode` or `timeSeconds`. The result includes actual frame, label, seconds and timebase. Ranges include startFrame and exclude endFrame. Audio uses 48 kHz sample positions rounded at absolute frame boundaries. Delivery rate conversion rounds the selected duration to a whole number of output frames. Caption sidecars use the underlying seconds and millisecond timestamps.

## Capacity

| Editable timeline | Guardrail |
| --- | --- |
| Duration | Two hours rounded down to a whole frame |
| Tracks | 64 total including the three base tracks |
| Clip placements | 1,024 per track, 4,096 total |
| Captions | 10,000 cues |
| Serialized timeline | 8 million JavaScript string units |

The native timeline has these limits. Legacy single-scene tools, pipeline nodes and MCP message sizes have their own constraints. A maximum-size edit is not a guarantee of real-time playback or a successful full-resolution render.

The timeline queues three thumbnail decoders at a time. Long picture tracks render in batches of 8–48 clips depending on available RAM and render dimensions. Windows argument length may shorten a batch. Transition chains remain together with a hard ceiling of twice the batch size. Temporary FFV1 picture and floating-point PCM segments need free space beside the render and are removed afterward. The final pass mixes audio and draws overlays and captions.

Timed layers are handled in the final pass. One render graph allows up to the current batch budget in overlay and title placements, 128 total non-primary placements, and a 22,000-character estimated secondary input budget. For dense projects, use shorter delivery ranges or consolidate layers. Long range renders retain preroll and may keep entire clips where motion, transitions or automation require it.

## Verification

Run `node scripts/verify-long-camera.js`. The verifier uses small synthetic sources to exercise 723 seconds at each fractional rate. It checks native trims, preview timecode, end audio, frame counts, range samples and caption offsets. A separate stress export checks every cut in a 300-picture-clip project with 39 tracks, including 36 active effects tracks. The two-hour, 64-track and 1,024-placement boundaries are validation tests, not full-duration stress exports.
