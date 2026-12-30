# Automated compatibility render test on a private, already imported native GLB.
extends SceneTree
var camera: Camera3D
var meshes
func _initialize():
 run.call_deferred()

func shot(span, height):
 camera.size = span
 camera.position = Vector3(0,height,3)
 await process_frame
 await process_frame
 await RenderingServer.frame_post_draw
 return root.get_texture().get_image()

func compare(a,b,label):
 var count = 0
 for y in a.get_height():
  for x in a.get_width():
   var d = a.get_pixel(x,y)-b.get_pixel(x,y)
   if abs(d.r)+abs(d.g)+abs(d.b)>0.12:
    count += 1
 print(label," changed pixels ",count)
 if count < 32:
  quit(1)
  return false
 return true

func run():
 var model = load(OS.get_cmdline_user_args()[0]).instantiate()
 root.add_child(model)
 camera = Camera3D.new()
 camera.projection = Camera3D.PROJECTION_ORTHOGONAL
 root.add_child(camera)
 var light = DirectionalLight3D.new()
 root.add_child(light)
 meshes = model.find_children("*","MeshInstance3D")
 var skel = model.find_children("*","Skeleton3D")[0]
 var rest = await shot(1.35,1.10)
 var arm = skel.find_bone("upperarm_l")
 if arm<0:
  quit(1)
  return
 skel.set_bone_pose_rotation(arm,Quaternion(Vector3.FORWARD,0.8)*skel.get_bone_pose_rotation(arm))
 if not compare(rest,await shot(1.35,1.10),"arm"): return
 var face = await shot(0.3,1.60)
 for m in meshes:
  var jaw = m.find_blend_shape_by_name("jawOpen")
  if jaw>=0: m.set_blend_shape_value(jaw,1.0)
 if not compare(face,await shot(0.3,1.60),"jaw"): return
 for name in ["Combed hair","Eyebrows","Lashes","Enamel and gums"]:
  for m in meshes:
   m.visible = m.get_active_material(0).resource_name==name
  var actual = await shot(0.31,1.60)
  for m in meshes:
   if m.visible: m.get_active_material(0).vertex_color_use_as_albedo=false
  if not compare(actual,await shot(0.31,1.60),name): return
 print("GODOT_RENDER_OK")
 quit()
