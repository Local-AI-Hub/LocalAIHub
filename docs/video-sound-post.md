# Video sound postproduction

Select a narration, music, effects or main or independent picture track or clip and open **Sound processing**. Main picture audio follows the primary cut. Independent picture sound follows its placement and continues across camera visibility switches unless muted. Overlays and titles have no audio path. A freeze or speed curve silences picture sound as before.

- Enable a high-pass filter or remove 50/60 Hz hum and its next two harmonics. Spectral denoise uses a fixed noise floor. Start with modest reduction and audition consonants and room tone.
- The equalizer has low and high shelves at 120 Hz and 6 kHz plus a sweepable mid band. De-essing targets sibilance. Adjust the compressor threshold, ratio, attack and release to control peaks.
- Bypass skips that insert chain while retaining settings. Clip processing precedes gain, automation and fades. Track processing follows the combined clips and the existing track level. Use range audition to hear the mix and check pre- and post-limiter peaks.

## Routing and delivery

Each track has a primary bus. Additional post-processing sends can feed the other dialogue, music and effects buses at gain 0 to 2. Duplicate sends to the primary bus are ignored. Buses cannot feed one another. Main picture and narration default to dialogue. Music and effects default to their matching bus. Track mute and solo determine the inputs to the mixer. Music ducking uses audible narration tracks before bus faders, even if you route them elsewhere. Solo the music **bus** to hear the ducked bed alone. Track solo can remove the narration key.

Use **Sequence â†’ Sound buses** for level, mute and solo. Mute wins over solo. Buses feed the master directly. There are no feedback sends.

**Export Sound stems + pre-limiter mix** follows the applied delivery range at the sequence clock. Each file is stereo 48 kHz 32-bit floating point. Empty or muted buses still produce aligned silent files. Sum dialogue.wav, music.wav, effects.wav and any additional aux_ stems at unity gain to recover reference.wav, including ducking and bus levels. The video master also applies limiting and make-up gain. The mix.json manifest records routes, frame boundaries and sample count. Allow about 5.53 GB per hour for the four default WAVs plus temporary render space. Each additional stereo bus needs about 1.38 GB per hour.

## Waveform restoration

Install Audacity from Store or link the folder containing Audacity.exe. The Store downloads the official x64 portable archive, verifies the pinned SHA-256 and extracts it under the chosen tools folder. Library offers launch, open folder and disconnect. Disconnecting leaves the files on disk.

1. Select a narration, music or effects clip and open **Waveform restoration and takes**. Audition the waveform. Choose the full source to keep every handle, or choose the clip and adjust its start and exclusive end in frames. Looped sources use full-source repair.
2. **Open copy in Audacity** creates a separate 32-bit float WAV and placement.json. **Export working WAV** lets you choose a folder and use another editor. Both paths use the first audio stream before mixer effects.
3. Repair the copy and export a new WAV at the same sample rate and channel count. Keep the time origin and preserve sample count for a selection. A project file is not an audio export.
4. Use **Import repaired take** with the same selection. Listen and review the sample count, rate, channels and duration change. Cancel leaves the project unchanged. A full replacement must cover the existing trim. A selection is spliced into a new full-length WAV with the surrounding audio preserved.
5. Switch between the current and previous takes from this panel. Imports keep the original file intact and store new audio under the project assets folder. Keep the original accessible. Up to 16 alternate takes can be retained per clip. Timeline position, source in-point and mix settings stay fixed. Matching duration alone cannot detect a shifted performance.

## Agent access

Use hub_editor_update with exportStems or exportRepairCopy and the current project ID and revision. The repair copy also requires clipId. Supply openInAudacity=true to launch the copy. For a selection, pass repairRange with clip-relative startFrame and exclusive endFrame. Use reviewAudioTake, then importAudioTake with the same clipId, optional repairRange and the edited filePath. To restore a saved take, use its filePath without repairRange. For batch edits use patchTrack with bus or sound, or patchClip with sound. For example, a track patch can contain

```json
{"bus":"dialogue","sound":{"highpass":80,"hum":60,"noise":8,"floor":-50,"mid":2,"frequency":1800,"deess":45,"threshold":-18,"ratio":3,"attack":12,"release":150}}
```

Supply the full sound object when patching it. Omit a processor to disable it. The threshold enables compression and noise enables denoising. Use timeline.buses in the recipe for bus settings, for example {"music":{"volume":0.7,"solo":false,"mute":false}}.

Run node scripts/verify-sound-post.js to check attenuation, bypass, timing, stem reconstruction, routing and repair history.

## Sample edits and stereo balance

Use sound.pan from -1 (left) to 1 (right) on clips, tracks and buses. It attenuates the opposite stereo channel. Track sends use a map such as `{"effects":0.5}`. On timed audio clips, sampleEdit applies source skip, optional length, linear gain keys and leading delay inside the frame placement at 48,000 samples per second. For example, `{"skip":7,"delay":13,"length":1000,"keys":[{"sample":0,"gain":0},{"sample":500,"gain":1}]}` fades in after 13 samples. Key positions count from the trimmed source before delay. Use up to 32 keys. Clear sample edits before splitting. Use PCM to check timing independently of AAC encoder delay.

See [Production editing](video-production.md) for the additional Sequence controls and MCP fields.
