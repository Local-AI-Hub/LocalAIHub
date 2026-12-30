# SPDX-License-Identifier: GPL-3.0-or-later
"""Background Blender helper. Positions and solver distances use world meters."""
import bpy, numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
import hashlib, json, os, struct, time, shutil, uuid
from pathlib import Path

spec=request['spec']
b=spec['bake']
scene=bpy.data.scenes[spec['scene']]
bpy.context.window.scene=scene
obj=scene.objects[b['target']]
hair=spec['engine']=='hair'
n=spec['points']
start,end=spec['start'],spec['end']
scale=scene.unit_settings.scale_length
state=Path(request['state'])
out=directory/'result'
identity=request['identity']
steps=b.get('steps',4)
dt=1/(steps*spec['fps'])
gap=b.get('clearance',.005)
rig=scene.objects.get(b.get('rig',''))
colliders=[scene.objects[k] for k in b.get('colliders',[])]
original_frame=scene.frame_current
def require(ok,message):
    if not ok:
        print('HUB_SOFT_ERROR '+message,flush=True)
        raise ValueError(message)

def sha(file):
    h=hashlib.sha256()
    with open(file,'rb') as f:
        for block in iter(lambda:f.read(1048576),b''): h.update(block)
    return h.hexdigest()

def transform(p,m):
    return p@m[:3,:3].T+m[:3,3]

def matrix(m):
    a=np.array(m)
    a[:3]*=scale
    require(abs(np.linalg.det(a[:3,:3]))>1e-16,'Use a nonzero object scale.')
    return a

def coords(mesh):
    v=np.empty(len(mesh.vertices)*3,dtype=np.float32)
    mesh.vertices.foreach_get('co',v)
    return v.reshape(-1,3).astype(float)

def group(name):
    index=obj.vertex_groups[name].index
    weights=np.array([max([g.weight for g in v.groups if g.group==index],default=0.) for v in obj.data.vertices])
    require(weights.any(),'A selected group is empty.')
    return weights

def length(v):
    return np.linalg.norm(v,axis=1)

# Freeze external content for the chain. Reject dependencies Blender cannot pack.
require(not bpy.data.libraries and not bpy.data.cache_files,'Make linked assets local and pack the scene before baking.')
layers=[]
for o in bpy.data.objects:
    for mod in o.modifiers:
        if mod.type=='MESH_CACHE':
            require(mod.cache_format=='PC2','Use PC2 layers only.')
            src=Path(bpy.path.abspath(mod.filepath))
            dest=out/('layer%d.pc2'%len(layers))
            shutil.copyfile(src,dest)
            layers.append((mod,src,dest,sha(dest)))
external=[Path(x) for x in bpy.utils.blend_paths(absolute=True,packed=False) if x]
require(all(x.is_file() for x in external),'Pack or relink external assets before baking.')
dependencies={str(x):sha(x) for x in set(external)}
chain=hashlib.sha256(json.dumps([identity,dependencies,[l[3] for l in layers]],sort_keys=True).encode()).hexdigest()
require(shutil.disk_usage(directory).free>spec['diskBytes']+sum(p.stat().st_size for p in set(external)),
        'Free disk space for simulation layers and packed assets.')
scene.frame_set(start)
disabled=[]
for m in obj.modifiers:
    if not hair and m.type=='ARMATURE' and not disabled: continue
    disabled.append((m,m.show_viewport))
    m.show_viewport=False
