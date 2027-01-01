extends SceneTree

func v(a):
    return Vector3(a[0],a[2],-a[1])

func add(root,parent,node,title):
    parent.add_child(node)
    node.name=title
    node.owner=root
    return node

func _initialize():
    var notice=FileAccess.open("res://GODOT-LICENSE.txt",FileAccess.WRITE)
    notice.store_string(Engine.get_license_text()+"\n"+JSON.stringify(Engine.get_copyright_info(),"  ")+"\n"+JSON.stringify(Engine.get_license_info(),"  "))
    notice.close()
    var data=JSON.parse_string(FileAccess.get_file_as_string("res://stage.json"))
    var plan=data.plan
    var stream=FileAccess.open("res://geometry.bin",FileAccess.READ)
    var root=Node3D.new()
    root.name="Walkthrough"
    root.set_script(load("res://player.gd"))
    var pages={}
    for i in data.records.size():
        var rec=data.records[i]
        var key=str(int(rec.page))
        if not pages.has(key):
            var mat=StandardMaterial3D.new()
            mat.albedo_texture=load("res://"+key+"_BaseColor.png")
            mat.roughness_texture=load("res://"+key+"_Roughness.png")
            mat.metallic_texture=load("res://"+key+"_Metallic.png")
            mat.metallic=1.0
            mat.normal_enabled=true
            mat.normal_texture=load("res://"+key+"_Normal.png")
            mat.emission_enabled=true
            mat.emission_texture=load("res://"+key+"_Light.png")
            mat.emission=Color.WHITE
            mat.set_meta("on_map",mat.emission_texture)
            if plan.switchedLights.size():
                mat.set_meta("off_map",load("res://"+key+"_Off.png"))
            pages[key]=mat
        var mesh=ArrayMesh.new()
        for surface in rec.surfaces:
            var st=SurfaceTool.new()
            st.begin(Mesh.PRIMITIVE_TRIANGLES)
            for k in int(surface.count):
                var point=Vector3(stream.get_float(),stream.get_float(),stream.get_float())
                st.set_normal(Vector3(stream.get_float(),stream.get_float(),stream.get_float()))
                var original=Vector2(stream.get_float(),stream.get_float())
                st.set_uv(Vector2(stream.get_float(),stream.get_float()))
                st.set_uv2(original)
                st.add_vertex(point)
            st.generate_tangents()
            st.set_material(pages[key])
            st.index()
            st.commit(mesh)
            mesh.surface_set_name(mesh.get_surface_count()-1,"Slot"+str(int(surface.slot)))
        if ResourceSaver.save(mesh,"res://mesh"+str(i)+".res")!=OK:
            quit(2)
            return
        mesh.take_over_path("res://mesh"+str(i)+".res")
        var id=plan.include[i]
        var action={}
        for item in plan.interactions:
            if item.object==id:
                action=item
        var body=add(root,root,StaticBody3D.new(),"Object"+str(i))
        body.set_meta("source",id)
        body.position=v(rec.origin)
        if action.size():
            body.set_meta("interaction",action)
            if action.has("pivot"):
                body.position=v(action.pivot)
        var visual=add(root,body,MeshInstance3D.new(),"Visual")
        visual.mesh=mesh
        visual.position=v(rec.origin)-body.position
        if plan.sampleProps and action.get("kind","")=="pickup":
            visual.material_override=pages[key].duplicate()
            body.set_meta("points",data.lights)
        if plan.collision.has(id) or action.size():
            var shape=add(root,body,CollisionShape3D.new(),"Collider")
            shape.shape=mesh.create_trimesh_shape()
            shape.shape.backface_collision=true
            shape.position=visual.position
    if stream.get_position()!=stream.get_length():
        quit(3)
        return
    var sun=add(root,root,DirectionalLight3D.new(),"Fill")
    sun.rotation_degrees=Vector3(-55,25,0)
    sun.light_energy=.35
    var player=add(root,root,CharacterBody3D.new(),"Player")
    player.position=v(plan.start)+Vector3.UP*.93
    var capsule=add(root,player,CollisionShape3D.new(),"Capsule")
    capsule.shape=CapsuleShape3D.new()
    capsule.shape.height=1.76
    capsule.shape.radius=.28
    var camera=add(root,player,Camera3D.new(),"Eyes")
    camera.position.y=.68
    camera.current=true
    var ray=add(root,camera,RayCast3D.new(),"Reach")
    ray.target_position=Vector3(0,0,-3)
    root.set_meta("expected",data.records.size())
    root.set_meta("floor_id",plan.floor)
    root.set_meta("zones",plan.zones)
    root.set_meta("switched",plan.switchedLights)
    var packed=PackedScene.new()
    if packed.pack(root)!=OK or ResourceSaver.save(packed,"res://main.tscn")!=OK:
        quit(4)
        return
    root.free()
    quit(0)

