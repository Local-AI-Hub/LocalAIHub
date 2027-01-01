# Long sequences and camera timing

In the Video editor, use **Sequence → Frame rate** to set the project clock. A new timeline opened directly from a supported constant-rate video takes its native rate and full duration. Adding footage to an existing sequence keeps the project rate. Export settings can override the delivery rate independently. Older integer-rate sequences still use their stored rates. An omitted sequence rate defaults to 30.

The supported rates are 24000/1001, 24, 25, 30000/1001, 30, 50, 60000/1001 and 60. Choose the fraction for camera footage. The nearby integer runs on a different clock.

## Independent picture tracks

Use **Add track** and choose **picture**. These tracks have absolute frame placements, including gaps and overlaps. Later tracks and later clips within a track appear above earlier ones. Drag between picture tracks, or select a destination in **Picture edit**. Insert shifts subsequent clips on that track. Overwrite splits intersecting placements and replaces only the selected interval. Ripple length and ripple delete shift later clips. A roll needs a contiguous cut. Source trims follow linked recordings with matching boundaries. Independently trimmed recordings retain their offsets. Locked linked tracks block conflicting edits.

An incoming dissolve fades the upper picture over whatever is visible below. Directional wipes reveal the incoming picture from one edge. Overlap the outgoing picture for a crossfade. Embedded sound mixes independently, so use audio fades or mute the camera sound when using a recorder. Mute and solo apply to picture and sound on independent tracks. Main-track mute retains its legacy sound-only behavior until an independent picture track is added.

In **Camera sync**, mark one shared event per angle and align those marks at the playhead. Cut between independent tracks or clear a cut in clip properties. Switching visibility keeps recorder and camera audio continuous. This is manual synchronization without clock-drift compensation. The two-camera interview workflow remains available.

MCP batch operations use `addTrack` with `trackKind: "picture"`, then `placeAsset`, `insertClip` or `overwriteClip` with `trackId`. Use `trimClip` with optional `ripple: true`, `moveClip` with frame and destination trackId, and `patchTrack` with `audioMute` for sound alone. Use `syncCameras` with frame and marks of clip id and sourceFrame, then `switchCamera` with trackId, frame, optional trackIds and optional clear. Camera cuts are sequence-frame events. They stay at their timeline positions when clips move.

## Navigation

The transport displays the playhead and exclusive end as timecode. Enter a label and press **Go**. The tooltip includes elapsed seconds and the frame index. The ruler uses elapsed seconds. In and out positions, keyframes and cut points use integer sequence frames starting at zero.

- Non-drop uses HH:MM:SS:FF. At fractional rates it counts nominal frames and diverges from elapsed wall time.
- At 30000/1001 and 60000/1001, **Drop-frame timecode** changes numbering only. Use HH:MM:SS;FF. The first minute starts at 00:01:00;02 or 00:01:00;04 respectively. Every tenth minute starts at ;00. Skipped labels are rejected. No picture frames are discarded.
- Timecode is sequence-relative. Detected or forced VFR uses presentation timestamps for sampling. Camera time-of-day does not set timeline position.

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

## Preview reuse and media selection

Auto preview chooses a 360, 640 or 960 pixel long-edge limit from available memory, effects and sequence rate when preparing playback. Choose a fixed limit for comparisons. Timelines and auditions longer than six seconds reuse six-second windows with mixer preroll. Each window includes the relevant edits, captions, grade LUTs, media identities and timestamps. A local edit can also invalidate a neighboring window if it affects preroll. The segment cache retains up to 96 entries and 512 MiB per project after cleanup. For timelines longer than 12 seconds, Play starts a six-second window at the current frame and prepares one subsequent window while playing. Seeking stops that chain. Windows use the sequence frame clock and 48 kHz sample boundaries. Playback can pause during file switches or when rendering falls behind. It is not a gapless monitoring guarantee. Explicit full proxy preparation still assembles a file before starting. Allow space for the continuous PCM mix and finished proxy. The first pass can cost more than one continuous encode. Final exports read the original media.

For MCP, use `hub_editor_audition` with `size` set to `auto` or a fixed size. Use `progressive:true` to return the MP4 with embedded audio, inclusive sampleStart and exclusive sampleEnd, without a second audio file or loudness analysis. Use nextFrame as the next startFrame, stopping at the sequence duration. Inspect `segments.hits` and `segments.rendered` on newly assembled longer ranges. A whole-range cache hit returns the stored build statistics. Use `hub_editor_clip_info` to inspect streams. Pass `audioStream` as the zero-based ordinal among audio streams for waveform data and in `patchClip` for picture or audio clips. The first stream remains the default. Folder relinking checks batches of 16 paths before applying the changes together.

Detected variable-rate picture and overlays are sampled by presentation time from the start of the video before trimming. This preserves a held frame across a trim but can slow long seeks. Grading sources and tracking use the same conform rule, including on independent pictures. Detection uses rate and duration metadata and checks up to 256 initial packets for MKV or WebM without frame counts. Later cadence changes can escape detection. Use `timestampConform: true` on the placement for footage with misleading rate metadata. Missing or damaged timestamps cannot be reconstructed reliably.

Run `node scripts/verify-editor-segments.js` for held frames, stream selection, 1080p timings, decoded frames, media invalidation and reuse between auditions and playback.