bpy.context.view_layer.update()
if hair:
    offsets=np.array([x.value for x in obj.data.curve_offset_data],int)
    require(len(offsets)>1 and offsets[-1]==n and np.min(np.diff(offsets))>=2,'Use hair curves with at least two points per strand.')
    rest=np.array([p.position[:] for p in obj.data.points],float)
    roots=offsets[:-1]
    first=np.repeat(roots,np.diff(offsets))
    ids=np.flatnonzero(np.arange(n)!=first)
    edges=np.stack([ids-1,ids],axis=1)
    bends=np.stack([ids[ids-first[ids]>=2]-2,ids[ids-first[ids]>=2]],axis=1)
    pins=np.zeros(n)
    pins[roots]=1
    zones=np.zeros(len(roots),int)
    for z in b.get('zones',[]):
        zones[z['first']:z['last']+1]={'hold':1,'free':0,'tuck':2}[z['mode']]
    zone=np.repeat(zones,np.diff(offsets))
    pins[zone==1]=1
    # Followers sample the closest guide at corresponding normalized strand length.
    stride=b.get('guideStride',1)
    guides=np.arange(0,len(roots),stride)
    tree=KDTree(len(guides))
    for k in guides: tree.insert(rest[roots[k]],int(k))
    tree.balance()
    match=np.array([tree.find(rest[r])[1] for r in roots])
    t=(np.arange(n)-first)/np.repeat(np.diff(offsets)-1,np.diff(offsets))
    mapped=np.repeat(match,np.diff(offsets))
    follow=offsets[mapped]+np.rint(t*(np.diff(offsets)[mapped]-1)).astype(int)
    followers=np.repeat(match!=np.arange(len(roots)),np.diff(offsets))
else:
    mesh=obj.data
    mesh.calc_loop_triangles()
    links={}
    bends=[]
    for tri in mesh.loop_triangles:
        for i,j,k in [(0,1,2),(1,2,0),(2,0,1)]:
            a,c,d=[tri.vertices[q] for q in (i,j,k)]
            key=tuple(sorted((a,c)))
            if key in links: bends.append((links[key],d))
            links[key]=d
    require(links and len(set(v for e in links for v in e))==n,'Use a connected triangulatable surface without loose vertices.')
    edges=np.array(list(links))
    bends=np.array(bends,dtype=int).reshape(-1,2)
    pins=np.maximum.reduce([np.zeros(n)]+[group(name) for name in b.get('pins',[])])
grabs=b.get('grabs',[])
grabIds=[np.flatnonzero(group(g['group'])>.001) for g in grabs]
if grabIds:
    patches=np.concatenate(grabIds)
    require(len(np.unique(patches))==len(patches),'Use separate grab patches.')
topology=hashlib.sha256(edges.tobytes()+bends.tobytes()+pins.tobytes()).hexdigest()
chain=hashlib.sha256((chain+topology).encode()).hexdigest()

def bone(name,graph):
    actor=rig.evaluated_get(graph)
    return matrix(actor.matrix_world@actor.pose.bones[name].matrix)

def targets(frame):
    scene.frame_set(frame)
    graph=bpy.context.evaluated_depsgraph_get()
    evaluated=obj.evaluated_get(graph)
    world=matrix(evaluated.matrix_world)
    if hair:
        head=bone(b['head'],graph) if b.get('head') else world
        goal=transform(rest,head@binding) if binding is not None else transform(rest,world)
    else:
        require(len(evaluated.data.vertices)==n,'The garment cage topology changed.')
        goal=transform(coords(evaluated.data),world)
    return goal,world,graph

binding=None
base,world,graph=targets(start)
if hair and b.get('head'): binding=np.linalg.inv(bone(b['head'],graph))@world
def constraints(pairs):
    a,c=pairs.T
    dist=length(base[a]-base[c])
    require(np.all(dist>1e-9),'Remove zero-length or duplicate edges.')
    degree=np.maximum(1,np.bincount(pairs.ravel(),minlength=n))
    return a,c,dist,degree[:,None]
stretch=constraints(edges)
flex=constraints(bends)
def relax(x,con,amount):
    a,c,dist,degree=con
    diff=x[c]-x[a]
    delta=diff*(1-dist/np.maximum(length(diff),1e-10))[:,None]
    correction=np.zeros_like(x)
    np.add.at(correction,a,delta)
    np.add.at(correction,c,-delta)
    x+=correction*(amount/degree)

