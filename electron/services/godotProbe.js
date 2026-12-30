// This fixed SceneTree is written outside the project, never exported. Inputs
// are data in a separate manifest, never interpolated into GDScript.
module.exports = `extends SceneTree

func _initialize():
    var args = OS.get_cmdline_user_args()
    var files = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
    if args.size() == 2 and not ProjectSettings.load_resource_pack(args[1]):
        quit(2)
        return
    var rows = []
    for file in files:
        var resource = load("res://" + file)
        if not resource:
            quit(3)
            return
        var row = {"file":file,"type":resource.get_class()}
        if resource is PackedScene:
            var scene = resource.instantiate()
            if not scene:
                quit(4)
                return
            var bones = 0
            var arms = false
            var shapes = 0
            var meshes = 0
            var skins = 0
            var colors = 0
            var textures = 0
            for skeleton in scene.find_children("*","Skeleton3D",true,false):
                bones += skeleton.get_bone_count()
                for i in skeleton.get_bone_count():
                    if skeleton.get_bone_name(i) in ["LeftUpperArm","upperarm_l","LeftArm","mixamorig_LeftArm"]:
                        arms = true
            for m in scene.find_children("*","MeshInstance3D",true,false):
                if not m.mesh: continue
                meshes += 1
                if m.skin and m.skin.get_bind_count()>0 and m.get_node_or_null(m.skeleton) is Skeleton3D:
                    skins += 1
                shapes = max(shapes,m.get_blend_shape_count())
                for i in m.mesh.get_surface_count():
                    var mat = m.get_active_material(i)
                    if mat is BaseMaterial3D and mat.albedo_texture and mat.albedo_texture.get_width()>0:
                        textures += 1
                    if m.mesh is ArrayMesh and m.mesh.surface_get_format(i) & Mesh.ARRAY_FORMAT_COLOR:
                        if mat is BaseMaterial3D and mat.vertex_color_use_as_albedo:
                            colors += 1
            row.merge({"meshes":meshes,"bones":bones,"skins":skins,"arm":arms,"shapes":shapes,"colors":colors,"textures":textures})
            scene.free()
        elif resource is Texture2D:
            row.width = resource.get_width()
            row.height = resource.get_height()
        elif resource is AudioStream:
            row.seconds = resource.get_length()
        rows.append(row)
    print("HUB_GODOT:",JSON.stringify(rows))
    quit()
`;
