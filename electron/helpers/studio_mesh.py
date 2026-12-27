"""Prepare static props in a disposable Blender session. Never write the source file."""
import bpy,bmesh,json,sys
from mathutils import Vector
j=json.load(open(sys.argv[-1],encoding='utf8'))
bpy.ops.wm.read_factory_settings(use_empty=True)
if j.get('geometryOnly'):
    # OpenMVS PLY uses the same axes as the geometry in its glTF export.
    bpy.ops.wm.ply_import(filepath=j['source'],merge_verts=False)
    for item in bpy.context.scene.objects:
        if item.type=='MESH':
            item.rotation_euler.x=1.5707963267948966
    bpy.context.view_layer.update()
else:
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
def join_exact_positions(source):
    points={}
    duplicates={}
    for vertex in source.verts:
        first=points.setdefault(tuple(vertex.co),vertex)
        if first!=vertex:
            duplicates[vertex]=first
    if duplicates:
        bmesh.ops.weld_verts(source,targetmap=duplicates)
    del points,duplicates

def inspect_source(mesh):
    import numpy as np
    source=bmesh.new()
    source.from_mesh(mesh)
    # glTF splits a point at UV/normal discontinuities. Count connectivity
    # on an inspection copy only, joining exact coordinates, never near points.
    split_boundary=sum(e.is_boundary for e in source.edges)
    if split_boundary:
        join_exact_positions(source)
    geometric_vertices=len(source.verts)
    parts=0
    for start in source.verts:
        if start.tag:continue
        parts+=1
        stack=[start]
        start.tag=True
        while stack:
            v=stack.pop()
            for edge in v.link_edges:
                other=edge.other_vert(v)
                if not other.tag:
                    other.tag=True
                    stack.append(other)
    bad=sum(not e.is_manifold for e in source.edges)
    boundary=sum(e.is_boundary for e in source.edges)
    flat=sum(f.calc_area()<=1e-12 for f in source.faces)
    source.free()
    info=dict(vertices=len(mesh.vertices),geometricVertices=geometric_vertices,encodedBoundary=split_boundary,faces=len(mesh.polygons),components=parts,
        nonManifold=bad,boundary=boundary,degenerate=flat,uvLayers=len(mesh.uv_layers),
        materials=len(mesh.materials),colors=len(mesh.color_attributes))
    if mesh.uv_layers.active:
        uv=np.empty(len(mesh.loops)*2,dtype=np.float32)
        mesh.uv_layers.active.data.foreach_get('uv',uv)
        uv=uv.reshape(-1,2)
        info['outsideUV']=int(np.count_nonzero(((uv<0)|(uv>1)).any(1)))
        info['invalidUV']=int(np.count_nonzero(~np.isfinite(uv)))
        mesh.calc_loop_triangles()
        indices=np.empty(len(mesh.loop_triangles)*3,dtype=np.int32)
        mesh.loop_triangles.foreach_get('loops',indices)
        tri=uv[indices.reshape(-1,3)]
        a=tri[:,1]-tri[:,0]
        b=tri[:,2]-tri[:,0]
        info['collapsedUV']=int(np.count_nonzero(abs(a[:,0]*b[:,1]-a[:,1]*b[:,0])<1e-14))
    return info

inspection=inspect_source(obj.data)
if j.get('geometryOnly'):
    if not before: raise ValueError('No triangles')
    bpy.ops.export_scene.gltf(filepath=j['output'],export_format='GLB',use_selection=True,export_animations=False)
if j.get('photoCheck'):
    import os
    sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
    from studio_texture_check import verify
    inspection['appearance']=verify(obj.data,j['photoCheck'])
if j.get('inspect'):
    print('HUB_RESULT '+json.dumps(inspection),flush=True)
    sys.exit(0)

