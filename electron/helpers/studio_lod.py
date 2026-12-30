"""Feature-weighted static LOD and optional CPU high-to-low transfer."""
import bpy, bmesh, sys, json, os
import numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parent))
from studio_raster import raster

cfg=json.loads(Path(sys.argv[-1]).read_text(encoding='utf8'))
stats=dict(warnings=[])
ops=bpy.ops


def check(ok,msg):
    if not ok:
        print('HUB_ERROR '+msg,flush=True)
        raise ValueError(msg)


def activate(obj):
    ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj


def topology(bm):
    # Compare connected parts and boundary loops rather than encoded seam counts.
    def groups(edges):
        graph={}
        for e in edges:
            a,b=e.verts
            graph.setdefault(a,[]).append(b)
            graph.setdefault(b,[]).append(a)
        count=0
        while graph:
            stack=[next(iter(graph))]
            count+=1
            while stack:
                stack.extend(graph.pop(stack.pop(),[]))
        return count
    return (groups(bm.edges),groups(e for e in bm.edges if e.is_boundary),
            sum(not e.is_manifold and not e.is_boundary for e in bm.edges),
            len(bm.verts)-len(bm.edges)+len(bm.faces))


def features(bm):
    return {v.index for e in bm.edges if not e.is_manifold or not e.smooth or
            e.calc_face_angle(0)>.65 or e.link_faces[0].material_index!=e.link_faces[1].material_index
            for v in e.verts}


def triangles(mesh):
    mesh.calc_loop_triangles()
    loops=np.array([t.loops[:] for t in mesh.loop_triangles])
    uv=np.empty(len(mesh.loops)*2,'f')
    mesh.uv_layers.active.data.foreach_get('uv',uv)
    return uv.reshape(-1,2)[loops]


def pad_source(obj):
    # Very small islands can have no pixel centers at all. Extend the surface
    # in 3D there, without classifying any color (including black) as missing.
    from mathutils.kdtree import KDTree
    mesh=obj.data
    if len(mesh.materials)!=1 or len(mesh.uv_layers)!=1:
        return
    mat=mesh.materials[0]
    if not mat or not mat.use_nodes:
        return
    bs=next((x for x in mat.node_tree.nodes if x.type=='BSDF_PRINCIPLED'),None)
    if not bs or not bs.inputs['Base Color'].is_linked:
        return
    node=bs.inputs['Base Color'].links[0].from_node
    if node.type!='TEX_IMAGE' or not node.image or node.inputs['Vector'].is_linked:
        return
    image=node.image
    n,height=image.size
    if n!=height or n>2048 or n<128:
        return
    uv=triangles(mesh)
    if uv.min()<0 or uv.max()>1:
        return
    xyz=np.array([[mesh.vertices[j].co[:] for j in t.vertices] for t in mesh.loop_triangles],'f')
    owner=np.full(n*n,-1,np.int32)
    points=np.empty((n*n,3),'f')
    for i,f,w in raster(uv,n):
        owner[i]=f
        points[i]=np.einsum('ij,ijk->ik',w,xyz[f])
    valid=np.flatnonzero(owner>=0)
    if not len(valid):
        return
    # Trace chart edges at half-texel intervals including long slivers.
    # Every interior pixel center is protected, even on a black marking.
    edges=np.stack([uv,np.roll(uv,-1,axis=1)],axis=2).reshape(-1,2,2)
    ends=np.cumsum(np.ceil(abs(edges[:,1]-edges[:,0]).max(1)*n*2).astype(int)+1)
    check(ends[-1]<=12000000,'Reduce UV complexity before transferring this atlas.')
    coords=np.stack([xyz,np.roll(xyz,-1,axis=1)],axis=2).reshape(-1,2,3)
    tree=KDTree(len(valid))
    for i in valid:
        tree.insert(points[i],int(i))
    tree.balance()
    data=np.empty(n*n*4,'f')
    image.pixels.foreach_get(data)
    rgba=data.reshape(-1,4)
    count=0
    for start in range(0,ends[-1],131072):
        ids=np.arange(start,min(start+131072,ends[-1]))
        j=ends.searchsorted(ids,side='right')
        t=((ends[j]-1-ids)/(ends[j]-np.where(j==0,0,ends[j-1])))[:,None]
        pixels=np.floor((edges[j,0]*t+edges[j,1]*(1-t))*n-.5).astype(int)
        positions=coords[j,0]*t+coords[j,1]*(1-t)
        for step in [(0,0),(0,1),(1,0),(1,1)]:
            x,y=np.clip(pixels+step,0,n-1).T
            dest=y*n+x
            missing=np.flatnonzero(owner[dest]==-1)
            todo,first=np.unique(dest[missing],return_index=True)
            for i,pos in zip(todo,positions[missing[first]]):
                _,k,_=tree.find(pos)
                rgba[i]=rgba[k]
                owner[i]=-2
                count+=1
    image.pixels.foreach_set(data)
    image.update()
    stats.update(paddedSourcePixels=count)


