import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=False)
s=bpy.context.scene
s.name="Main shot"
s.render.resolution_x=160
s.render.resolution_y=96
s.render.fps=25
s.frame_start=3
s.frame_end=7
s.render.engine="CYCLES"
s.cycles.samples=1
s.cycles.device="CPU"
s.render.filepath="//untouched.png"
cam=s.camera.copy()
cam.name="Empty sky"
cam.rotation_euler.x+=3.14
s.collection.objects.link(cam)
s.timeline_markers.new("Cut",frame=4).camera=cam
bpy.data.scenes.new("No cameras")
bpy.data.images.new("Missing",32,32).source='FILE'
bpy.data.images['Missing'].use_fake_user=True
bpy.data.images['Missing'].filepath='//missing-texture.png'
bpy.ops.object.armature_add()
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])

