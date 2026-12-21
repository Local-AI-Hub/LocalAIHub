# Physics and interactions

Open **Physics & interactions** in Studio. Distances are in meters, angles in degrees and Z is up. Choose a start and end frame. Saved interactions follow scene edits. Use the interaction list to remove a link. Use Undo for a bake. Save a scene state before experimenting with long shots.

## Direct a performance

- **Door** — Add a door in Scene tools. Select the door group and choose Hinge with offset [0,0,0] for its built-in pivot. Turn around Z. Leave Hold final transform enabled to chain relative turns. For example, turn 90 degrees to open and then -90 degrees to close. Select a character and add Hand or foot contact targeting the moving handle with zero offset. Adjust the character's position if the arm cannot reach.
- **Pickup** — Reach for the prop, then select the prop and attach it to the actor's rightHand at the end of the reach. A completed approach becomes a baked performance direction so the hand can carry the prop without a circular dependency. Preserve current grip keeps the relative transform. Transfer grip switches to a new carrier. With Hold final transform enabled, a later transfer can start after a gap and still keep the held position. Remove attachments and hinges before using Array. To drop a primitive, hold the final transform and start a rigid bake on the following frame.
- **Seating** — Position a mapped character in front of the chair, facing away from its back. Target the cushion with Sit. Tune the pelvis offset and transition time. Feet aim to stay planted. Arms can reach separately during the seated interval. Check the warning and review collisions after posing.
- **Collision review** — Inspect up to 300 frames per scan. The report uses approximations of mapped body segments, primitive surfaces and terrain. Cylinder checks follow the curved sides and flat ends. Nonuniform scaling can make these checks conservative. Neighboring limbs can touch normally. The scan diagnoses intersections and nearby surfaces. It does not automatically reposition an entire performance.

## Bake motion

Link Blender locally. Run one simulation at a time. Rigid motion replaces position and rotation keys within the chosen interval on up to 32 top-level boxes, cylinders or spheres. Choose a floor and passive colliders. For two bodies choose a fixed, point or hinge joint and a world pivot. For a hinge set the axis and angular limits. Re-bake after changing the physical setup.

Drape a free plane for 2–120 frames. Try a grid of 12, pin the edge and enable self-collision. The result is an animated glTF mesh. Studio hides the original plane. This is useful for curtains and loose fabric. It does not fit simulated garments to a skinned body. Use the secondary motion tools for rigged hair and accessories. Adjust gust strength, frequency, body radius and strand thickness for wind and collision response.

## Local assistants

Use hub_studio_action with action production, projectId, current revision and a production object. Refresh revision after each edit. Example production objects follow.

```json
{"task":"hinge","id":"doorGroup","axis":"z","angle":85,"offset":[0,0,0],"start":0,"end":36}
```

```json
{"task":"reach","id":"actor","target":"handle","limb":"rightHand","offset":[0,0,0],"ease":6,"start":0,"end":36}
```

Other tasks include attach, transfer, sit, unlink, collisions, rigid and cloth. Use linkId to unlink one interaction. Omitting it removes all interactions on the selected object. Use hub_secondary_motion for chain simulation. Attachment and hinge ranges are limited to 600 frames, sitting to 300. Remove circular dependencies before linking. Test with node scripts/verify-studio-physics.js using a local Blender installation.
