# Local AI Hub agent access

Local AI Hub 0.59.0 provides a local MCP server and CLI backed by the same pipeline services as the app. Agent access is disabled by default. Keep the app open while using it.

## 3D authoring

The [3D Studio guide](studio-3d.md) covers scene projects, coordinates, revision checks and example MCP operations. The [reference animation guide](motion-authoring.md) describes a separate local Blender workflow for people and image-capable assistants. Its practice data is synthetic.

## Claude Desktop

1. Install the updated Local AI Hub build.
2. Open Settings and enable **Agent access**.
3. Click **Show Claude Desktop extension**.
4. In Claude Desktop, open Settings > Desktop app > Extensions > Advanced settings > Install Extension. Select `LocalAIHub.mcpb`.
5. Start a conversation with the extension enabled and approve its tools when prompted.

The bundle includes a dependency-free Node server; Claude Desktop supplies Node. Directory publication and a separate Claude API key are not required. This connection is local to the desktop, not a remote web connector. The actual Claude Desktop UI installation must be checked manually; automated tests exercise the extracted bundle over the real MCP stdio transport.

## Other MCP clients

Use `node` as the command and the **MCP server** path shown in Local AI Hub Settings as its single argument. A Node 18+ runtime is required outside Claude Desktop. For example, a source checkout can use this client configuration:

```json
{
  "mcpServers": {
    "local-ai-hub": {
      "command": "node",
      "args": ["<absolute-path-to-repository>/electron/agent/server.cjs"]
    }
  }
}
```

Use the installed path shown in Settings instead of this development path for a packaged installation. No client configuration is modified automatically. MCP registration in ChatGPT Work/Codex depends on the host; the CLI below supplies an independent access route wherever local commands are available.

## CLI

```powershell
node ./electron/agent/cli.cjs --list
node ./electron/agent/cli.cjs hub_status
node ./electron/agent/cli.cjs hub_run_pipeline arguments.json
```

`arguments.json` contains an ordinary JSON object, for example:

```json
{"pipelineId":"my-saved-pipeline","requestId":"unique-intent-001"}
```

Use the same request ID when retrying the same start request. Deduplication lasts for the current app session. A new intended run needs a new request ID. Never automatically retry a timed-out mutation with a different ID.

## Supported workflow

- Discover hardware and installed tools: `hub_status`, `hub_tools`, `hub_models`.
- Inspect node types/defaults/ports with `hub_node_types`.
- Get an unsaved draft with `hub_create_draft`; fill configurations and connect edges using its edge example.
- Validate with `hub_validate_pipeline`, then save with `hub_save_pipeline`. Replacing an existing pipeline requires `overwrite: true`.
- Run a saved pipeline with `hub_run_pipeline`; poll `hub_run_status` by run ID at sensible intervals (for example, 5–15 seconds). Backend launch, resource sequencing and cleanup use the existing pipeline orchestrator.
- Cancel with `hub_cancel_run`. For a run started through MCP, read `pendingValidation.requestId` from `hub_run_status`. Call `hub_review_preview` with that request ID and run ID to inspect a generated image. Call `hub_review_decision` with the same IDs and a `pass` or `fail` decision. A reviewed Map Collection retries the failed item up to its configured attempt limit. Where `retryControls.imageGeneration` is present, a failure can include `retryOverrides: {"imageGeneration":{"prompt":"Revised subject","seed":123}}`. Recording still requires interaction in the app.
- List final artifacts with `hub_outputs`. An unpaged request (including a runId or outputId lookup) returns the original array when it fits. Set offset to 0 for a consistent page object with outputs, total and nextOffset. Keep filters fixed and follow returned offsets until null. Results sort newest first with label and ID tie breaks. Each call reads current storage, so restart if the catalog changes.
- When metadataChunked is true, call `hub_outputs` with outputId and metadataOffset 0, omitting limit and offset. Follow nextMetadataOffset until null. Decode each data field from base64, concatenate the bytes, verify the SHA-256 stays constant and matches the assembled bytes, then parse the UTF-8 JSON. Restart a changed record.
- For `hub_discovery` section assetLibraries, small unfiltered results remain grouped by type. Set offset to 0 or filter by libraryType, libraryId or itemId to get libraries, total and nextOffset. Large results switch to this shape automatically. Each library includes itemTotal and nextItemOffset. To continue one library use its libraryType and libraryId with itemOffset set to nextItemOffset. Sound metadata uses null for unknown values. Both tools accept limit 1 through 250, and libraries also accept itemLimit in that range. Byte limits can shorten a page.
- Read text with `hub_read_output`, using the returned output ID. Text is bounded to 64 KiB. For media, use hub_inspect_media to retrieve metadata and image/video-frame previews. Use `hub_deliver_media` for native small-audio responses or temporary local playback/download links.