def transfer(high,low,span):
    check(len(low.data.polygons)<=100000,'Reduce the LOD to 100,000 faces before transferring maps.')
    while low.data.uv_layers:
        low.data.uv_layers.remove(low.data.uv_layers[0])
    for attr in list(low.data.color_attributes):
        low.data.color_attributes.remove(attr)
    low.data.uv_layers.new(name='DetailUV')
    for angle in (.94,.72,.48):
        ops.object.mode_set(mode='EDIT')
        ops.mesh.select_all(action='SELECT')
        ops.uv.smart_project(angle_limit=angle,island_margin=.006,margin_method='FRACTION')
        ops.object.mode_set(mode='OBJECT')
        # Check in exported glTF orientation, before spending time on bakes.
        uv=triangles(low.data)
        uv[:,:,1]=1-uv[:,:,1]
        interior=np.zeros(1024**2,bool)
        for ids,_,w in raster(uv,1024):
            hit=ids[w.min(1)>1e-5]
            if interior[hit].any() or len(np.unique(hit))!=len(hit):
                break
            interior[hit]=True
        else:
            stats['unwrapAngle']=angle
            break
    else:
        check(False,'Detail UVs overlap. Try another triangle target.')
    mat=bpy.data.materials.new('Transferred detail')
    mat.use_nodes=True
    low.data.materials.clear()
    low.data.materials.append(mat)
    for face in low.data.polygons:
        face.material_index=0
    scene=bpy.context.scene
    scene.render.engine='CYCLES'
    scene.cycles.device='CPU'
    scene.cycles.samples=1
    scene.render.threads_mode='FIXED'
    scene.render.threads=int(os.environ.get('HUB_WORKER_THREADS','1'))
    graph=mat.node_tree
    shader=graph.nodes.get('Principled BSDF')
    # Bake albedo through emission, independent of lights, metallic response and world.
    if not high.data.materials:
        high.data.materials.append(bpy.data.materials.new('Source'))
    for src in set(high.data.materials):
        check(src is not None,'Assign a material before transfer.')
        src.use_nodes=True
        tree=src.node_tree
        bs=next((node for node in tree.nodes if node.type=='BSDF_PRINCIPLED'),None)
        check(bs and bs.inputs['Alpha'].default_value==1 and not bs.inputs['Alpha'].is_linked,
              'Use opaque Principled materials for detail transfer.')
        out=next(node for node in tree.nodes if node.type=='OUTPUT_MATERIAL')
        emission=tree.nodes.new('ShaderNodeEmission')
        color=bs.inputs['Base Color']
        if color.is_linked:
            tree.links.new(color.links[0].from_socket,emission.inputs[0])
        elif high.data.color_attributes:
            attr=tree.nodes.new('ShaderNodeVertexColor')
            attr.layer_name=high.data.color_attributes[0].name
            tree.links.new(attr.outputs[0],emission.inputs[0])
        else:
            emission.inputs[0].default_value=color.default_value
        tree.links.new(emission.outputs[0],out.inputs['Surface'])
        for key in ['Roughness','Metallic']:
            shader.inputs[key].default_value=bs.inputs[key].default_value
    pad_source(high)
    high.select_set(True)
    occupied=np.zeros(1024**2,bool)
    for i,_,_ in raster(triangles(low.data),1024):
        occupied[i]=True
    check(occupied.any(),'No usable detail UVs. Try a higher triangle target.')
    # Probe hit coverage independently of albedo, starting with the tightest
    # practical cage. Avoid crossing a neighbouring wall on thin parts.
    probe=graph.nodes.new('ShaderNodeTexImage')
    probe.image=bpy.data.images.new('Ray hits',width=1024,height=1024,alpha=False)
    graph.nodes.active=probe
    links=[]
    for src in set(high.data.materials):
        tree=src.node_tree
        out=next(node for node in tree.nodes if node.type=='OUTPUT_MATERIAL')
        links.append((tree,out.inputs['Surface'],out.inputs['Surface'].links[0].from_socket))
        tree.links.new(tree.nodes.new('ShaderNodeEmission').outputs[0],out.inputs['Surface'])
    def bake(kind,extrusion,margin=5):
        result=ops.object.bake(type=kind,use_selected_to_active=True,cage_extrusion=extrusion,
             max_ray_distance=2.4*extrusion,margin=margin,margin_type='EXTEND',normal_space='TANGENT')
        check('FINISHED' in result,'Blender could not bake this LOD.')
    pixels=np.empty(1024*1024*4,'f')
    def values(img):
        img.pixels.foreach_get(pixels)
        return pixels.reshape(-1,4)[occupied]
    initial=min(.025,max(.0002,stats['maxDeviation']*1.32))
    count=int(occupied.sum())
    for cage in sorted({initial,min(initial*3,.025),.025}):
        bake('EMIT',span*cage,0)
        raw=int((values(probe.image)[:,0]<.5).sum())
        if raw>count*.01:
            continue
        bake('EMIT',span*cage)
        remaining=int((values(probe.image)[:,0]<.5).sum())
        if not remaining:
            break
    else:
        check(False,'Too many uncovered detail samples. Raise the triangle target or disable transfer.')
    stats.update(occupiedTexels=count,uncoveredBeforePadding=raw,uncoveredAfterPadding=remaining,
                 rawCoverage=round(1-raw/count,6),cageFraction=round(cage,6))
    for tree,socket,link in links:
        tree.links.new(link,socket)
    graph.nodes.remove(probe)
    for kind,name in [('EMIT','TransferColor'),('NORMAL','TransferNormal')]:
        print('HUB_STAGE Baking '+name,flush=True)
        node=graph.nodes.new('ShaderNodeTexImage')
        img=bpy.data.images.new(name,width=1024,height=1024,alpha=False)
        img.colorspace_settings.name='sRGB' if kind=='EMIT' else 'Non-Color'
        node.image=img
        graph.nodes.active=node
        bake(kind,span*cage)
        if kind=='NORMAL':
            stats['negativeTangentZ']=int((values(img)[:,2]<.5).sum())
        img.filepath_raw=str(Path(cfg['output']).with_name(name+'.png'))
        img.file_format='PNG'
        img.save()
        img.pack()
        if kind=='EMIT':
            graph.links.new(node.outputs[0],shader.inputs['Base Color'])
        else:
            tangent=graph.nodes.new('ShaderNodeNormalMap')
            graph.links.new(node.outputs[0],tangent.inputs['Color'])
            graph.links.new(tangent.outputs[0],shader.inputs['Normal'])
    stats['warnings'].append('Check ray transfer at thin gaps and deep recesses. Only color and tangent detail transfer to the new atlas.')


