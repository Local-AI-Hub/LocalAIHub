"""Build a temporary scene from validated Hub data in a factory Blender process."""
import bpy, json, math, sys, os
from pathlib import Path
from mathutils import Vector, Quaternion
from math import radians, sin, cos, pi

job=Path(sys.argv[sys.argv.index('--')+1])
request=json.loads(job.read_text(encoding='utf8'))
project=request['studio']
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
r=scene.render
r.engine='CYCLES'
scene.cycles.device='CPU'
scene.cycles.samples=request['samples']
scene.cycles.use_denoising=False
r.threads_mode='FIXED'
r.threads=int(os.environ.get('HUB_WORKER_THREADS','1'))
r.fps=project['fps']
r.resolution_percentage=100
r.resolution_x=request['size']
r.resolution_y=r.resolution_x if request['mode']=='thumbnail' else round(r.resolution_x*9/16)
r.image_settings.file_format='PNG'
r.image_settings.color_mode='RGBA'
scene.view_settings.view_transform='Standard'
stage=project.get('stage') or {}
cfg=request.get('quality') or {}
if cfg.get('engine')=='eevee':
    try:
        r.engine='BLENDER_EEVEE'
    except TypeError:
        try:
            r.engine='BLENDER_EEVEE_NEXT'
        except TypeError:
            r.engine='CYCLES'
    if hasattr(scene,'eevee') and hasattr(scene.eevee,'taa_render_samples'):scene.eevee.taa_render_samples=request['samples']
device='EEVEE' if r.engine!='CYCLES' else ('CPU fallback (EEVEE unavailable)' if cfg.get('engine')=='eevee' else 'CPU')
if r.engine=='CYCLES' and cfg.get('device','cpu')!='cpu':
    prefs=bpy.context.preferences.addons['cycles'].preferences
    supported={x[0] for x in prefs.get_device_types(bpy.context)}
    choices=['CUDA','HIP','ONEAPI','METAL','OPTIX'] if cfg['device']=='auto' else [cfg['device'].upper()]
    for backend in choices:
        if backend not in supported:continue
        try:
            prefs.compute_device_type=backend
            prefs.refresh_devices()
            gpu=next((d for d in prefs.devices if d.type==backend),None)
            if not gpu:continue
            for d in prefs.devices:d.use=d.id==gpu.id
            scene.cycles.device='GPU'
            device=backend+' / '+gpu.name
            break
        except (RuntimeError,TypeError):continue
print('HUB_DEVICE '+device,flush=True)
scene.cycles.use_denoising=cfg.get('denoise',False)
scene.cycles.max_bounces=cfg.get('bounces',6)
scene.cycles.use_adaptive_sampling=True
scene.cycles.adaptive_threshold=cfg.get('noise',.04)
r.threads=min(r.threads,cfg.get('threads',r.threads))
r.film_transparent=cfg.get('transparent',False)
r.use_motion_blur=cfg.get('blur',False)
scene.view_settings.exposure=stage.get('exposure',0)
if stage.get('contrast'):
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
if stage.get('glow') or stage.get('outline'):
    tree=bpy.data.node_groups.new('Studio finish','CompositorNodeTree')
    scene.compositing_node_group=tree
    tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
    if stage.get('outline'):scene.view_layers[0].use_pass_normal=True
    inp=tree.nodes.new('CompositorNodeRLayers')
    image=inp.outputs['Image']
    if stage.get('outline'):
        edge=tree.nodes.new('CompositorNodeFilter')
        if edge.inputs.get('Type'):edge.inputs['Type'].default_value='Sobel'
        else:edge.filter_type='SOBEL'
        tree.links.new(inp.outputs['Normal'],edge.inputs['Image'])
        mix=tree.nodes.new('ShaderNodeMix')
        mix.data_type='RGBA'
        mix.clamp_factor=True
        mix.inputs[7].default_value=(.005,.008,.014,1)
        tree.links.new(edge.outputs[0],mix.inputs[0])
        tree.links.new(image,mix.inputs[6])
        image=mix.outputs[2]
    if stage.get('glow'):
        fx=tree.nodes.new('CompositorNodeGlare')
        if fx.inputs.get('Type'):fx.inputs['Type'].default_value='Fog Glow'
        else:fx.glare_type='FOG_GLOW'
        tree.links.new(image,fx.inputs['Image'])
        image=fx.outputs[0]
    out=tree.nodes.new('NodeGroupOutput')
    tree.links.new(image,out.inputs[0])
