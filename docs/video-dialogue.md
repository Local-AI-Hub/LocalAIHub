# Transcript and dialogue

In a video timeline, select a narration clip, open the clip inspector and expand **Transcript and dialogue**. This workspace assumes one speaker and a shared caption track for that speaker. Turn off looping and resolve overlapping narration on the selected track first.

1. Add or import timed lines in Captions, or transcribe the trimmed clip with Whisper. Transcription replaces the captions inside that clip. Split captions that straddle a trim boundary first.
2. Search for a phrase. Each matching timed occurrence gets its own timestamp. Untimed words fall back to the whole caption. Select a result to seek, play the source or audition up to 30 seconds of the mix. Clear **Edit matching words only** to work on the entire line.
3. Review a cut, or enter replacement text and choose an audio file, record through a microphone, or generate a take with Chatterbox using a permitted reference voice. Play the take before reviewing it. Recorder saves a separate file. Generating a take also creates a file without changing the timeline.
4. Set a 0–500 ms crossfade. Review the net duration and frame shift, then apply or cancel. The entered text becomes a timed caption. Optional Whisper transcription replaces just the new take’s caption with timed speech. Use Undo to restore the prior source, captions, timing and alternate takes.

Audio is joined in a new floating-point WAV. Each audible join overlaps by the selected fade. At a trim edge the unused source handle stays outside the fade. For replacements, **Fit slot** changes playback tempo while preserving pitch. The take, including crossfade overlap, must fit at 0.5–2 times speed. Review the recorded and fitted lengths and changed cues. The slot ends on the original sample, with later dialogue and picture fixed. Strong tempo changes can sound unnatural. Whisper timing is calculated on apply when selected.

**Ripple** moves narration and cues. Caption boundaries divide overlapping speech at the middle of the fade. Inside the edited clip, timing follows samples. Later clips on this narration track and subsequent captions move by the nearest whole frame. Picture, other tracks and markers stay in place. Check picture sync after changing duration, especially on a fixed-length sequence. Existing alternate takes belong to the previous timing and are detached on edit. The original files remain intact.

## MCP

Use `hub_editor_update` with `action: "dialogue"`, the current `projectId`, `revision`, narration `clipId` and a `dialogue` object. Use the returned revision after each project change.

- `{"mode":"search","query":"try again"}` returns matches and prior decisions. An empty query lists lines.
- `{"mode":"transcribe"}` uses Whisper for the selected clip.
- `{"mode":"review","operation":"remove","cueId":"…","crossfadeMs":15}` reports timing without committing. Optional zero-based `from` and exclusive `to` select timed words within a cue.
- For `operation: "replace"`, choose `dialogue.timing` of `fit` (desktop default) or `ripple` (legacy MCP default). Review reports the speed, cue count, first 100 cue changes, later clip movements and delivery settings. Include `dialogue.text` and top-level `filePath` pointing to the take. Set `dialogue.retimeWithWhisper` to true for fresh captions. Repeat the reviewed request with `mode: "apply"` to commit one undoable edit.
- `mode: "generate"` takes `cueId`, `text` and explicit `consent: true` with a permitted top-level reference `filePath`. Use the returned file as the take. Microphone capture stays in the desktop UI.

Run `node scripts/verify-dialogue.js` for synthetic audio, mix rendering, persistence, undo and simulated speech adapter checks.
