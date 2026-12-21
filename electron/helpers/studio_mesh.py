"""Prepare static props in a disposable Blender session. Never write the source file."""
import bpy,bmesh,json,sys
from mathutils import Vector
j=json.load(open(sys.argv[-1],encoding='utf8'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=j['source'])
scene=bpy.context.scene
meshes=[o for o in scene.objects if o.type=='MESH']
if not meshes or any(o.type=='ARMATURE' for o in scene.objects):raise ValueError('Use a static mesh')
before=sum(len(o.data.polygons) for o in meshes)
bpy.ops.object.select_all(action='DESELECT')
for obj in meshes:
    mat=obj.matrix_world.copy()
    obj.parent=None
    obj.animation_data_clear()
    obj.matrix_world=mat
    obj.data=obj.data.copy()
    obj.select_set(True)
bpy.context.view_layer.objects.active=meshes[0]
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.object.join()
obj=bpy.context.object
if obj.data.shape_keys:raise ValueError('Use a static prop')
bm=bmesh.new()
bm.from_mesh(obj.data)
bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=j['weld'])
bmesh.ops.dissolve_degenerate(bm,edges=list(bm.edges),dist=0.000001)
bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
if j['largest']:
    remaining=set(bm.verts)
    best=set()
    while remaining:
        stack=[remaining.pop()]
        group=set(stack)
        while stack:
            v=stack.pop()
            for e in v.link_edges:
                n=e.other_vert(v)
                if n in remaining:
                    remaining.remove(n)
                    group.add(n)
                    stack.append(n)
        if len(group)>len(best):best=group
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if v not in best],context='VERTS')
if not bm.faces:raise ValueError('No surface')
repair=j.get('repair',{})
boundary=[e for e in bm.edges if e.is_boundary]
filled=0
if repair.get('holes') and boundary:
    filled=len(bmesh.ops.holes_fill(bm,edges=boundary,sides=repair['holes'])['faces'])
for _ in range(repair.get('smoothing',0)):
    bmesh.ops.smooth_vert(bm,verts=[v for v in bm.verts if not v.is_boundary],factor=.35,use_axis_x=True,use_axis_y=True,use_axis_z=True)
bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
if j['normalize']:
    lo=Vector(min(v.co[i] for v in bm.verts) for i in range(3))
    hi=Vector(max(v.co[i] for v in bm.verts) for i in range(3))
    center=(hi+lo)*.5
    center.z=lo.z
    size=max(hi-lo)
    for v in bm.verts:v.co=(v.co-center)/size
bm.to_mesh(obj.data)
bm.free()
if j['ratio']<1:
    mod=obj.modifiers.new('Reduce','DECIMATE')
    mod.ratio=j['ratio']
    bpy.ops.object.modifier_apply(modifier=mod.name)
if not obj.data.polygons:raise ValueError('No faces after reduction')
if repair.get('uv'):
    if len(obj.data.polygons)>200000:
        print('HUB_STAGE Reduce the mesh below 200,000 faces before unwrapping',flush=True)
        raise ValueError('Reduce the mesh before unwrapping')
    uv=obj.data.uv_layers.new(name='StudioUV')
    obj.data.uv_layers.active=uv
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(island_margin=.012)
    bpy.ops.object.mode_set(mode='OBJECT')
audit=bmesh.new()
audit.from_mesh(obj.data)
bad=sum(not e.is_manifold for e in audit.edges)
audit.free()
if j['material']!='preserve':
    mat=bpy.data.materials.new('Studio surface')
    mat.use_nodes=True
    tree=mat.node_tree
    shader=tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=j['roughness']
    shader.inputs['Metallic'].default_value=j['metalness']
    if j['material']=='vertex':
        if not obj.data.color_attributes:raise ValueError('Missing vertex colors')
        color=tree.nodes.new('ShaderNodeVertexColor')
        color.layer_name=obj.data.color_attributes[0].name
        tree.links.new(color.outputs['Color'],shader.inputs['Base Color'])
    else:
        shader.inputs['Base Color'].default_value=(*[(int(j['color'][i:i+2],16)/255)**2.2 for i in (1,3,5)],1)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
for face in obj.data.polygons:
    face.use_smooth=j['smooth']
    if j['material']!='preserve':face.material_index=0
obj.name='Studio prop'
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=j['output'],export_format='GLB',use_selection=True,export_animations=False,export_cameras=False,export_lights=False)
print('HUB_RESULT '+json.dumps(dict(before=before,faces=len(obj.data.polygons),vertices=len(obj.data.vertices),holesFilled=filled,nonManifold=bad,uvLayers=len(obj.data.uv_layers))),flush=True)