if cfg.get('passes'):
    layer=scene.view_layers[0]
    layer.use_pass_z=True
    layer.use_pass_normal=True
    layer.use_pass_diffuse_color=True
    layer.use_pass_object_index=True


def color(s):
    def linear(x):return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
    return tuple(linear(int(s[i:i+2],16)/255) for i in (1,3,5))

scene.world=bpy.data.worlds.new('Background')
scene.world.color=color(project['background'])
if stage.get('hdri'):
    scene.world.use_nodes=True
    tree=scene.world.node_tree
    env=tree.nodes.new('ShaderNodeTexEnvironment')
    env.image=bpy.data.images.load(stage['hdri'])
    bg=tree.nodes.get('Background')
    tree.links.new(env.outputs[0],bg.inputs[0])
    bg.inputs['Strength'].default_value=stage.get('ambient',1)
yaw,strength,tint={'studio':(-35,3,'#fff3dc'),'soft':(35,2,'#ecf6ff'),'sunset':(80,4,'#ffae75'),'night':(-65,1.3,'#7eaeff')}[project['light']]
for a,power,c in [(yaw,strength,tint),(yaw+150,strength*.36,'#d4e5ff')]:
    bpy.ops.object.light_add(type='SUN',rotation=(radians(48),0,radians(a)))
    lamp=bpy.context.object.data
    lamp.energy=power*stage.get('ambient',1)
    lamp.color=color(c)
    lamp.angle=radians(24)

def material(o):
    layer=o['type']=='layer'
    mat=bpy.data.materials.new('Surface')
    mat.use_nodes=True
    tree=mat.node_tree
    nodes=tree.nodes
    nodes.clear()
    out=nodes.new('ShaderNodeOutputMaterial')
    shader=nodes.new('ShaderNodeEmission' if layer else 'ShaderNodeBsdfPrincipled')
    if not layer:
        params=o.get('material') or {'metalness':0,'roughness':.65}
        shader.inputs['Metallic'].default_value=params['metalness']
        shader.inputs['Roughness'].default_value=params['roughness']
        surface=o.get('surface') or {}
        shader.inputs['Coat Weight'].default_value=surface.get('coat',0)
        shader.inputs['Transmission Weight'].default_value=surface.get('glass',0)
        shader.inputs['Emission Color'].default_value=(*color(o['color']),1)
        shader.inputs['Emission Strength'].default_value=surface.get('emission',0)
        if stage.get('style')=='flat':shader=nodes.new('ShaderNodeEmission')
        elif stage.get('style')=='toon':
            if r.engine=='CYCLES':
                shader=nodes.new('ShaderNodeBsdfToon')
                shader.inputs['Size'].default_value=.72
                shader.inputs['Smooth'].default_value=.015
            else:
                rgb=nodes.new('ShaderNodeShaderToRGB')
                tree.links.new(shader.outputs[0],rgb.inputs[0])
                ramp=nodes.new('ShaderNodeValToRGB')
                ramp.color_ramp.interpolation='CONSTANT'
                ramp.color_ramp.elements[0].color=tuple(v*.3 for v in color(o['color']))+(1,)
                ramp.color_ramp.elements[1].position=.35
                ramp.color_ramp.elements[1].color=(*color(o['color']),1)
                tree.links.new(rgb.outputs[0],ramp.inputs[0])
                emission=nodes.new('ShaderNodeEmission')
                tree.links.new(ramp.outputs[0],emission.inputs[0])
    socket=shader.inputs['Base Color' if shader.type=='BSDF_PRINCIPLED' else 'Color']
    socket.default_value=(*color(o['color']),1)
    tex=o['source'] if layer else o.get('texture')
    aspect=1
    mix=nodes.new('ShaderNodeMixShader')
    transparent=nodes.new('ShaderNodeBsdfTransparent')
    tree.links.new(transparent.outputs[0],mix.inputs[1])
    tree.links.new((emission if 'emission' in locals() else shader).outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],out.inputs['Surface'])
    mix.inputs[0].default_value=o['opacity']
    if tex:
        img=nodes.new('ShaderNodeTexImage')
        img.image=bpy.data.images.load(tex,check_existing=True)
        w,h=img.image.size
        aspect=w/h
        tree.links.new(img.outputs['Color'],socket)
        alpha=nodes.new('ShaderNodeMath')
        alpha.operation='MULTIPLY'
        alpha.inputs[1].default_value=o['opacity']
        tree.links.new(img.outputs['Alpha'],alpha.inputs[0])
        tree.links.new(alpha.outputs[0],mix.inputs[0])
    return mat,aspect