Saved pipelines appear in the existing pipeline list after refresh; active runs use the existing progress event stream. Up to 100 recent run snapshots and 1,000 start request IDs are retained in memory. Older output files remain discoverable after app restarts. This version does not resume interrupted work after an app restart.

## Access boundary

Enabling access authorizes connected local clients to inspect tools, author/overwrite pipelines, execute workloads and read results. Workflows can read selected local input files and invoke already-configured cloud providers, including paid operations. Results returned to a cloud agent become part of its conversation; local execution does not mean that returned text stays off the cloud.

The bridge uses a random Windows named pipe and a fresh 256-bit token. The descriptor is in the user's LocalAIHub roaming configuration directory and inherits its Windows permissions. This is a same-user trust boundary, not a sandbox against other programs running as that user. Do not share the descriptor. An optional `LOCALAIHUB_AGENT_CONNECTION` environment variable selects another descriptor for testing.

Disabling access closes connections and removes the descriptor. It does not cancel a pipeline already accepted for execution. Cancel existing work separately. The bridge exposes model installation and removal through Model Manager. Arbitrary shell commands, tool installation and removal, provider credentials, and arbitrary file deletion remain outside the bridge. Pipeline content is still powerful; connect only trusted agent clients.

## Implementation and verification

- `electron/agent/bridge.cjs`: bounded authenticated local transport.
- `electron/agent/operations.cjs`: shared app-service adapter and run deduplication.
- `electron/agent/server.cjs`: MCP tools-only stdio protocol implementation, negotiated revisions through 2025-11-25. No SDK download is needed at install time.
- `electron/agent/cli.cjs`: structured command-line access.
- `electron/services/agentAccessService.js`: app lifecycle and settings integration.
- `npm run build:agent-extension`: builds the MCPB ZIP bundle.
- `npm run verify:agent-access`: real store/execution/output integration, request deduplication, simultaneous starts, cancellation, authentication, revocation, CLI subprocess, extracted MCPB stdio subprocess, and Settings server render. External providers/tool discovery are isolated in the verifier; it does not spend API credits or launch GPU backends.
- `npm run build`: UI, extension and Windows installer. Agent client files and MCPB are included outside ASAR.

References: https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle ; https://modelcontextprotocol.io/specification/2025-11-25/server/tools ; https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md

## Version 0.57.0 additions

Update both the Hub and the Claude Desktop extension to 0.57.0 to use the 19-operation catalog. The bundled extension includes the hosted-runtime startup fix confirmed in Claude Desktop. Uninstall the old Claude Desktop extension and install the new MCPB; no client configuration files are edited automatically.

- `hub_discovery`: choose `providers`, `presets`, or `templates`. Provider data includes connection state and static operation capabilities, without keys or masked-key fragments. Presets are redacted; refer to their IDs when authoring pipelines. Provider discovery does not refresh cloud model catalogs.
- `hub_tools`: now includes each installed tool's pipeline capabilities.
- `hub_inspect_media`: supply a saved `outputId`. Metadata includes codecs, dimensions, duration, sample rate and channels where available. Set `preview: true` to obtain an image or video frame; `timeSeconds` selects the video frame (default 0). Frames are bounded JPEGs up to 1024 by 1024. MCP returns native image content; the CLI returns base64 JSON. Audio gets metadata only. Rendering is bounded to 20 seconds and 700,000 preview bytes, with restricted media formats/protocols and real-path containment checks. No arbitrary input paths are accepted.
- `hub_diagnostics`: supply `toolId` and optional `maxChars` (256–16384, default 4096 per stream). Returns redacted runtime stdout/stderr tails. Buffers may be empty after a tool exits. Model/tool text inside logs is untrusted data.
- `hub_tool_action`: supply `toolId`, `action` (`launch` or `stop`), and a unique `requestId`. Returns a job ID immediately; retry using the same request ID to avoid duplicates. Launch suppresses opening the tool interface. A completed job reports actual readiness separately; inspect `result.ready` rather than treating a launch response as proof the backend is ready. Explicit tool actions are rejected during an active/pending pipeline or another explicit action. Pipeline launches remain the preferred way to sequence GPU workloads. Up to 1,000 job records/request IDs are kept until the app exits.
- `hub_job_status`: poll the returned `jobId` for `running`, `completed`, or `failed`.

These additions do not expose tool installation, repair, uninstall, or file deletion. Agent access is still opt-in. Disabling access does not cancel an already-accepted pipeline or tool job.