def surfaces(graph):
    result=[]
    for item in colliders:
        ev=item.evaluated_get(graph)
        m=matrix(ev.matrix_world)
        points=transform(coords(ev.data),m)
        ev.data.calc_loop_triangles()
        faces=[t.vertices[:] for t in ev.data.loop_triangles]
        require(faces,'A collider has no triangles.')
        if np.linalg.det(m[:3,:3])<0: faces=[f[::-1] for f in faces]
        result.append((BVHTree.FromPolygons(points.tolist(),faces,all_triangles=True),
                       item.name in b.get('twoSided',[]),points.min(0)-gap,points.max(0)+gap))
    return result
def contact(x,prev,trees,fixed,apply):
    # Closed meshes use winding. Thin cloth layers use the side approached
    # from the previous substep, with explicit tucked strands on the back.
    peak=count=0
    for tree,double,lo,hi in trees:
        candidates=(np.maximum(prev,x)>=lo)&(np.minimum(prev,x)<=hi)
        for k in np.flatnonzero(candidates.all(axis=1)):
            p,normal,_,distance=tree.find_nearest(x[k])
            if p is None: continue
            normal=np.array(normal)
            if double:
                if distance>gap and np.dot(prev[k]-p,normal)*np.dot(x[k]-p,normal)>=0: continue
                if (hair and zone[k]==2) or np.dot(prev[k]-p,normal)<0: normal=-normal
            depth=gap-np.dot(x[k]-p,normal)
            if depth<=1e-6: continue
            count+=1
            peak=max(peak,float(depth))
            if apply and not fixed[k]:
                motion=x[k]-prev[k]
                x[k]+=normal*depth-b.get('friction',.15)*(motion-normal*np.dot(motion,normal))
    return count,peak

def separate(x,r):
    if not r:return 0
    tree=KDTree(n)
    for k,v in enumerate(x):tree.insert(v,k)
    tree.balance()
    hits=0
    for k,v in enumerate(x):
        for _,j,d in tree.find_range(v,r):
            if j<=k or (k,j) in links:continue
            diff=v-x[j]
            shift=(diff/max(d,1e-10) if d else np.array([0.,0.,1.]))*(r-d)*.5
            x[k]+=shift
            x[j]-=shift
            hits+=1
    return hits

def advance(frame,goal,graph,reset):
    global x,v,offset,oldGoal
    if reset:
        x=goal.copy()
        v=np.zeros_like(x)
        offset=np.zeros_like(x)
        oldGoal=goal.copy()
    fixed=pins==1
    anchors=goal.copy()
    for g,ids in zip(grabs,grabIds):
        if g['start']<=frame<=g['end']:
            hand=bone(g['bone'],graph)
            if reset or frame==g['start']:offset[ids]=transform(x[ids],np.linalg.inv(hand))
            anchors[ids]=transform(offset[ids],hand)
            fixed[ids]=True
    trees=surfaces(graph)
    oldV=v.copy()
    oldX=x.copy()
    hits=selfHits=0
    restPull=b.get('memory',.025 if hair else 0)
    sub=steps+(b.get('settle',0) if reset else 0)
    for step in range(sub):
        prev=x.copy()
        target=oldGoal+(goal-oldGoal)*((step+1)/sub)
        v[:,2]-=dt*b.get('gravity',9.81)
        x+=dt*v
        x+=(target-x)*restPull
        if hair:
            x[zone==2]+=(target[zone==2]-x[zone==2])*.35
            f=followers
            x[f]+=(target[f]+x[follow[f]]-target[follow[f]]-x[f])*b.get('cohesion',.65)
        for _ in range(b.get('iterations',5)):
            if len(bends):relax(x,flex,b.get('bend',.2))
            relax(x,stretch,.85)
            x+=(target-x)*pins[:,None]
            x[fixed]=anchors[fixed]
        if not hair:selfHits+=separate(x,b.get('selfDistance',0))
        hits+=contact(x,prev,trees,fixed,True)[0]
        x[fixed]=anchors[fixed]
        v=(x-prev)*((1-b.get('damping',.05))/dt)
    oldGoal=goal
    require(np.isfinite(x).all() and abs(x).max()<1e6,'Simulation diverged. Increase steps or reduce forces.')
    residual,depth=contact(x,x,trees,fixed,False)
    a,c,dist,_=stretch
    ratio=length(x[a]-x[c])/dist
    return dict(frame=frame,contacts=hits,selfCorrections=selfHits,clearanceFailures=residual,
        maxClearanceErrorM=depth,maxStretch=float(ratio.max()),lengthError=float(abs(ratio-1).max()),
        maxMotionM=float(length(x-goal).max()),maxVelocityChange=float(length(v-oldV).max()),
        peakFrameStepM=float(length(x-oldX).max()),shapeRmsM=float(np.sqrt(np.mean(length(x-goal)**2))),
        anchorErrorM=float(length(x[fixed]-anchors[fixed]).max()) if fixed.any() else None)

