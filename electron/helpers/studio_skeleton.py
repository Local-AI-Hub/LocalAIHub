"""Bind a normalized joint tree, then measure the reloaded GLB under deformation."""
import json, sys, bpy, numpy as np
from mathutils import Vector
job=json.load(open(sys.argv[-1],encoding='utf8'))
spec=job['spec']
bones=spec['bones']
def stage(text):
    print('HUB_STAGE '+text,flush=True)

def require(ok,text):
    if not ok:
        print('HUB_ERROR '+text,flush=True)
        raise ValueError(text)

stage('Preparing the static mesh for binding')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=job['source'])
objs=[o for o in bpy.context.scene.objects if o.type=='MESH']
require(objs and sum(len(o.data.vertices) for o in objs)<=200000 and not any(o.data.shape_keys for o in objs),'Use a static mesh under 200,000 vertices without shape keys')
bpy.ops.object.select_all(action='DESELECT')
for obj in objs:
    m=obj.matrix_world.copy()
    obj.data=obj.data.copy()
    obj.parent=None
    obj.matrix_world=m
    obj.select_set(True)
obj=objs[0]
bpy.context.view_layer.objects.active=obj
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
if len(objs)>1:bpy.ops.object.join()
obj.vertex_groups.clear()
points=np.array([v.co[:] for v in obj.data.vertices])
lo=points.min(axis=0)
span=np.ptp(points,axis=0)
size=span.max()
require(size>1e-6,'Choose a mesh with measurable dimensions')
normalized=(points-lo)/np.maximum(span,1e-8)
stage('Fitting bones and calculating normalized weights')
bpy.ops.object.armature_add(enter_editmode=True)
rig=bpy.context.object
tree=rig.data.edit_bones
tree.remove(tree[0])
scores=np.empty((len(points),len(bones)),dtype=np.float32)
names=[b['name'] for b in bones]
for i,b in enumerate(bones):
    a=lo+span*b['head']
    c=lo+span*b['tail']
    d=c-a
    require(d@d>1e-12,'A joint collapses along a flat mesh dimension. Adjust its endpoints')
    joint=tree.new(b['name'])
    joint.head,joint.tail=Vector(a),Vector(c)
    if b['parent']:joint.parent=tree[b['parent']]
    rel=points-a
    delta=rel-np.clip(np.sum(rel*d,axis=1)/(d@d),0,1)[:,None]*d
    scores[:,i]=1/(np.sum(delta*delta,axis=1)/size**2+.0003)**2
scores/=scores.sum(axis=1,keepdims=True)
for patch in spec['weights']:
    alpha=patch['strength']*np.clip(1-np.linalg.norm(normalized-patch['center'],axis=1)/patch['radius'],0,1)
    scores*=1-alpha[:,None]
    scores[:,names.index(patch['bone'])]+=alpha
bpy.ops.object.mode_set(mode='OBJECT')
groups=[obj.vertex_groups.new(name=n) for n in names]
count=1 if spec['rigid'] else min(4,len(names))
# Mechanical parts keep a single rigid owner across every connected island.
if spec['type']=='mechanical' and spec['rigid']:
    parent=list(range(len(points)))
    coincident={}
    for i,co in enumerate(points):
        key=tuple(np.round(co/size,6))
        parent[i]=coincident.setdefault(key,i)
    def find(v):
        while v!=parent[v]:
            parent[v]=parent[parent[v]]
            v=parent[v]
        return v
    for edge in obj.data.edges:
        a,b=edge.vertices
        parent[find(a)]=find(b)
    parts={}
    for i in range(len(points)):parts.setdefault(find(i),[]).append(i)
    for part in parts.values():scores[part]=scores[part].mean(axis=0)
indices=np.argpartition(-scores,count-1,axis=1)[:,:count]
values=np.take_along_axis(scores,indices,axis=1)
values/=values.sum(axis=1,keepdims=True)
for index,row in enumerate(indices):
    for j,v in zip(row,values[index]):
        if v>0:groups[j].add([index],float(v),'REPLACE')
obj.parent=rig
obj.modifiers.new('Skin','ARMATURE').object=rig
obj.select_set(True)
rig.select_set(True)
bpy.ops.export_scene.gltf(filepath=job['output'],export_format='GLB',use_selection=True,export_animations=False)
stage('Reopening the skin and measuring deformation')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=job['output'])
mesh=next(o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature())
rig=mesh.find_armature()
def positions():
    bpy.context.view_layer.update()
    ev=mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    coords=np.empty(len(ev.data.vertices)*3,dtype=np.float32)
    ev.data.vertices.foreach_get('co',coords)
    return coords.reshape(-1,3)
rest=positions()
edges=np.array([e.vertices[:] for e in mesh.data.edges])
def lengths(coords):
    return np.linalg.norm(coords[edges[:,0]]-coords[edges[:,1]],axis=1)
base=lengths(rest)
valid=base>size*1e-5
totals=[sum(g.weight for g in v.groups) for v in mesh.data.vertices]
missing=sum(abs(t-1)>.005 for t in totals)
warnings=[]
if missing:warnings.append('Some vertices have missing or unnormalized weights.')
tests={}
for name in names:
    bone=rig.pose.bones[name]
    bone.rotation_mode='XYZ'
    bone.rotation_euler.x=.52
    moved=positions()
    require(np.isfinite(moved).all(),'Non-finite vertex positions under deformation')
    peak=float(np.max(np.linalg.norm(moved-rest,axis=1)))
    stretch=float(np.max(lengths(moved)[valid]/base[valid])) if valid.any() else 0
    tests[name]=dict(displacement=round(peak,6),stretch=round(stretch,3))
    if peak<size*.0001:warnings.append(name+' has negligible influence.')
    if stretch>3:warnings.append(name+' stretches edges over 3 times their original length.')
    bone.rotation_euler.x=0
print('HUB_RESULT '+json.dumps(dict(passed=not warnings,warnings=warnings,joints=len(names),unweighted=missing,deformations=tests,tree=bones,dimensions=span.tolist(),samples=normalized[::max(1,len(normalized)//600)].round(4).tolist(),rigid=spec['rigid'],corrections=len(spec['weights']))),flush=True)