def atlas_data(mesh):
    import numpy as np
    if len(mesh.polygons)>200000 or any(len(p.vertices)!=3 for p in mesh.polygons):
        raise ValueError('Use a smaller triangular mesh for the atlas')
    xyz=np.empty(len(mesh.vertices)*3,dtype=np.float32)
    mesh.vertices.foreach_get('co',xyz)
    indices=np.empty(len(mesh.loops),dtype=np.int32)
    mesh.loops.foreach_get('vertex_index',indices)
    return xyz.reshape(-1,3)[indices].reshape(-1,3,3)

if j.get('unwrap'):
    import numpy as np
    mesh=obj.data
    mesh.uv_layers.new(name='FieldUV')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=.82 if j.get('splitCharts') else 1.151917,island_margin=.006,margin_method='FRACTION')
    bpy.ops.object.mode_set(mode='OBJECT')
    coords=np.empty(len(mesh.loops)*2,dtype=np.float32)
    mesh.uv_layers.active.data.foreach_get('uv',coords)
    np.savez(j['unwrap'],xyz=atlas_data(mesh),uv=coords.reshape(-1,3,2))
    print('HUB_RESULT '+json.dumps(dict(faces=before)),flush=True)
    sys.exit(0)

def surface(obj,settings):
    import numpy as np
    data=obj.data
    with np.load(settings['atlas'],allow_pickle=False) as atlas:
        if not np.array_equal(atlas_data(data),atlas['xyz']):
            raise ValueError('Surface changed during baking')
        data.uv_layers.new(name='FieldUV').data.foreach_set('uv',atlas['uv'].ravel())
    for attr in list(data.color_attributes):
        data.color_attributes.remove(attr)
    mat=bpy.data.materials.new('Neural color')
    mat.use_nodes=True
    tree=mat.node_tree
    shader=tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=settings['roughness']
    shader.inputs['Metallic'].default_value=settings['metalness']
    tex=tree.nodes.new('ShaderNodeTexImage')
    tex.image=bpy.data.images.load(settings['texture'])
    tex.image.colorspace_settings.name='sRGB'
    tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
    data.materials.clear()
    data.materials.append(mat)
    for poly in data.polygons:
        poly.material_index=0
        poly.use_smooth=True
    bpy.ops.export_scene.gltf(filepath=settings['textured'],export_format='GLB',use_selection=True,export_animations=False)

if j.get('texture'):
    surface(obj,j)
    j['material']='preserve'

def source_mesh():
    mesh=bmesh.new()
    mesh.from_mesh(obj.data)
    return mesh

def closed(mesh):
    return bool(mesh.faces) and all(e.is_manifold for e in mesh.edges)

def weld_mesh(mesh,distance):
    bmesh.ops.remove_doubles(mesh,verts=list(mesh.verts),dist=distance)
    bmesh.ops.dissolve_degenerate(mesh,edges=list(mesh.edges),dist=0.000001)
    bmesh.ops.delete(mesh,geom=[v for v in mesh.verts if not v.link_faces],context='VERTS')

# A valid closed surface can have nearby vertices on opposite sides of a thin
# feature. Avoid tearing it during cleanup. Open input still gets seam welding.
bm=source_mesh()
# An atlas can split a closed surface into thousands of apparent boundaries.
# Use the same exact-position test as the inspector for the weld guard.
was_closed=closed(bm) or inspection['nonManifold']==0
warnings=[]
weld_mesh(bm,j['weld'])
if was_closed and not closed(bm):
    bm.free()
    bm=source_mesh()
    if inspection['encodedBoundary']:
        join_exact_positions(bm)
    elif j['weld']>0:
        weld_mesh(bm,0)
    if not closed(bm):
        bm.free()
        bm=source_mesh()
    warnings.append('Skipped unsafe vertex merging to keep the surface closed.')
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
center=Vector((0,0,0))
size=1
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
if repair.get('uv') and not j.get('texture'):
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
print('HUB_RESULT '+json.dumps(dict(inspection=inspection,center=list(center),divisor=size,before=before,faces=len(obj.data.polygons),vertices=len(obj.data.vertices),holesFilled=filled,nonManifold=bad,warnings=warnings,uvLayers=len(obj.data.uv_layers))),flush=True)
