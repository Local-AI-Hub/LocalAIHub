"""Build a temporary scene from validated Hub data in a factory Blender process."""
import bpy, json, math, sys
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
r.threads=4
r.fps=project['fps']
r.resolution_percentage=100
r.resolution_x=request['size']
r.resolution_y=r.resolution_x if request['mode']=='thumbnail' else round(r.resolution_x*9/16)
r.image_settings.file_format='PNG'
r.image_settings.color_mode='RGBA'
scene.view_settings.view_transform='Standard'

def color(s):
    def linear(x):return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
    return tuple(linear(int(s[i:i+2],16)/255) for i in (1,3,5))

scene.world=bpy.data.worlds.new('Background')
scene.world.color=color(project['background'])
yaw,strength,tint={'studio':(-35,3,'#fff3dc'),'soft':(35,2,'#ecf6ff'),'sunset':(80,4,'#ffae75'),'night':(-65,1.3,'#7eaeff')}[project['light']]
for a,power,c in [(yaw,strength,tint),(yaw+150,strength*.36,'#d4e5ff')]:
    bpy.ops.object.light_add(type='SUN',rotation=(radians(48),0,radians(a)))
    lamp=bpy.context.object.data
    lamp.energy=power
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
    socket=shader.inputs['Color' if layer else 'Base Color']
    socket.default_value=(*color(o['color']),1)
    tex=o['source'] if layer else o.get('texture')
    aspect=1
    mix=nodes.new('ShaderNodeMixShader')
    transparent=nodes.new('ShaderNodeBsdfTransparent')
    tree.links.new(transparent.outputs[0],mix.inputs[1])
    tree.links.new(shader.outputs[0],mix.inputs[2])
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
objects={o['id']:o for o in project['objects']}
for key,o in objects.items():
    typ=o['type']
    root=nodes[key]=empty()
    root.name=o['name']
    if typ=='group':continue
    if typ=='camera':
        bpy.ops.object.camera_add()
        cam=bpy.context.object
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
        if typ=='box':bpy.ops.mesh.primitive_cube_add(size=1)
        elif typ=='sphere':bpy.ops.mesh.primitive_uv_sphere_add(radius=.5)
        elif typ=='cylinder':bpy.ops.mesh.primitive_cylinder_add(radius=.5,depth=1)
        else:bpy.ops.mesh.primitive_plane_add(size=2 if typ=='layer' else 4)
        obj=bpy.context.object
        obj.parent=root
        meshes=[obj]
    mat,aspect=material(o)
    for obj in meshes:
        if typ=='layer':
            obj.scale.x=aspect
            obj.rotation_euler.x=pi/2
        obj.data=obj.data.copy()
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        for polygon in obj.data.polygons:polygon.material_index=0

for key,o in objects.items():
    root=nodes[key]
    if o['parent']:root.parent=nodes[o['parent']]
for key,o in objects.items():
    if not o['visible']:
        for child in nodes[key].children_recursive:child.hide_render=True

def sample(o,k,f):
    track=o['tracks'].get(k,[])
    if not track:return o[k]
    if f<=track[0][0]:return track[0][1]
    for (t,a),(end,b) in zip(track,track[1:]):
        if f<end:
            u=(f-t)/(end-t)
            if o['curve']=='hold':u=0
            elif o['curve']=='smooth':u=u*u*(3-2*u)
            return Vector(a).lerp(Vector(b),u)
    return track[-1][1]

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

start,end=request['start'],request['end']
if request['mode']=='blend':
    scene.frame_start=start
    scene.frame_end=end
    # Bake the Studio transform curves on the same frames as the glTF actions.
    previous={}
    for i,f in enumerate(range(start,end+1)):
        evaluate(f)
        for key,obj in nodes.items():
            if f!=start and not any(objects[key]['tracks'].values()):continue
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
    pts=[o.matrix_world@Vector(v) for o in scene.objects if o.type=='MESH' and not o.hide_render for v in o.bound_box]
    if not pts:raise ValueError('No visible geometry')
    center=Vector([(min(v[j] for v in pts)+max(v[j] for v in pts))/2 for j in range(3)])
    radius=max(.02,max((v-center).length for v in pts))
    bpy.ops.object.camera_add()
    scene.camera=cam=bpy.context.object
    cam.data.lens=48
    cam.data.clip_start=radius*.001
    cam.data.clip_end=radius*50
    r.film_transparent=request['mode']=='thumbnail'
for i,f in enumerate(range(start,end+1)):
    evaluate(f)
    if auto:
        a=.55+2*pi*i/(end-start+1)
        cam.location=center+radius*Vector((sin(a)*5.1,-cos(a)*5.1,1.9))
        cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler()
    r.filepath=str(job.parent/('frame-%06d.png'%i))
    print('HUB_FRAME',i,f,flush=True)
    bpy.ops.render.render(write_still=True)
    if not Path(r.filepath).is_file():raise ValueError('Frame missing')
    print('HUB_DONE',i+1,flush=True)