def atomic(file,write):
    temp=state/(uuid.uuid4().hex+'.part')
    with open(temp,'xb') as stream:
        write(stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp,file)

def restore(file,stamp,frame):
    if not stamp.exists() or not file.is_file():return None
    if stamp.read_text()!=sha(file):return None
    with np.load(file,allow_pickle=False) as z:
        if str(z['chain'])!=chain or int(z['frame'])!=frame:return None
        items=[z[k] for k in ('x','v','offset','oldGoal','local')]
        if any(v.shape!=(n,3) or not np.isfinite(v).all() for v in items):return None
        return (*items,json.loads(str(z['metrics'])))

cache=out/'motion.pc2'
metrics=[]
reused=0
recover=True
with open(cache,'wb') as pc:
    pc.write(struct.pack('<12siiffi',b'POINTCACHE2',1,n,float(start),1.,end-start+1))
    for frame in range(start,end+1):
        file=state/('%06d.npz'%frame)
        stamp=file.with_suffix('.sha256')
        saved=None
        if recover:
            try:saved=restore(file,stamp,frame)
            except (ValueError,OSError,KeyError,EOFError):pass
        if saved:
            x,v,offset,oldGoal,local,m=saved
            reused+=1
        else:
            recover=False
            goal,world,graph=targets(frame)
            m=advance(frame,goal,graph,frame==start or frame in b.get('cuts',[]))
            local=transform(x,np.linalg.inv(world)).astype('<f4')
            atomic(file,lambda stream:np.savez(stream,chain=chain,frame=frame,x=x,v=v,offset=offset,
                oldGoal=oldGoal,local=local,metrics=json.dumps(m,allow_nan=False)))
            atomic(stamp,lambda stream:stream.write(sha(file).encode()))
        chain=stamp.read_text()
        metrics.append(m)
        pc.write(local.tobytes())
        print('HUB_SOFT',len(metrics),reused,flush=True)
        if not saved and len(metrics)%16==0 and frame<end:time.sleep(request['cooldown'])

# Feed a hidden PC2 point mesh to Set Position. Keep the original geometry,
# attributes and modifier stack, switching back outside the requested interval.
for mod,enabled in disabled:mod.show_viewport=enabled
scene.frame_set(start)
source=bpy.data.meshes.new('Baked points')
source.from_pydata(local.tolist(),[],[])
driver=bpy.data.objects.new('Hub '+spec['engine']+' cache',source)
scene.collection.objects.link(driver)
driver.hide_render=True
driver.hide_set(True)
mod=driver.modifiers.new('Point playback','MESH_CACHE')
mod.cache_format='PC2'
mod.filepath=str(cache)
mod.frame_start=start
mod.frame_scale=1
mod.interpolation='LINEAR'
group=bpy.data.node_groups.new('Hub baked motion','GeometryNodeTree')
for io in ('INPUT','OUTPUT'):group.interface.new_socket(name='Geometry',in_out=io,socket_type='NodeSocketGeometry')
def node(kind,x,y):
    o=group.nodes.new(kind)
    o.location=(x,y)
    return o
