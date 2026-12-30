# Godot projects in Local AI Hub 0.74

Install Godot from Store or link a trusted folder containing one standard Windows Godot 4 stable editor. The folder picker accepts renamed Godot executables. Linking runs the selected editor to check its version and CLI, so only link software you trust. Launch opens the project manager. Library settings check the editor and matching Windows release template. An update downloads a newer stable editor alongside the old one and switches the link after verification. Disconnect leaves installations, templates and projects in place.

Managed setup uses the [official builds](https://github.com/godotengine/godot-builds/releases), the matching SHA-512 entry and the editor version. Install export templates separately in Godot. No templates, SDKs or characters are bundled. Review [Godot licensing](https://godotengine.org/license/) and asset terms before distributing builds.

## Pipeline and MCP

Use hub_tools with catalog true, hub_tool_action with action install and toolId godot, and hub_diagnostics with toolId godot. Use hub_node_types to discover godotProject. Validate and run through the regular pipeline tools, poll run status and use pipeline cancellation. Linking and updating are Library actions.

Choose a local projectFolder containing project.godot. Only set trusted to true for a trusted, script-free project. Choose task validate or export. The optional model port accepts Mesh Input or Humanoit Character with an embedded GLB. Connect PNG, JPEG or WebP to texture and WAV, Ogg Vorbis or MP3 to audio. Connect file to File Output for the ZIP and report to Text Output for the inspection. The copy adds files in hub_assets without placing them in the main scene.

- Validate creates a compatibility project ZIP. Open the extracted project in Godot to regenerate the local cache. The original project and its imports are never opened in the editor.
- Export requires preset set to the exact name of an existing Windows Desktop preset exporting all resources. The Hub recreates a standard unsigned x86_64 preset with that name, separate PCK and unmodified matching release template. It ignores the original destination and branding. Custom templates, signing, encryption, remote deployment and filtered exports are outside this profile. The ZIP contains the build. The verifier checks the PE and template digest and loads the pack in a separate empty project.
- The report includes the local working folder, log, resource measurements and any build details. Import and scene instantiation do not establish playability. No game or project scripts are launched.

The copy uses a local main .tscn path or matching scene UID and newly generated compatibility settings. Simple built-in nodes, lights, meshes and media are supported. It omits the default SVG icon, editor state and previous import settings. Use a small dedicated project without scripts, addons, extensions, external dependencies, links, unrelated files or an existing hub_assets folder. Limits include 512 entries, 256 MiB per asset, 512 MiB total, 4 MiB text scenes and three minutes per engine phase. This is a restricted input profile, not a sandbox for untrusted content.

## Source verification

Run node scripts/verify-godot-ipc.js and node scripts/verify-godot.js. The latter accepts a trusted editor folder and optionally a dressed native Animation rig GLB. Set HUB_TEST_GODOT_EXPORT=1 for installed matching templates. The installer fixture uses a local archive. Test live downloads separately.

For an automated GPU comparison, use the imported private copy from the report and the [Godot CLI](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html). Pass --path followed by the copy folder, --rendering-method gl_compatibility --resolution 512x512 --audio-driver Dummy --script followed by the absolute path to scripts/verify-godot-render.gd, then -- res://hub_assets/model.glb. Use the dressed native fixture with a left upper arm, jawOpen and the named pigmented materials in the verifier. Require GODOT_RENDER_OK and nonzero pixel changes for all six comparisons. The renderer test is separate from routine headless validation.