def empty():
    obj=bpy.data.objects.new('Transform',None)
    scene.collection.objects.link(obj)
    return obj

nodes={}
cameras={}
objects={o['id']:o for o in project['objects']}
for key,o in objects.items():
    typ=o['type']
    root=nodes[key]=empty()
    root.name=('Transform ' if typ=='camera' else '')+o['name']
    root['studio_id']=key
    if o.get('lamp'):
        spec=o['lamp']
        bpy.ops.object.light_add(type=spec['kind'])
        light=bpy.context.object
        light.parent=root
        data=light.data
        data.color=color(o['color'])
        data.energy=spec['energy']
        if spec['kind']=='AREA':data.size=spec['size']
        for frame,value in spec['keys']:
            data.energy=value
            data.keyframe_insert(data_path='energy',frame=frame)
    if typ=='group':continue
    if typ=='camera':
        bpy.ops.object.camera_add()
        cam=bpy.context.object
        cameras[key]=cam
        cam.name=o['name']
        cam['studio_camera_id']=key
        cam['studio_name']=o['name']
        cam.parent=root
        cam.data.sensor_fit='VERTICAL'
        cam.data.lens=cam.data.sensor_height/(2*math.tan(radians(o['fov'])/2))
        cam.data.dof.use_dof=o['aperture']>0
        cam.data.dof.focus_distance=o['focus']
        cam.data.dof.aperture_fstop=max(.1,o['aperture'])
        if project['camera']==key:scene.camera=cam
        continue
    if typ in ['asset','skeleton']:
        old=set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=o['source'])
        meshes=[]
        for obj in set(bpy.data.objects)-old:
            if not obj.parent:obj.parent=root
            if obj.type=='MESH':meshes.append(obj)
            if obj.type in ['LIGHT','CAMERA']:obj.hide_render=True

        if not meshes:raise ValueError('No model geometry')
        if not o.get('material') and not o['texture'] and o['opacity']==1:continue
    else:
        if o.get('landscape'):
            terrain=o['landscape']
            n=terrain['n']
            bpy.ops.mesh.primitive_grid_add(x_subdivisions=n,y_subdivisions=n,size=4)
            mesh=bpy.context.object.data
            for v in mesh.vertices:
                i,j=[round((t+2)*n/4) for t in (v.co.y,v.co.x)]
                v.co.z=terrain['heights'][i*(n+1)+j]
            for poly in mesh.polygons:poly.use_smooth=True
        elif typ=='box':bpy.ops.mesh.primitive_cube_add(size=1)
        elif typ=='sphere':bpy.ops.mesh.primitive_uv_sphere_add(radius=.5)
        elif typ=='cylinder':bpy.ops.mesh.primitive_cylinder_add(radius=.5,depth=1)
        else:bpy.ops.mesh.primitive_plane_add(size=2 if typ=='layer' else 4)
        obj=bpy.context.object
        obj.parent=root
        meshes=[obj]
    mat,aspect=material(o)
    slot=(o.get('surface') or {}).get('slot',-1)
    overrides={slot:mat}
    for other in o.get('finishes') or []:
        overrides[other['surface']['slot']]=material({**o,**other})[0]
    if slot>=0 and typ in ['asset','skeleton']:
        for index in overrides:
            if not any(m and m.name.startswith('StudioSlot_'+str(index)+'_') for obj in meshes for m in obj.data.materials):
                raise ValueError('No matching material slot')
    for obj in meshes:
        if typ=='layer':
            obj.scale.x=aspect
            obj.rotation_euler.x=pi/2
        obj.data=obj.data.copy()
        slot=(o.get('surface') or {}).get('slot',-1)
        if slot>=0 and typ in ['asset','skeleton']:
            for idx,m in enumerate(obj.data.materials):
                for index,replacement in overrides.items():
                    if m and m.name.startswith('StudioSlot_'+str(index)+'_'):obj.data.materials[idx]=replacement
            continue
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        for polygon in obj.data.polygons:polygon.material_index=0

