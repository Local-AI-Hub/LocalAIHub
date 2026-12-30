import bpy,sys,math
from pathlib import Path
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
mat=bpy.data.materials.new('Satin')
mat.diffuse_color=(.2,.4,.8,1)
bpy.ops.object.armature_add()
rig=bpy.context.object
rig.name="Pilot"
rig.data.bones[0].name="Pivot"
rig.scale=(1.1,.9,1.2)
for frame,x in [(1,0),(6,.04),(12,-.03)]:
    rig.location.x=x
    rig.rotation_euler=(x,0,2*x)
    rig.keyframe_insert(data_path="location",frame=frame)
    rig.keyframe_insert(data_path="rotation_euler",frame=frame)
other=rig.copy()
other.data=rig.data.copy()
other.name="Performer"
other.data.bones[0].name="Crown"
other.scale=(.7,1.3,.8)
scene.collection.objects.link(other)
bpy.ops.mesh.primitive_cube_add(location=(0,0,-.2))
box=bpy.context.object
box.name='Support'
box.scale=(2,2,.2)
for frame,z in [(1,-.2),(12,-.18)]:
    box.location.z=z
    box.keyframe_insert(data_path="location",frame=frame)
for name in ['Drape','Sheet']:
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=6,y_subdivisions=6,size=.5,location=(0,0,.06 if name=='Sheet' else .255))
    obj=bpy.context.object
    obj.name=name
    obj.scale=(1.2,.85,1)
    if name=='Drape':obj.rotation_euler.x=1.45
    obj.data.materials.append(mat)
    for label,ids in [('Stay',[v.index for v in obj.data.vertices if v.co.y>.23]),('Catch',[0,1])]:
        obj.vertex_groups.new(name=label).add(ids,1,'REPLACE')
    obj.modifiers.new('Finish','SOLIDIFY').thickness=.001
curves=bpy.data.hair_curves.new('Fibers')
hair=bpy.data.objects.new('Locks',curves)
scene.collection.objects.link(hair)
curves.add_curves([6,6,6,6])
curves.materials.append(mat)
for i,p in enumerate(curves.points):
    p.position=(.02*(i//6),.02*(i%6),.39-.08*(i%6))
    p.radius=.003-.0003*(i%6)
marker=curves.attributes.new('strand-weight','FLOAT','POINT')
for i,v in enumerate(marker.data):v.value=i/24
import json
snapshot={o.name:[[list(loop.uv) for loop in layer.data] for layer in o.data.uv_layers]
          for o in (scene.objects['Drape'],scene.objects['Sheet'])}
Path(sys.argv[-1]).with_suffix('.json').write_text(json.dumps(snapshot))
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
