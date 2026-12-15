# Production assets and portable projects

## Reuse an approved variant

In Photo or Video, open **Media**, expand a file and choose **Tag production asset**. Record a character, prop, background, voice, look or other asset. Add a name, variant, approval state, source, model, generation settings and usage or rights notes. A tag attaches the file to this production even if no layer or clip currently uses it. Removing the tag leaves the underlying media alone.

**Save tag and copy to library** creates a separate local copy. Each publication is a new variant. Browse these copies in Asset Library Manager or under **Production assets** in another project's Media bin. Choose **Attach to project** to add the file and its metadata. Photo accepts images. A look here is a reference asset. This does not train a model or apply a grade.

## Collect and move

1. In the project menu, choose **Collect portable project** and select a destination. A new folder contains manifest.json, manifest.sha256 and a media directory. Keep the entire folder together.
2. Check collection warnings. Only opt into matching library fonts if you have redistribution rights. The manifest identifies included font files. Install trusted fonts as needed on the destination. Hub does not install them automatically.
3. On the destination computer, open the matching Photo or Video workspace and choose **Open portable project**. Select the folder containing manifest.json. Hub verifies the manifest and files, copies media into local managed storage, and creates new project IDs for the parent and linked children. It does not overwrite existing projects or depend on the transport folder after import.

Collection uses the current working edits, including linked photo documents, video compound snapshots and child timelines, active camera derivatives and their development files, masks, repair takes, LUTs, audio and tagged production references. It skips unrelated bin entries, caches, undo stacks, other library variants, model installations and application configuration. Rescan footage if a new search index is needed. Rendering developed images works without darktable. Further development requires darktable.

The version 1 manifest uses package-relative media paths, file sizes and SHA-256 checksums. These detect accidental changes, not authorship. Import only packages you trust. Supply shareable notes and settings. The editor rejects recognizable credential patterns and absolute paths in text. Original media and embedded metadata are copied intact, so review them before sharing.

## MCP

Use hub_editor_update with projectId and revision.

- For action production, specify assetId and production.mode tag or publish. Supply name, role, variant, approved (boolean), source, model, settings and notes inside production. All except approved are text. Roles are character, prop, background, voice, look and other.
- Mode list returns global entries. Mode attach takes production.id from that result. Mode detach removes the tag for assetId.
- Action packageProject takes an existing local folderPath. Optional production.includeFonts requires explicit redistribution rights. The result contains folderPath, file and project counts, and warnings.
- Use hub_editor_create with the matching type and packageFolder to import a new editable copy.

Run node scripts/verify-production.js and node scripts/verify-camera-photo.js for offline and camera round trips.