# The glTF importer can parent custom bone shapes under the character
# while hiding their entire collection from renders. Object flags alone
# cannot tell whether a mesh contributes to the image.
def render_members(layer):
    if layer.exclude or layer.collection.hide_render:return
    yield from layer.collection.objects
    for child in layer.children:yield from render_members(child)

renderable=set(render_members(bpy.context.view_layer.layer_collection))
for key,o in objects.items():
    root=nodes[key]
    if o['parent']:root.parent=nodes[o['parent']]
for key,o in objects.items():
    if not o['visible']:
        for child in nodes[key].children_recursive:child.hide_render=True

for i,(key,root) in enumerate(nodes.items(),1):
    for child in root.children_recursive:
        if child.type!='MESH':continue
        child.pass_index=i
        if cfg.get('lod',1)<1 and len(child.data.polygons)>400 and child.find_armature() is None:
            child.modifiers.new('Render LOD','DECIMATE').ratio=cfg['lod']
for img in bpy.data.images:
    limit=cfg.get('textureLimit',0)
    if limit and img.source=='FILE' and max(img.size)>limit:
        factor=limit/max(img.size)
        img.scale(*[max(1,round(v*factor)) for v in img.size])
for f,key in stage.get('shots',[]):
    scene.timeline_markers.new('Cut '+str(f),frame=f).camera=cameras[key]

def track_value(track,curve,f):
    if f<=track[0][0]:return track[0][1]
    for left,right in zip(track,track[1:]):
        t,a=left[:2]
        end,b=right[:2]
        if f<end:
            u=(f-t)/(end-t)
            c=left[2] if len(left)>2 else curve
            if isinstance(c,list):u=3*(1-u)**2*u*c[0]+3*(1-u)*u*u*c[1]+u**3
            elif c=='hold':u=0
            elif c=='smooth':u=u*u*(3-2*u)
            elif c=='easeIn':u=u*u
            elif c=='easeOut':u=u*(2-u)
            return Vector(a).lerp(Vector(b),u)
    return track[-1][1]

bindings={}
for key,o in objects.items():
    if o.get('constraintFrames'):
        cache={t:(p,r) for t,p,r in o['constraintFrames']}
        links=o['links']
        for i,link in enumerate(links):
            if link.get('hold') and link['end'] in cache:
                stop=links[i+1]['start'] if i+1<len(links) else request['end']+1
                for t in range(max(request['start'],link['end']+1),min(stop,request['end']+1)):
                    cache[t]=cache[link['end']]
        bindings[key]=cache

def sample(o,k,f):
    pair=bindings.get(o['id'],{}).get(f)
    if pair and k!='scale':return Vector(pair[0 if k=='position' else 1])
    track=o['tracks'].get(k)
    v=Vector(track_value(track,o['curve'],f) if track else o[k])
    for layer in o.get('layers',[]):
        track=layer['tracks'].get(k)
        if not track or not layer['enabled'] or not layer['start']<=f<=layer['end']:continue
        a,b=layer['fadeIn'],layer['fadeOut']
        w=layer['weight']*min(1,(f-layer['start'])/a if a else 1,(layer['end']-f)/b if b else 1)
        x=Vector(track_value(track,o['curve'],f))
        if layer['mode']=='replace':v=v.lerp(x,w)
        elif k=='scale':v=Vector([p*(1+(q-1)*w) for p,q in zip(v,x)])
        else:v+=x*w
    return v

