# Footage logging and retrieval

Open Media in a video timeline and choose **Log and find footage**. Pick a video and index shots alone, run local Whisper, or load source-relative Whisper JSON, SRT or VTT. Indexing replaces the previous sheet only after a successful scan. **Open saved sheet** restores a previous scan. Relinked or modified sources need a fresh scan.

The bundled FFmpeg scene filter compares downscaled frames and creates a thumbnail from the first frame of each detected shot. A lower threshold finds smaller changes. Flashes can produce extra cuts and gradual transitions may be missed. Scans support videos up to two hours and 2,000 shots. Silent video needs no speech tool.

Search speech across the project's indexed videos. Choose a result to open the shot containing the beginning of the match. Switch to **Speech only** for timed words or the containing subtitle cue. In and out are source positions on the timeline frame grid, rounded to the nearest frame. Out is exclusive. Use **Render preview** for a local proxy of up to 30 seconds. Append adds just the selected interval to the main picture track and supports Undo. Source files are unchanged.

## MCP

Use hub_editor_update with the current projectId, revision, action "footage" and a footage object. Supply assetId at the top level for a specific video.

- mode "index" accepts threshold (default 0.3), whisper (boolean), optional model, or transcript (timed segments object or subtitle string).
- mode "sheet" returns up to 12 thumbnails and a token. Page with offset.
- mode "search" accepts query and optional offset. Each of up to 24 results includes assetId, token, source range, shot range and shot index.
- mode "preview" or "insert" requires the token, inFrame and endFrame from the result or its shot. Preview returns a local MP4. Insert commits an undoable change.
- mode "cancel" interrupts the active project scan.

Run node scripts/verify-footage.js for synthetic cut detection, thumbnail and preview pixels, transcript retrieval, cancellation, range placement, reopen and source changes.
