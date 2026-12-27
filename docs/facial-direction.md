# Facial direction and dialogue

In 3D Studio select a skinned character in pose mode. Open Performance → Directed motion → Facial animation. Set In and Out to a range of up to 600 frames. All processing runs locally. Audio remains a review source. Mix the dialogue track in Video for final delivery.

## Calibrate once per character

Open **Face rig and secondary controls** and inspect the suggestions. Names and common aliases are starting points. Check local axes on the actual rig. Choose a control such as jawOpen, a joint and the XYZ degrees at full activation. Use **Add bone** or **Add detail morph** to drive several destinations together. Save the mapping on the character. Undo restores the previous mapping. Already applied performances retain their baked channels.

For MCP use hub_facial_animation with projectId, revision, objectId and action controls. The response lists morphs, bone IDs, suggested bindings and saved overrides. Action bind replaces the saved expressionMap. Use an empty object to reset overrides or null for an individual channel to disable automatic matching. IDs in this example are illustrative.

```json
{
  "jawOpen": [{"bone":12,"degrees":[18,0,0]}, "LipPart"],
  "lowerTeeth": null,
  "tongueUp": {"bone":13,"degrees":[-12,0,0]},
  "browInnerUp": ["InnerBrow", {"morph":"ForeheadFold","threshold":0.45,"gain":0.7}]
}
```

Lower teeth parented to the jaw normally inherit rotation. Detached teeth can use lowerTeeth. Tongue contacts use tongueUp for L and TD, and tongueOut for TH. Brow elevation can drive a wrinkleBrow target with a squared response. Detail morphs activate above threshold and reach gain at full input, clamped to 1. The editor drives existing shapes and rotating joints. It does not build missing geometry, weights, shader networks or joint pivots. If the jaw and teeth pivots differ, calibrate the source rig first.

## Time a performance

1. Choose dialogue and set the audio in-point. Select a cached tiny, base or small model under **Speech timing and performance**. Recognition uses offline Whisper with English word timestamps. Estimated sounds use spelling rules, so correct unusual words, abbreviations and names. If the model is missing, use the quick estimator or enter timing manually.
2. Edit the timing field. Words use seconds relative to the audio in-point, for example `[{"word":"blue","start":0,"end":0.4}]`. For precise sounds enter ARPAbet with absolute scene frames, for example `[{"phone":"B","frame":12},{"phone":"L","frame":14},{"phone":"UW","frame":16},{"phone":"SIL","frame":22}]`. Set lead to zero for exact timing. Positive lead moves mouth changes earlier. SIL closes the phrase.
3. Draft timed speech or a coordinated performance. The latter anticipates the next sound, preserves lip closures and adds emotional expression, eye movement, blinks and delayed head and neck rotation. Choose a target under Blinks and gaze. Use the offsets for fixed gaze or small adjustments. Review unmapped controls and check the plan before applying.
4. To combine a linked facial video with speech, set crop and smoothing in Body and face capture. Choose **Draft voice and face**. Timing takes precedence over cues, then selected audio, then the linked video's own audio. Capture mix controls upper-face and jaw contributions. Head motion is measured relative to the first detected sample. Missing frames use the directed performance. Start with a neutral view and check the result around gaps.

MCP actions recognize, speech, perform and combine use frame and end inclusive. recognize takes filePath, inSeconds, model and optional lead. Pass returned words or corrected phonemes with lead to speech, perform or combine. Alternatively pass cues directly. Additional cue shapes are TH, L, TD, KG, CH and R. Use emotion, targetId, x and y for direction. combine also supports captureMix, smoothing and crop. Apply the returned plan using hub_performance_view check and hub_performance_edit direct at the same revision.

## Direct a conversation

Save the actors' mappings, choose a listener, set the response and queue the current turn. Add replies by editing the list with the displayed object IDs. Each turn can have its own audio file and inSeconds, words, phonemes or cues. Check turns before applying. An actor can participate in only one turn at a time. The batch limit is 32 turns and 3,600 actor frames, counting listeners. Each actor can hold up to 100 directions.

MCP actions previewDialogue and dialogue use projectId, revision and lines. The preview reports coverage and unmapped channels. The second action applies all turns as one undo step. Each direction can then be muted or edited individually.

```json
[
  {"speaker":"a","listener":"b","frame":0,"end":23,"emotion":"warm","response":"focused","words":[{"word":"hello","start":0,"end":0.6}]},
  {"speaker":"b","listener":"a","frame":24,"end":47,"emotion":"surprised","response":"concerned","phonemes":[{"phone":"OW","frame":26},{"phone":"SIL","frame":34}]}
]
```

## Prepare and calibrate a character

**Character packages and wardrobe** offers **Prepare for facial animation on the copy**. The MCP equivalent is `hub_studio_generation` with action `packageCharacter` and `avatar: {"prepareFace":true}`. Existing bindings take precedence. Studio estimates missing jaw, brow, blink and lip shapes from vertices influenced by the mapped head. It assumes local Y up and positive Z forward. It selects one qualifying mesh, favoring head names and dense geometry. Use uncompressed, single-primitive geometry with a dedicated mesh instance and no embedded weight animation on that mesh. A poorly aligned head, hair or a mask may produce misplaced movement. The original file stays unchanged. This operation cannot create eye sockets, teeth or a mouth opening on an arbitrary closed mesh.

In **Face rig and secondary controls**, inspect controls and check face and hand coverage. The `validate` action of `hub_facial_animation` tests control output, finger mappings and finite pose transforms. It cannot assess visible deformation on an imported actor. Preview a blink and a smile before saving a take.

To calibrate, link a recording and select a range starting with a relaxed face followed by strong expressions. Choose **Learn from recording** or use `action: "calibrate"` with `neutralFrames` (default 5). Studio estimates the neutral median and expressive 95th percentile. Channels with less than 0.12 usable range retain raw tracking. A new calibration replaces the previous profile. Inspect or edit ranges with `controls` and `calibrate` using e.g. `calibration: {"jawOpen":{"neutral":0.1,"peak":0.8}}`. An empty object clears calibration. Include projectId, revision, objectId and the inclusive frame and end for video. Calibration affects future capture and combined performance drafts. Scripted speech keeps its authored levels. Package the selected actor to preserve its calibration.

Expression balance (`asymmetry` from -1 to 1) favors the actor's left or right mouth, brow, cheek and nose controls. It leaves blinks and gaze alone. Timed voice cues also drive lip press, lower lip depression and upper lip lift when those channels exist. Native viseme mappings continue to take priority.

Run `npm run verify:face-direction` for the local MCP and headless Blender test. It supplies synthetic tracker rows so calibration, missing samples and mouth closures are repeatable.