def evaluate(f):
    scene.frame_set(f)
    for key,o in objects.items():
        obj=nodes[key]
        obj.location=sample(o,'position',f)
        obj.scale=sample(o,'scale',f)
        x,y,z=map(radians,sample(o,'rotation',f))
        obj.rotation_mode='QUATERNION'
        obj.rotation_quaternion=Quaternion((1,0,0),x)@Quaternion((0,1,0),y)@Quaternion((0,0,1),z)
    bpy.context.view_layer.update()

    for key,cam in cameras.items():
        aim=objects[key].get('aim')
        if not aim:continue
        delta=nodes[aim['target']].matrix_world.translation+Vector((0,0,aim['height']))-cam.parent.matrix_world.translation
        cam.rotation_mode='QUATERNION'
        cam.rotation_quaternion=cam.parent.matrix_world.to_quaternion().inverted()@delta.to_track_quat('-Z','Y')
        if aim['autoFocus']:cam.data.dof.focus_distance=max(.01,delta.length)
        if request['mode']=='blend':
            cam.keyframe_insert(data_path='rotation_quaternion',frame=f)
            cam.data.dof.keyframe_insert(data_path='focus_distance',frame=f)
    if request['mode'] not in ['thumbnail','turntable'] and project['camera']:
        active=project['camera']
        for cut,key in stage.get('shots',[]):
            if cut<=f:active=key
        scene.camera=cameras[active]
    bpy.context.view_layer.update()

start,end=request['start'],request['end']
if request['mode']=='blend':
    scene.frame_start=start
    scene.frame_end=end
    # Bake the Studio transform curves on the same frames as the glTF actions.
    previous={}
    for i,f in enumerate(range(start,end+1)):
        evaluate(f)
        for key,obj in nodes.items():
            if f!=start and key not in bindings and not any(objects[key]['tracks'].values()) and not objects[key].get('layers'):continue
            if key in previous and obj.rotation_quaternion.dot(previous[key])<0:
                obj.rotation_quaternion.negate()
            previous[key]=obj.rotation_quaternion.copy()
            for channel in ('location','rotation_quaternion','scale'):
                obj.keyframe_insert(data_path=channel,frame=f)
        print('HUB_DONE',i+1,flush=True)
    scene.frame_set(start)
    bpy.ops.file.pack_all()
    for img in bpy.data.images:
        if img.source=='FILE' and img.users and not img.packed_file:
            raise ValueError('Could not pack image')
    r.filepath='//frames/'
    if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=str(job.parent/'studio.blend'),compress=True):
        raise ValueError('Could not save scene')
    sys.exit(0)
auto=request['mode'] in ['thumbnail','turntable']
if auto:
    evaluate(start)
    pts=[o.matrix_world@Vector(v) for o in scene.objects if o in renderable and o.type=='MESH' and not o.hide_render for v in o.bound_box]
    if not pts:raise ValueError('No visible geometry')
    center=Vector([(min(v[j] for v in pts)+max(v[j] for v in pts))/2 for j in range(3)])
    radius=max(.02,max((v-center).length for v in pts))
    bpy.ops.object.camera_add()
    scene.camera=cam=bpy.context.object
    cam.data.lens=48
    cam.data.clip_start=radius*.001
    cam.data.clip_end=radius*50
    r.film_transparent=request['mode']=='thumbnail'