ops.wm.read_factory_settings(use_empty=True)
ops.import_scene.gltf(filepath=cfg['source'],merge_vertices=True)
objects=[o for o in bpy.context.scene.objects if o.type=='MESH']
check(len(objects)==1 and not bpy.data.actions and not objects[0].data.shape_keys and not any(o.type=='ARMATURE' for o in bpy.context.scene.objects),
      'Use a single static prop for detail transfer.')
high=objects[0]
activate(high)
span=max(high.dimensions)
check(span>0 and len(high.data.polygons)<=300000,'Use a static mesh with up to 300,000 triangles.')
low=high.copy()
low.data=high.data.copy()
bpy.context.collection.objects.link(low)
activate(low)
bm=bmesh.new()
bm.from_mesh(low.data)
before=topology(bm)
sharp=features(bm)
stats.update(sourceTriangles=len(bm.faces),protectedVertices=len(sharp))
bm.free()
target=cfg['target']
if target and target<len(low.data.polygons):
    mod=low.modifiers.new('Feature reduction','DECIMATE')
    mod.ratio=target/len(low.data.polygons)
    mod.use_collapse_triangulate=True
    if sharp:
        group=low.vertex_groups.new(name='Preserve edges')
        group.add(list(sharp),1,'REPLACE')
        mod.vertex_group=group.name
        mod.invert_vertex_group=True
        mod.vertex_group_factor=35
    ops.object.modifier_apply(modifier=mod.name)
bm=bmesh.new()
bm.from_mesh(low.data)
after=topology(bm)
check(before==after,'Reduction changed openings or connectivity. Raise the triangle target.')
tree=BVHTree.FromBMesh(bm)
dist=max(tree.find_nearest(v.co)[3] for v in high.data.vertices)
stats.update(maxDeviation=round(dist/span,6),boundaryLoops=after[1],components=after[0])
check(dist<span*.025,'Reduction moved the surface too far. Raise the triangle target.')
stats['triangles']=len(bm.faces)
if target and len(bm.faces)>target*1.1:
    stats['warnings'].append('Kept extra triangles to protect features.')
if cfg['quads']:
    bmesh.ops.join_triangles(bm,faces=list(bm.faces),angle_face_threshold=.36,angle_shape_threshold=.6,
                             cmp_uvs=True,cmp_seam=True,cmp_sharp=True,cmp_materials=True)
    stats['quads']=sum(len(f.verts)==4 for f in bm.faces)
    bm.to_mesh(low.data)
    ops.wm.obj_export(filepath=str(Path(cfg['output']).with_name('Quad.obj')),export_selected_objects=True,
                      export_materials=False,export_triangulated_mesh=False)
    stats['warnings'].append('OBJ has compatible triangles paired into quads. GLB triangulates. This is not animation topology.')
bm.free()
if cfg['transfer']:
    transfer(high,low,span)
activate(low)
ops.export_scene.gltf(filepath=cfg['output'],export_format='GLB',use_selection=True,export_animations=False,
                     export_cameras=False,export_lights=False,export_tangents=cfg['transfer'])
if os.name=='nt':
    import ctypes as c
    counters=(c.c_size_t*12)()
    if c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1),c.byref(counters),c.sizeof(counters)):
        stats['peakWorkingSetMB']=round(counters[1]/1048576)
print('HUB_RESULT '+json.dumps(stats),flush=True)
