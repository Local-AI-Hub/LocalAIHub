# Compositing and retiming

Select a picture or overlay in the Video editor and open **Compositing and retiming**. Effects belong to that clip. The existing motion controls remain available. Changes participate in the project history. Keep the Hub project for adjustable effects. OTIO stores these settings as metadata.

## Cut out a subject

Choose **Chroma key** and select the screen color. Increase tolerance until the screen clears, then adjust edge softness. Spill removal reduces excess dominant screen color. It can affect similarly colored foreground details. The key measures RGB distance in the working space after grading.

Use a **Tracked mask** to limit coverage to a feathered ellipse or invert it to remove the inside. The mask and key multiply existing alpha. **Preview matte** displays coverage as grayscale on that layer in the monitor and proxies. Disable it to judge the composite. Delivery renders the actual transparency even when preview matte is checked. Use ProRes 4444 or PNG to keep transparency.

## Follow a subject or stabilize a shot

Load the source at the playhead. Click a textured patch and adjust the radii. Track forward up to 32 frames at a time. The tracker matches a luminance template and stops on weak matches. Choose **Key position** to set a manual anchor. Once keys exist, adjusting X or Y replaces the position at the playhead. Move through the shot and check for drift. A clip can hold 64 keys per effect.

On main and independent pictures, **Stabilize shot** offsets camera translation relative to the chosen reference position. Pick a stationary feature in the scene. Strength blends the correction and crop zoom hides exposed edges. This does not correct camera roll, rolling shutter or lens distortion.

## Replace a sign

1. Place the graphic on an overlay above the main video. Set the overlay motion to centered, full size unless you want additional animation.
2. Enable **Four-corner pin**. Load the background, choose a corner and click its target. Work clockwise from top left. Keep the quad convex.
3. Track forward. Each corner follows its own texture patch. The four correspondences define a projective warp. Place manual keys when a corner is obscured. Check the result at actual playback size.

Automatic pinning follows one normal-speed background shot at a time with sequence fit applied. It stops at cuts. Use manual corner keys on zoomed, stabilized or retimed backgrounds. Tracking is translation-based per patch, so fast moves, motion blur and occlusions can require corrections. Check all stored keys after changing source trims or relinking media.

## Change speed

**Variable speed** replaces constant speed or freeze on main and independent pictures. Independent picture sound follows constant speed and is muted on freezes and ramps. Set the speed at frame zero, move the playhead and adjust the slider to add keys. The graph interpolates speed linearly from 0.25× to 4× with up to 16 keys. The area under the curve determines how much source is used. Leave enough source after the in point. Clip length stays fixed. Splits carry the fractional source offset into the second clip.

Frame sampling is the default. The optical-flow option uses FFmpeg bidirectional block motion estimation and compensated interpolation at four times the sequence rate. It is CPU intensive and uses opaque 8-bit SDR processing. Use sampling for alpha, high precision, log, PQ, very small pictures or artifacts around cuts. Source audio on ramped clips is muted, including constant sections of a ramp. Separate narration, music and effects remain on the sequence clock.

## Agent access

Use `hub_editor_update` batch `patchClip` with the complete `fx` object. Omit an effect to clear it. Supported fields are `key`, `mask`, `stabilize`, `pin` and `ramp`. Coordinates are normalized and frames are clip-local.

For `hub_editor_grading`, supply projectId, revision, clipId, frame and mode (`mask`, `stabilize` or `pin`). Use action `source` to inspect the frame and `track` to request 2–64 frames. Pin mode reads the underlying shot. Merge the returned position or corner keys into the effect and commit the patch. Keep existing keys outside the measured interval.

Run `node scripts/verify-video-fx.js` for the service and render checks.