def visibility():
    cam=scene.camera
    key=next((k for k,v in cameras.items() if v==cam),None)
    target=cfg.get('subject') or objects.get(key,{}).get('aim',{}).get('target')
    if not target or auto:return None
    report=dict(camera=key,subject=target,flags=[])
    root=nodes.get(target)
    members={root,*root.children_recursive} if root else set()
    graph=bpy.context.evaluated_depsgraph_get()
    # A rotated local bounding box includes empty space below skinned feet.
    # Project the actual evaluated surface, in bounded batches.
    import numpy as np
    lo=np.full(6,np.inf)
    hi=-lo
    view=cam.matrix_world.normalized().inverted()
    r=scene.render
    projection=cam.calc_matrix_camera(graph,x=r.resolution_x,y=r.resolution_y,
                                     scale_x=r.pixel_aspect_x,scale_y=r.pixel_aspect_y)
    for src in members:
        if src not in renderable or src.type!='MESH' or src.hide_render or not src.visible_camera:continue
        ob=src.evaluated_get(graph)
        vertices=ob.data.vertices
        coords=np.empty(len(vertices)*3,dtype=np.float32)
        vertices.foreach_get('co',coords)
        matrix=np.asarray(ob.matrix_world)
        local_view=np.asarray(view@ob.matrix_world)
        clip=np.asarray(projection@view@ob.matrix_world)
        for start in range(0,len(coords),3*32768):
            chunk=coords[start:start+3*32768].reshape(-1,3)
            world=chunk@matrix[:3,:3].T+matrix[:3,3]
            screen=chunk@clip[:,:3].T+clip[:,3]
            depth=-(chunk@local_view[2,:3]+local_view[2,3])
            xy=.5+.5*screen[:,:2]/np.maximum(screen[:,3:],1e-9)
            values=np.column_stack((world,xy,depth))
            lo=np.minimum(lo,values.min(axis=0))
            hi=np.maximum(hi,values.max(axis=0))
    if not np.isfinite(lo).all():
        report['flags'].append('subject hidden or missing')
        return report
    if lo[5]<=cam.data.clip_start or hi[5]>=cam.data.clip_end:
        report['flags'].append('outside camera depth')
    else:
        x0,y0,x1,y1=map(float,(*lo[3:5],*hi[3:5]))
        report['bounds']=[round(a,4) for a in (x0,y0,x1,y1)]
        if x1<0 or x0>1 or y1<0 or y0>1:report['flags'].append('off screen')
        elif min(x0,y0,1-x1,1-y1)<0:report['flags'].append('cropped')
        elif min(x0,y0,1-x1,1-y1)<.035:report['flags'].append('near edge')
        if y1-y0<.08:report['flags'].append('small subject')
    center=Vector((lo[:3]+hi[:3])*.5)
    height=float(hi[2]-lo[2])
    blockers=[]
    for dz in (-.32,0,.32):
        start_ray=cam.matrix_world.translation
        ray=center+Vector((0,0,height*dz))-start_ray
        if ray.length<.001:continue
        hit,_,_,_,obj,_=scene.ray_cast(graph,start_ray,ray.normalized(),distance=ray.length)
        if hit and obj in renderable and obj not in members and not obj.hide_render and obj.visible_camera:
            while obj and obj not in owners:obj=obj.parent
            blockers.append(owners.get(obj,'geometry'))
    if blockers:
        report['blockers']=blockers
        report['flags'].append('obstructed' if len(blockers)>1 else 'partial obstruction')
    return report