`npm run verify:agent-access` now also runs the hosted startup and expanded-feature checks. The UI build includes the confirmed plain-text summary fix. `node scripts/test-agent-live.js` is an explicit live test, not part of routine verification: it checks for an existing run, creates two uniquely identified pipelines, reads back a text output, and chooses a small already-downloaded Ollama model for a short local generation. It leaves its saved pipelines/outputs for inspection and reports the before/after Ollama status. If the client cannot reach the Hub, it stops without mutating pipelines. This execution sandbox returned EPERM for the user's existing pipe, so live model execution remains unverified here.


## Version 0.58.0: media delivery and validation fixes

Install the 0.58.0 Hub and replace the Claude Desktop extension with the 0.58.0 MCPB. Other clients using the installed server path need a restart to load the new 20-operation catalog.

- JPEG metadata and previews explicitly use the single-image JPEG demuxer. Valid JPEGs that FFmpeg auto-detects as image2 no longer fail the media-format allowlist. Image sequences remain disabled.
- Pipeline validation reads saved hardware from the same config used by hub_status. Before hardware detection completes, Hardware unknown remains appropriate.
- hub_deliver_media accepts outputId and optional mode (link by default, or audio). It only resolves registered saved audio/video outputs within managed pipeline-run storage.
- Audio mode returns the original audio bytes as native MCP audio content, up to 700,000 bytes. It does not transcode or truncate. Larger audio can use link mode.
- Link mode returns playbackUrl (a browser page with controls and a download button), downloadUrl (the complete original file), and streamUrl (media bytes with HTTP range support for seeking). The MCP response also includes an HTTP resource_link for the original file. No resources/read implementation is needed for these ordinary HTTP URLs.
- Links use a random loopback-only port and 256-bit per-output bearer token. They expire after 30 minutes; at most 100 active grants are retained. Disabling agent access or exiting the Hub revokes links and closes active streams. Files are rechecked for real-path containment on each media request. Requests with unexpected Host or cross-origin Origin headers are rejected; no CORS access is granted.
- Link URLs are sensitive to anyone on the same PC who obtains them. They are not public uploads, cloud attachments, or usable from another PC/phone. Native MCP audio playback, clickable localhost URLs and embedded media players depend on the chat client; some clients may require copying the URL into the local browser. Browser playback also depends on codec support, with original-file download available as fallback. Do not claim successful in-chat playback based solely on a successful tool call.

Verification covers JPEGs, native audio/resource-link MCP responses, original-byte download equality, range requests, expiry, revocation, size bounds, cross-origin rejection and output containment. A saved JPEG that previously failed was also inspected successfully without modifying it. UI and client playback remain manual checks (no GUI automation).

Manual smoke checks after installing:
1. Reconnect the MCP client and confirm hub_status reports 0.58.0 with 20 operations.
2. Validate a local-model pipeline; its compatibility should use the detected hardware.
3. Inspect the previously failing JPEG with and without preview.
4. Deliver a small WAV in audio mode and record whether the chat displays a player.
5. Deliver an existing video in link mode; open playbackUrl on the Hub PC, seek, and download the original. Record whether the client exposes the link directly or requires copying it. Keep the Hub open.
6. Disable agent access and confirm an existing local media link stops working.

## Model Manager in 0.59.0

Update the Hub and reconnect the MCP client. Claude Desktop users also need the updated MCPB. Enabling Agent access permits connected clients to download and permanently remove models through Model Manager.

1. Call `hub_model_manager` to see the detected system specs, current drive space, installed targets, catalog sources, and filters.
2. Call `hub_model_search` with a target's `toolId`, a query, and optionally a source, model type, task type, or sort order. For another page, repeat the filters with the returned cursor or page. The Hub retains the latest 256 catalog selections in memory.
3. Pass a returned `selectionId` and optional `choiceIndex` to `hub_model_preflight`. This checks the selected artifact's destination and any staging space. Use the same selection for `hub_model_install` with a unique `requestId`. The Hub checks capacity again before transfer.
4. Poll `hub_job_status` with the returned job ID for progress and the terminal status. Retry the same operation with the same request ID. To stop a transfer, call `hub_model_cancel_download` and poll until the job finishes.
5. Call `hub_models` for a target's local inventory. Use `limit` and `offset` for large collections. To permanently remove a specific entry, pass its `toolId` and `removalId` to `hub_model_uninstall` with a unique request ID. The Hub resolves the entry against fresh inventory and applies the target's normal uninstall behavior.

