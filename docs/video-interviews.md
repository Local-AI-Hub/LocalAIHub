# Interview editing and compound sequences

Open a video project and use the **Sequence** tab in the inspector. Set the frame rate before syncing. Start from a blank video project for a new interview, or append to an existing cut.

## Two-camera interviews

1. Import two camera videos and a separate audio recording into the media bin. Select them under **Two-camera interview**.
2. Choose waveform, start timecode or manual sync. Check alignment and review the two start offsets. A positive value means the camera began after the recorder. For example, if camera A starts 10 frames early and B starts 15 frames late, enter -10 and 15.
3. Check the shared duration and append. Only the interval covered by all three recordings is used. The existing edit stays in place. The recorder goes to a narration lane linked to the first picture cut. Camera scratch audio is suppressed.
4. Seek inside the interview. In **Sequence**, select an angle in the two-up source monitor. This cuts from that frame through the end of the current shot. Selecting the alternate angle on a cut changes that whole shot. The audio remains one continuous placement. Undo is available for both append and switch.

Waveform sync compares the first five minutes of each scratch track with the recorder. Confidence reflects waveform similarity and separation from competing matches. Silence, repeated sounds and weak overlap may require manual alignment. Review the result on a slate or consonant. Alignment assumes a constant offset, rounded to project frames. It does not correct clock drift.

Timecode sync uses matching embedded labels, supplied start labels or a compatible Broadcast WAV time reference. Use the same sequence rate and drop-frame convention across sources. Supply explicit labels for mixed rates or a fractional non-drop sequence with a wall-clock recorder. Midnight wrap uses the nearest day.

## Source proxies and conform

Select a video in **Source proxies** and choose **Create or use proxy**. The cached H.264 picture is at most 960 by 540, with frequent keyframes. Scrubbing, filmstrips and the two-angle monitor use it during the session. Select it again to reuse the cache after reopening. **View all originals** bypasses proxies. **Remove proxy** removes the selected source cache.

Sequence playback renders, audio analysis and exports read the original media. A proxy cannot substitute for an offline original at export. Relink through the media bin. Both active and alternate angle links follow the move. Relinking checks duration but cannot tell whether a different recording of the same length is the correct take.

## Compound sequences

Save a second video project. Under **Compound sequences**, append that project's current full SDR timeline. A ProRes 422 HQ snapshot includes picture, captions and stereo mix at the parent rate. The child's delivery range is ignored. Black fills transparent areas. Repeated placements share a snapshot.

Edit the child in its own project. **Refresh placements** updates every instance of that child in the parent while preserving trims and cut lengths. A shorter child must cover every placed trim. Refresh inner projects first when compounds are nested. Cycles are rejected. Earlier snapshots remain on disk for history. Allow space for full-resolution intermediates.

## Agent operations

Use hub_editor_interview with projectId, revision, action align, method waveform, timecode or manual, and media IDs cameraA, cameraB and recorder. Optional codeA, codeB and codeRecorder override embedded timecodes. Inspect a.offset, b.offset, confidence and reliable before committing. Use hub_editor_update action batch with these operations, substituting real IDs and reviewed offsets.

~~~json
[
  {"kind":"appendInterview","cameraA":"id-a","cameraB":"id-b","recorder":"id-r","offsetA":-10,"offsetB":15},
  {"kind":"switchAngle","frame":90,"angle":"B"}
]
~~~

Switch frames are absolute sequence frames. Source proxy actions are buildProxy, proxyStatus and removeProxy with assetId. For compounds use hub_editor_update action appendCompound or refreshCompound with childId. Use the latest parent revision for each change.

Run node scripts/verify-interview.js for synthetic sync, conform, render, audio continuity and compound tests.

See [Production editing](video-production.md) for the additional Sequence controls and MCP fields.