owners={v:k for k,v in nodes.items()}
redo=request.get('redo')
selected=set(redo['frames']) if isinstance(redo,dict) else set()
for i,f in enumerate(range(start,end+1)):
    evaluate(f)
    if auto:
        a=.55+2*pi*i/(end-start+1)
        cam.location=center+radius*Vector((sin(a)*5.1,-cos(a)*5.1,1.9))
        cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler()
    import shutil,hashlib,tempfile
    def checksum(file):
        h=hashlib.sha256()
        with file.open('rb') as src:
            for buf in iter(lambda:src.read(1024*1024),b''):
                h.update(buf)
        return h.hexdigest()
    filename='frame-%06d.png'%i
    r.filepath=str(job.parent/filename)
    cache=Path(request['checkpoint']) if request.get('checkpoint') else None
    extra=job.parent/'passes'
    if cfg.get('passes'):extra.mkdir(exist_ok=True)
    files=[Path(r.filepath)]
    if cfg.get('passes'):files.append(extra/('frame-%06d.exr'%f))
    if cfg.get('qc'):files.append(job.parent/('review-%06d.json'%i))
    force=f in selected if isinstance(redo,dict) else redo and redo[0]<=f<=redo[1]
    valid=False
    if cache and not force:
        try:
            meta=cache/(filename+'.checksums')
            if not meta.is_symlink() and meta.stat().st_size<4096:
                checks=json.loads(meta.read_text())
                valid=checks.get('worker')==request.get('workerStamp') and all(not (cache/file.name).is_symlink() and checks[file.name]==checksum(cache/file.name) for file in files)
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            pass
    if valid:
        for file in files:shutil.copyfile(cache/file.name,file)
        if cfg.get('qc'):
            cached=json.loads(files[-1].read_text())
            cached['reused']=True
            files[-1].write_text(json.dumps(cached))
        print('HUB_DONE',i+1,flush=True)
        continue
    if selected and r.engine=='CYCLES':
        scene.cycles.samples=max(request['samples'],min(128,request['samples']*2)) if f in selected else request['samples']
    print('HUB_FRAME',i,f,flush=True)
    try:
        bpy.ops.render.render(write_still=True)
    except RuntimeError:
        if r.engine=='CYCLES' and scene.cycles.device!='GPU':raise
        if r.engine!='CYCLES':
            if i or cache: raise  # do not mix engines in a sequence or checkpoint
            r.engine='CYCLES'
        scene.cycles.device='CPU'
        print('HUB_DEVICE CPU fallback',flush=True)
        bpy.ops.render.render(write_still=True)
    if not Path(r.filepath).is_file():raise ValueError('Frame missing')
    result=bpy.data.images.get('Render Result')
    if cfg.get('qc'):
        import numpy as np
        def measure():
            image=bpy.data.images.load(r.filepath,check_existing=False)
            width,height=image.size
            pixels=np.empty(len(image.pixels),dtype=np.float32)
            image.pixels.foreach_get(pixels)
            bpy.data.images.remove(image)
            grid=pixels.reshape((height,width,4))[::max(1,height//96),::max(1,width//128)]
            plane=grid[:,:,:3]@np.array([.2126,.7152,.0722],dtype=np.float32)
            plane*=grid[:,:,3]
            detail=float(np.mean(np.abs(np.diff(plane,axis=1))))
            tiles=[round(float(cell.mean()),4) for strip in np.array_split(plane,4) for cell in np.array_split(strip,4,axis=1)]
            rgb=grid.reshape((-1,4))
            count=len(rgb)
            rgb=rgb[rgb[:,3]>.1,:3]
            lum=rgb@np.array([.2126,.7152,.0722])
            return dict(mean=float(lum.mean()) if len(lum) else 0,spread=float(lum.std()) if len(lum) else 0,
                        clipped=float((lum>.98).mean()) if len(lum) else 0,coverage=len(lum)/count,detail=detail,tiles=tiles)
        stats=measure()
        shift=0
        after=stats
        if cfg.get('correct') and stats['spread']>.002:
            # Reuse the linear render. Stop once the frame clears review, or
            # restore the best attempt if another stop would make things worse.
            exposure=scene.view_settings.exposure
            target=redo.get('exposure',{}).get(str(f)) if isinstance(redo,dict) else None
            def penalty(m):
                mismatch=abs(m['mean']-target) if target is not None else 0
                return max(0, m['clipped']-.2)+max(0, .055-m['mean'])*4+mismatch
            direction=-1 if stats['clipped']>.2 or (target is not None and stats['mean']>target) else 1
            try:
                for step in ([.25,.5,.75,1,1.5,2] if target is not None else range(1,5)):
                    if penalty(after)==0:break
                    scene.view_settings.exposure=exposure+direction*step
                    result.save_render(r.filepath,scene=scene)
                    trial=measure()
                    if penalty(trial)>=penalty(after):
                        scene.view_settings.exposure=exposure+shift
                        result.save_render(r.filepath,scene=scene)
                        break
                    after,shift=trial,direction*step
            finally:
                scene.view_settings.exposure=exposure
        report=dict(frame=f,before=stats,after=after,stops=shift,camera=visibility(),reused=False)
        files[-1].write_text(json.dumps(report))
    if cfg.get('passes'):
        if hasattr(r.image_settings,'media_type'):r.image_settings.media_type='MULTI_LAYER_IMAGE'
        else:r.image_settings.file_format='OPEN_EXR_MULTILAYER'
        r.image_settings.color_depth='16'
        result.save_render(str(files[1]),scene=scene)
        if hasattr(r.image_settings,'media_type'):r.image_settings.media_type='IMAGE'
        r.image_settings.file_format='PNG'
        r.image_settings.color_depth='8'
    if cache:
        checks={'worker':request.get('workerStamp')}
        for file in files:
            with tempfile.NamedTemporaryFile(dir=cache,delete=False) as tmp, file.open('rb') as src:
                shutil.copyfileobj(src,tmp)
            checks[file.name]=checksum(file)
            os.replace(tmp.name,cache/file.name)
        with tempfile.NamedTemporaryFile(dir=cache,delete=False) as tmp:
            tmp.write(json.dumps(checks).encode())
        os.replace(tmp.name,cache/(filename+'.checksums'))
    print('HUB_DONE',i+1,flush=True)
