extends Node3D

@onready var player=$Player
@onready var eyes=$Player/Eyes
@onready var ray=$Player/Eyes/Reach
var held=null
var lit=true
var testing=false

func _ready():
    ray.add_exception(player)
    testing=OS.get_cmdline_user_args().has("--hub-test")
    if testing:
        verify()
    else:
        Input.mouse_mode=Input.MOUSE_MODE_CAPTURED

func _unhandled_input(e):
    if e is InputEventMouseMotion and Input.mouse_mode==Input.MOUSE_MODE_CAPTURED:
        player.rotate_y(-e.relative.x*.002)
        eyes.rotation.x=clamp(eyes.rotation.x-e.relative.y*.002,-1.48,1.48)
    if e is InputEventMouseButton and e.pressed:
        Input.mouse_mode=Input.MOUSE_MODE_CAPTURED
    if e is InputEventKey and e.pressed and not e.echo:
        if e.keycode==KEY_ESCAPE:
            Input.mouse_mode=Input.MOUSE_MODE_VISIBLE
        if e.keycode==KEY_E:
            interact(held if held else ray.get_collider())

func interact(body):
    if not body or not body.has_meta("interaction"):
        return
    var a=body.get_meta("interaction")
    if not body.has_meta("home"):
        body.set_meta("home",body.transform)
    var opening=not body.get_meta("opened",false)
    body.set_meta("opened",opening)
    match a.kind:
        "switch":
            lit=not lit
            $Fill.visible=lit
            for item in get_children():
                if item is StaticBody3D:
                    var material=item.get_node("Visual").get_active_material(0)
                    material.emission_enabled=lit or material.has_meta("off_map")
                    material.emission_texture=material.get_meta("on_map" if lit or not material.has_meta("off_map") else "off_map")
                    sample_light(item)
        "pickup":
            held=body if opening else null
            body.collision_layer=0 if opening else 1
            if opening:
                carry()
        "hinge":
            body.transform=body.get_meta("home")
            if opening:
                body.rotate_y(deg_to_rad(a.degrees))
        "slide","drawer":
            body.transform=body.get_meta("home")
            if opening:
                body.position+=Vector3(a.delta[0],a.delta[2],-a.delta[1])

func sample_light(body):
    if not body.has_meta("points"):
        return
    var value=.08
    for light in body.get_meta("points"):
        if not lit and get_meta("switched").has(light.name):
            continue
        var p=Vector3(light.position[0],light.position[2],-light.position[1])
        value+=light.watts/(120.0*max(.25,p.distance_squared_to(body.global_position)))
    body.get_node("Visual").material_override.emission_energy_multiplier=clamp(value,.08,2.0)

func carry():
    held.global_position=eyes.to_global(Vector3(0,-.2,-1.15))-held.get_node("Visual").get_aabb().get_center()-held.get_node("Visual").position

    sample_light(held)

func _physics_process(dt):
    var move=Vector3.ZERO
    if not testing:
        move=Vector3(int(Input.is_physical_key_pressed(KEY_D))-int(Input.is_physical_key_pressed(KEY_A)),0,int(Input.is_physical_key_pressed(KEY_S))-int(Input.is_physical_key_pressed(KEY_W))).normalized()
    move=player.transform.basis*move*3.4
    player.velocity=Vector3(move.x,max(-30.0,player.velocity.y-18*dt),move.z)
    player.move_and_slide()
    if held:
        carry()
    for zone in get_meta("zones"):
        var p=Vector3(zone.center[0],zone.center[2],-zone.center[1])
        for index in zone.indices:
            get_child(int(index)).get_node("Visual").visible=player.position.distance_to(p)<=zone.radius

func verify():
    var start=player.position
    for i in 24:
        await get_tree().physics_frame
    var ok=player.is_on_floor() and player.position.distance_to(start)<.35
    var floor_hit=player.get_world_3d().direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(player.position,player.position-Vector3.UP*1.3,1,[player.get_rid()]))
    ok=ok and floor_hit.size()>0 and floor_hit.collider.get_meta("source","")==get_meta("floor_id")
    var count=0
    var actions=0
    for body in get_children():
        if not body is StaticBody3D:
            continue
        count+=1
        var mesh=body.get_node("Visual").mesh
        for s in mesh.get_surface_count():
            var m=mesh.surface_get_material(s)
            ok=ok and mesh.surface_get_array_len(s)>0 and m.albedo_texture and m.normal_texture and m.emission_texture and m.roughness_texture and m.metallic_texture
        if body.get_meta("source")==get_meta("floor_id"):
            ok=ok and body.has_node("Collider") and body.get_node("Collider").shape!=null
        if body.has_meta("interaction"):
            actions+=1
            ok=ok and body.has_node("Collider") and body.get_node("Collider").shape!=null
            var before=body.transform
            var kind=body.get_meta("interaction").kind
            interact(body)
            if kind=="switch":
                ok=ok and not lit and not $Fill.visible
                if get_meta("switched").size():
                    var material=body.get_node("Visual").get_active_material(0)
                    ok=ok and material.emission_texture!=null and material.emission_texture!=material.get_meta("on_map")
            elif kind=="pickup":
                ok=ok and held==body and body.collision_layer==0
            else:
                ok=ok and not body.transform.is_equal_approx(before)
            interact(body)
            ok=ok and lit and not held and body.collision_layer==1
    if ok and count==get_meta("expected"):
        print("HUB_VERIFIED ",count," ",actions)
        get_tree().quit(0)
    else:
        print("HUB_FAILED ",player.position," ",start)
        get_tree().quit(5)