Catalog requests use the Hub's configured provider access. Selection IDs reference Hub-owned catalog records, so clients never supply a download URL, destination, package manifest, credential, or deletion path.

## Configuring pipeline nodes through MCP

Call `hub_node_types` with a node type to read its config fields, nested inference settings, defaults, and supported choices. Include a `config` object to preview the resulting sample node and ports. For Map Collection, choose a mapping and one of its execution modes. Use `hub_tools`, `hub_models`, and `hub_discovery` to resolve local tool, model, provider, preset, asset library, item, and project IDs.

For example, an Ollama Model Step can set `ollamaOptions` to `{"temperature":0,"seed":42,"num_predict":256}`. An RVC audio transform can set `rvcInference` to `{"pitchChange":-3,"pitchMethod":"harvest","indexRate":0}`. Put settings for the Map Collection reviewer inside `perItemValidation`. Omitting inference overrides preserves the backend defaults.

Use the configured values in the node's `config` in a draft or retrieved pipeline. Validate the complete definition with `hub_validate_pipeline`, then persist it with `hub_save_pipeline`. Previewing a node leaves the saved pipeline untouched.

### Editor projects

Call `hub_editor_create` with just `{"type":"photoEditor"}` for a blank canvas or `{"type":"sceneEditor"}` for an empty timeline. To start from media, also supply either `filePath` or a saved `outputId`. Set `reopen` on a saved edited output to reopen its project or import its original edit recipe. Use `hub_editor_projects` and `hub_editor_open` to find and read existing work. Project IDs are persistent. Layer, asset, sequence, track, and clip IDs are scoped to their project.

Pass the current revision to `hub_editor_update`. The edit action accepts the recipe returned by open. Preserve existing stroke IDs and omit the ID when adding a stroke. Each edit autosaves. Save creates a checkpoint, restore returns to that checkpoint, and saveAs creates an independent named copy. Relink takes a replacement file path of the same media kind. After a revision conflict, open the latest version before editing again.

Use `hub_editor_preview` to inspect a photo or a timed scene frame. Use `hub_editor_export` with a revision and request ID, then poll `hub_job_status`. Its result includes a run ID for `hub_outputs`. In a paused editor node, open the project ID in `pendingValidation.reviewContext` and use the same operations. A pass decision without an explicit recipe applies the project's current edits.

Editor project recipes also support editable photo objects and timelines at 24, 25, 30, 50, or 60 fps (default 30). For photo objects, the order of strokes is the paint order. Use shape brush, line, arrow or text. Points, stroke width and fontSize are normalized to the image (width for sizes). Text takes a local font family and a text string with optional newlines. Scale, rotation in degrees, hidden and locked apply to individual objects. Unlock a layer before editing it.

To convert a single-clip Video project, add timeline to its recipe. Reuse the existing sequence, visual track and first clip IDs from open. Create UUIDs for additional tracks and clips. Start with three tracks in order (visual, narration, music), each with id, kind, locked and clips. Append repeatable overlay, title, effects, music or narration tracks as needed. Later overlay tracks composite above earlier ones. Every clip has id, filePath, inFrame and frames. A null visual filePath uses the project source. Visual clips play consecutively in array order and can have start and end camera objects with zoom, x and y. Audio clips have a local filePath and an additional at field for their start frame on the sequence. Timelines created blank use autoLength, so audio can extend past the visuals or play on its own. Older timelines without autoLength end with the visual sequence. Change locked to false in a separate edit before modifying a locked track. Existing single-clip recipes remain supported.
Use hub_editor_clip_info with a local filePath to read its frame count, dimensions, audio presence and waveform peaks before placing a clip.

### Media dependencies, atomic edits and photo masks

Open a project to inspect `media`. Each asset has a project-scoped ID, local path, kind, missing flag and list of uses with clip or layer IDs. Unused imports stay in the bin. `missingDependencies` lists missing files used in the project. `missingSource` identifies a missing primary source. For `hub_editor_update`, supply the current project ID and revision and one of these actions.

| Action | Arguments | Result |
| --- | --- | --- |
| `importMedia` | `files` or `folderPath` | Imports references. Folder imports include supported media in subfolders. |
| `relinkAsset` | `assetId`, `filePath` | Replaces every use of the asset while retaining its ID. |
| `relinkFolder` | `fromFolder`, `folderPath` | Resolves relative paths under the replacement folder, verifying the entire move before committing. |
| `batch` | `operations` | Applies an ordered group as one revision and undo step. A failure leaves the previous revision intact. |

