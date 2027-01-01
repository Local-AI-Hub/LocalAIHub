# Video grading

Select a picture or overlay clip and expand **Grading and picture scopes**. Check the source tags and choose the input transform and range for that clip. Working and output choices affect the whole sequence. A clip without an explicit input is interpreted as Rec.709 in a managed sequence. Original projects keep their existing render path until a grade or sequence color setting is applied.

## Matching shots

Measure a frame in each shot. The waveform shows luma by horizontal position, the parade separates red, green and blue, and the vectorscope plots Cb horizontally and Cr vertically. The grids show encoded levels from zero to full scale. A centered neutral cluster and aligned channels on a gray reference help identify a cast. Refresh the measurement after each edit. Scopes sample the composite up to 640 pixels on the long edge before delivery resizing or compression. They are not a broadcast compliance test.

Use the wheels or RGB sliders for lift, gamma and gain. Link a local 3D .cube with 2–65 samples per axis and a unit domain. The renderer interpolates tetrahedrally and mixes the result with the unmodified input. Keep the file alongside your media. Relink it after moving files. Choose a creative LUT designed for the working space. The input transform runs before the wheels and LUT.

## Local adjustments

Add an elliptical secondary, load the ungraded source frame and click the subject. Set radii, feather, level, saturation and tint. Position is normalized in source space before camera motion. Invert the mask to adjust the surroundings.

Track forward from a visible edge on normal-speed footage. The tracker follows translation by matching a luminance patch at 240 × 136. It bridges up to three missing positions if the original texture returns and reports the weak frames. Longer losses stop the track. The editor tracks up to 32 frames per pass with 64 positions per clip. Check the result after fast motion, occlusion or a source trim. Scrub and click the source again or adjust X and Y to replace a position. Between keys the center interpolates linearly. Size and rotation are not tracked.

## Color pipeline

- Input options are Rec.709, sRGB, [Sony S-Log3 with S-Gamut3.Cine](https://www.sony.jp/ls-camera/knowledge/pdf/TechnicalSummary_for_S-Gamut3Cine_S-Gamut3_S-Log3_V1_00.pdf), and Rec.2020 PQ. Auto range uses the decoder. Choose full or limited explicitly when the source is mislabeled. Use the range that matches the recorded code values.
- RGB transforms run on 16-bit planes with a 33-point grid per axis. Working space is encoded Rec.709 or Rec.2020 PQ. The composite is 10-bit 4:4:4 before output conversion. Effects operate on encoded values. Out-of-gamut values are clipped. SDR reference white maps to 100 cd/m² in PQ. PQ to SDR uses a highlight shoulder above 75 cd/m².
- ProRes 422 HQ and 4444 can carry limited-range Rec.2020 PQ when both working space and output are PQ. The MOV carries primaries, transfer and matrix tags. A separate range flag may be absent. Use SRT or VTT for captions on PQ masters. PQ scopes measure the PQ picture before SDR monitoring.
- Frame previews, proxy playback, H.264 and PNG use SDR. Graded H.264 uses Rec.709 tags. PNG is rendered as SDR RGB. Preview JPEGs are 8-bit. There is no HDR display calibration, HLG, automatic camera detection, dynamic HDR metadata, mastering display or content light metadata.

## MCP

Call `hub_editor_grading` with projectId, revision and action. For `scopes`, pass a sequence frame. Each 96 × 96 density grid is row-major, top to bottom. For `source` and `track`, pass clipId and a clip-local frame. Track accepts a count of 2–64 and returns proposed keys. Apply them with `hub_editor_update` batch `patchClip`, preserving the other grade and secondary fields. The grade patch replaces the whole grade. Timeline color is set via the timeline recipe.

Run `node scripts/verify-video-grade.js` to check render samples, scopes, tracking and metadata.

## Ordered finishing

After the secondary, use up to eight editable stages under Grading. Move or disable stages to compare their combined effect. This is a linear stack, without arbitrary graph connections. MCP grade.stack entries use type curve (channel rgb, r, g or b and normalized point pairs), hsl (hue, width and softness in degrees, s and l ranges from 0 to 1, exposure and saturation), opacity (amount 0 to 1) or region (secondary controls with optional points). HSL qualification uses a sampled LUT, so check narrow selections on the actual footage.

Each region can track separately. Use an ellipse or 3–12 clockwise convex polygon vertices in normalized source coordinates. Request track with zero-based stage and apply the reviewed keys to that region. For three to five corners use planar:true and store the proposals as planeKeys instead of translation keys. Independent vertex texture patches approximate planar motion. Check every corner for drift, occlusion and perspective changes. Use short normal-speed runs of up to 64 frames. Run `node scripts/verify-editor-gh.js` for neutral timing, pixel, audio and interchange checks.

See [Production editing](video-production.md) for the additional Sequence controls and MCP fields.
