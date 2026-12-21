# Reusable Studio characters

Open **Characters, image to 3D and mesh cleanup**. All package creation jobs save a separate Character.gltf in Outputs. Keep this file when moving a character to another machine. It embeds the mesh, skins, supported textures, materials, facial bindings, baseline shape settings, proportions, named looks and any original glTF clips. Studio stores its extra settings under extras.localAIHubCharacter, version 1. Other glTF applications can open the active model but may discard Studio metadata on export.

## Choose a starting point

- **Character creator** builds either a stylized modular figure or an MPFB human. Both need Blender. Only the MPFB backend needs its extension. The modular figure uses individual rounded parts, a 16-joint skeleton, interchangeable hair and outfits, and five facial shapes. The MPFB backend produces a more detailed human with finger bones.
- **Character packages and wardrobe** can package the last generated rig, a chosen skinned GLB or glTF, or a selected scene actor. For Blender scenes first use Studio's existing armature extraction workflow. For a static mesh first use guided humanoid fitting or the creature and custom skeleton tools.
- **Open package** reuses a local library entry. The scene references the file, so retain it. For a package copied from another machine choose its glTF file and package the chosen model to register a local copy.

Saving a selected actor retains the skin, role map, expression controls, appearance and length adjustments. Scene-specific keys, layers, contacts, placement and dialogue stay in the project. Use Studio's portable scene handoff to move an entire performance.

## Appearance and clothing

Open **New look**, tint materials and adjust supported shapes. Name the look and save it. The resulting copy contains the new look and the previous ones. **Original** restores the base. Material colors multiply existing textures. Up to 24 looks can travel together. Use facial animation to review and edit detected bindings before saving an actor. Automatic mapping uses compatible morph and bone names. It cannot supply missing facial geometry.

**Fit aligned garment** accepts a static GLB or glTF already modeled around the character in the same coordinates and rest pose. Use one armature, uniquely named bones and a body without embedded animation. The Blender worker transfers and normalizes up to four influences from the nearest weighted body vertex. It warns for large distances. Review the result while bending the joints, especially around overlapping limbs. There is no automatic tailoring or cloth simulation. Use a new package per outfit. Garment fitting round-trips through Blender and can change material or mesh data.

## MCP

Use hub_studio_generation. Poll status with the returned jobId. Review warnings, then import with jobId, projectId and current revision. Only pass acceptWarnings after reviewing the warnings. Import before starting a new job.

```json
{
  "action": "avatar",
  "name": "Presenter",
  "character": {"height": 0.55, "weight": 0.45, "outfit": "short", "top": "#29648a"},
  "avatar": {"hair": "buns", "hairColor": "#422813"}
}
```

Use character for MPFB. Use packageCharacter with filePath or with projectId, revision and objectId. Inspect the returned avatar.materials and avatar.morphs before defining a look. The following avatar settings assume material index 0 and a jawOpen morph. Supply all variants to retain when replacing the list.

```json
{
  "variants": [
    {"name": "Evening", "colors": {"0": "#25314d"}, "appearance": {"jawOpen": 0.08}}
  ],
  "look": "Evening"
}
```

Use an empty look string for the original. Optional avatar settings include skin (zero-based), map (roles to glTF node indices), faceControls (the same destinations as facial animation) and garment (local model path). The packages action lists up to 500 recent packages. openPackage accepts a package filePath. A self-contained file must fit Studio's 128 MiB model limit, including base64 overhead.