For example, split and move a visual clip with `[{"kind":"splitClip","id":"<clip UUID>","frame":217,"newId":"<new UUID>"},{"kind":"moveClip","id":"<new UUID>","index":2}]`. The split position is an absolute sequence frame. Pass `snap:true` to snap a split or timed move within three frames of a cut or caption boundary. Use `placeAsset` with an asset ID to create an image layer or timeline clip. Inspect the returned recipe and `affectedIds` after a batch.

Photo recipes store reusable `selection` geometry. Copy it to `sourceEffects.mask` or an image layer's `effects.mask` for a persistent visibility mask. Rectangles and ellipses use two normalized corners, freehand uses a polygon, and color selections take a hex color and normalized tolerance. Feather and brush radius are fractions of the target image width (color feather smooths the color threshold). Invert reverses base coverage; ordered paint/erase strokes modify it afterward. Effects retain the original file and accept brightness, contrast, saturation and temperature under `adjustments`, black/white/gamma under `levels`, and an ordered piecewise-linear `curve`. Image-layer blend modes are normal, multiply, screen, overlay, darken and lighten.


### Precision video edits and range audition

Use revision-checked batches for track creation, naming, reordering, and removal of empty additional tracks. Use `insertClip`, `overwriteClip`, and `insertGap` at an absolute frame on the main picture track. Inserting advances later picture and linked media; independently timed clips keep their positions. Overwriting replaces the covered picture and its corresponding linked segments. Roll the incoming cut with `rollEdit` or change the source interval with `slipClip`, using signed `deltaFrames`. Link a timed clip to a visual anchor with `linkClip` and detach it with `unlinkClip`. The three base tracks remain first for compatibility. Projects support up to 32 tracks, 256 clips per track and ten minutes total.

Call `hub_editor_audition` with a project ID, revision, startFrame (inclusive) and endFrame (exclusive) for up to 30 seconds of mixed playback. Optional preview sizes are 360, 640 and 960 pixels. The result contains a local video resource link, native MP3 audio, a stereo peak waveform and measurements taken on the mixed PCM before lossy encoding. The pre-limiter overload count is separate from output sample clipping. Integrated LUFS can be null for silence or ranges too short for gating. Identical render windows and source file signatures reuse cached results. The last 16 previews per project are retained; local video playback depends on the MCP client.
## Bounded results and lifecycle in 0.73

Use `detail` set to `full` on status or edit calls when a complete snapshot is needed. The default response summarizes work. Open a project for explicit readback. If a result has `resultId`, call `hub_result` with that ID and successive `offset` values from `nextOffset`. Concatenate the returned `json` strings, then parse once. A null next offset marks completion. Drafts and snapshots share a session cache of 64 entries and 32 MiB with a 15-minute lifetime. Disabling access invalidates handles.

For `hub_performance_view` action `body`, retain the returned planId, projectId, revision and objectId together. Use those fields with action `draft` and offset/limit to read keys, `check` to review, or `hub_performance_edit` action `direct` to commit. Use `place` for carries. To refine, supply the ID with body motion `refine`. Full explicit plans still work. Refresh a draft after scene or input changes. No project writes occur while drafting.

Footage index and sheet responses omit thumbnail data. Repeat sheet with the asset ID, page and a top-level `thumbnailIndex` matching a returned shot index. A client that supports MCP image content displays the JPEG. Text-only clients can use timing and index metadata.

For Studio lists, editor projects, pipelines and outputs, query matches text ignoring case. Use offset and limit to request pages. Editor projects accept type photoEditor or sceneEditor. Small unfiltered lists retain their original form.

Use `hub_lifecycle` with action delete, kind studio/editor/pipeline/output and the exact targetId. Review the name, revision, files and consequences. Repeat the same request with the confirmation token within five minutes. Changed targets require another preview. Active jobs, unresolved dependencies and links can prevent removal. No cascades. Managed files move to hub-recovery under their storage root. To recover with the Hub closed, match each numbered entry to its original path in restore.json. Never overwrite an existing item. Project deletion leaves source assets intact and output removal leaves intermediates intact.

Retention is off initially. Preview action retention with days from 1 to 3650, then confirm to move the listed copies and opt in to future cleanup when agent access starts and daily while enabled. Zero disables it. Each sweep moves up to ten unchanged, explicitly marked, unreferenced Studio pipeline copies. Editing a copy outside pipeline execution or confirming action promote with kind studio protects it. Older unmarked projects remain untouched.

Running Humanoit exposes a verified loopback address in launch results and editor discovery. If an embedded browser blocks IndexedDB, open that address in a normal Chrome or Edge profile. Export a portable file and verify it reopens before closing the tab. A successful launch or tab pairing does not confirm persistent browser storage.
