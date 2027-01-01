extends SceneTree

func _initialize():
    check_room.call_deferred()

func check_room():
    var room=load("res://main.tscn").instantiate()
    root.add_child(room)
    for i in 30:
        await physics_frame
    var actor=room.get_node("Player")
    var bodies={}
    for node in room.get_children():
        if node is StaticBody3D:
            bodies[node.get_meta("source")]=node
    var ok=actor.is_on_floor() and actor.test_move(actor.transform,Vector3(0,0,-4))
    var at_obstacle=actor.transform
    at_obstacle.origin.x=1.5
    ok=ok and actor.test_move(at_obstacle,Vector3(0,0,-2))
    room.interact(bodies.Door)
    await physics_frame
    ok=ok and not actor.test_move(actor.transform,Vector3(0,0,-4))
    actor.move_and_collide(Vector3(0,0,-4))
    ok=ok and actor.position.z < -1.9
    var rough=Image.load_from_file("res://0_Roughness.png")
    var metal=Image.load_from_file("res://0_Metallic.png")
    var normal=Image.load_from_file("res://0_Normal.png")
    var lit=Image.load_from_file("res://0_Light.png")
    var dark=Image.load_from_file("res://0_Off.png")
    var valid=0
    var changed=0
    for x in rough.get_width():
        for y in rough.get_height():
            if abs(rough.get_pixel(x,y).r-.6)<.03 and abs(metal.get_pixel(x,y).r-.2)<.03 and normal.get_pixel(x,y).b>.95:
                valid+=1
            if lit.get_pixel(x,y).r-dark.get_pixel(x,y).r>.04:
                changed+=1
    print("ROOM ",ok," ",actor.position," ",valid," ",changed)
    quit(0 if ok and valid>200 and changed>100 else 9)