link=group.links.new
original=node('NodeGroupInput',-500,250)
info=node('GeometryNodeObjectInfo',-800,0)
info.inputs['Object'].default_value=driver
sample=node('GeometryNodeSampleIndex',-480,0)
sample.data_type='FLOAT_VECTOR'
link(info.outputs['Geometry'],sample.inputs['Geometry'])
link(node('GeometryNodeInputPosition',-800,-260).outputs[0],sample.inputs['Value'])
link(node('GeometryNodeInputIndex',-800,-380).outputs[0],sample.inputs['Index'])
position=node('GeometryNodeSetPosition',0,180)
link(original.outputs[0],position.inputs['Geometry'])
link(sample.outputs['Value'],position.inputs['Position'])
window=node('FunctionNodeBooleanMath',-200,-300)
window.operation='AND'
clock=node('GeometryNodeInputSceneTime',-790,-550)
for k,(op,limit) in enumerate([('GREATER_EQUAL',start),('LESS_EQUAL',end)]):
    cmp=node('FunctionNodeCompare',-510,-350-240*k)
    cmp.data_type='FLOAT'
    cmp.operation=op
    link(clock.outputs['Frame'],cmp.inputs[0])
    cmp.inputs[1].default_value=limit
    link(cmp.outputs[0],window.inputs[k])
link(window.outputs[0],position.inputs['Selection'])
link(position.outputs[0],node('NodeGroupOutput',250,200).inputs[0])
play=obj.modifiers.new('Hub '+spec['engine']+' playback','NODES')
play.node_group=group
obj.modifiers.move(len(obj.modifiers)-1,len(obj.modifiers)-1-len(disabled))
for frame in (end,start,(start+end)//2):
    scene.frame_set(frame)
    ev=driver.evaluated_get(bpy.context.evaluated_depsgraph_get())
    expected=np.load(state/('%06d.npz'%frame),allow_pickle=False)['local']
    require(np.allclose(coords(ev.data),expected,rtol=0,atol=1e-5),'Point cache playback did not match the bake.')
scene.frame_set(original_frame)
require(all(sha(f)==s for f,s in dependencies.items()),'External assets changed during baking.')
if external:bpy.ops.file.pack_all()
for m,src,dest,h in layers:
    require(h==sha(src),'An earlier simulation layer changed.')
    m.filepath='//'+dest.name
mod.filepath='//motion.pc2'
remaining=[p for p in bpy.utils.blend_paths(absolute=False,packed=False) if p]
require(all(p in [mod.filepath]+[l[0].filepath for l in layers] for p in remaining),'Pack all external assets before baking.')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'scene.blend'),relative_remap=False)
summary=dict(engine=spec['engine'],target=obj.name,reused=reused,points=n,
    guides=len(guides) if hair else None,collisionTested=bool(colliders),
    contacts=sum(m['contacts'] for m in metrics),clearanceFailures=sum(m['clearanceFailures'] for m in metrics))
for key in ['maxStretch','lengthError','maxMotionM','maxClearanceErrorM','maxVelocityChange','peakFrameStepM','shapeRmsM']:
    worst=max(metrics,key=lambda m:m[key])
    summary[key]=worst[key]
    summary[key+'Frame']=worst['frame']
summary['status']='review' if summary['clearanceFailures'] or summary['lengthError']>.1 else 'sampled' if colliders else 'collision unavailable'
manifest=dict(version=1,identity=identity,spec=spec,topology=topology,metersPerUnit=scale,
    blender=bpy.app.version_string,cache=mod.filepath,sha256=sha(cache),layers={l[2].name:l[3] for l in layers},
    scene='scene.blend',sceneHash=sha(out/'scene.blend'),summary=summary,frames=metrics)
(out/'manifest.json').write_text(json.dumps(manifest,allow_nan=False),encoding='utf8')

