"""Local articulated figure generator and rest-space clothing transfer."""
import bpy, sys, json, math
from mathutils import Vector, kdtree

job=json.load(open(sys.argv[-1],encoding='utf8'))
bpy.ops.wm.read_factory_settings(use_empty=True)

def require(ok,msg):
    if not ok:
        print('HUB_ERROR '+msg,flush=True)
        raise ValueError(msg)

def dress():
    bpy.ops.import_scene.gltf(filepath=job['source'])
    rigs=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    require(len(rigs)==1,'Choose one armature for garment fitting.')
    rig=rigs[0]
    bodies=[o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature()==rig]
    size=sum(len(o.data.vertices) for o in bodies)
    require(0<size<=200000,'Choose a skinned body with up to 200,000 vertices.')
    tree=kdtree.KDTree(size)
    weights=[]
    for o in bodies:
        for v in o.data.vertices:
            w=[(o.vertex_groups[g.group].name,g.weight) for g in v.groups if o.vertex_groups[g.group].name in rig.data.bones and g.weight>0]
            if w:
                tree.insert(o.matrix_world@v.co,len(weights))
                weights.append(sorted(w,key=lambda x:-x[1])[:4])
    require(weights,'The body needs skin weights.')
    tree.balance()
    old=set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=job['garment'])
    parts=[o for o in bpy.context.scene.objects if o not in old and o.type=='MESH']
    require(parts and sum(len(o.data.vertices) for o in parts)<=100000,'Use a garment with up to 100,000 vertices.')
    peak=0
    for obj in parts:
        world=obj.matrix_world.copy()
        obj.parent=rig
        obj.matrix_world=world
        obj.vertex_groups.clear()
        for v in obj.data.vertices:
            _,i,d=tree.find(world@v.co)
            peak=max(peak,d)
            total=sum(w for _,w in weights[i])
            for name,w in weights[i]:
                group=obj.vertex_groups.get(name) or obj.vertex_groups.new(name=name)
                group.add([v.index],w/total,'REPLACE')
        obj.modifiers.new('Wardrobe','ARMATURE').object=rig
    return dict(garments=len(parts),maxDistance=peak)

def build():
    p=job['settings']
    h=1.5+.6*p['height']
    width=.8+.4*p['weight']
    radius=.047+.023*p['muscle']
    reach=.37+.1*p['proportions']
    bpy.ops.object.armature_add(enter_editmode=True)
    rig=bpy.context.object
    bones=rig.data.edit_bones
    bones.remove(bones[0])
    parts=[]
    def link(name,a,b,parent=None):
        bone=bones.new(name)
        bone.head=Vector(a)*h
        bone.tail=Vector(b)*h
        if parent: bone.parent=bones[parent]
    def part(name,bone,color,center,scale):
        parts.append((name,bone,color,center,scale))
    link('hips',(0,0,.48),(0,0,.56))
    link('spine',(0,0,.56),(0,0,.78),'hips')
    link('neck',(0,0,.78),(0,0,.825),'spine')
    link('head',(0,0,.825),(0,0,1),'neck')
    part('Tunic','spine','top',(0,0,.663),(.133*width,.092*width,.155))
    part('Belt','hips','bottom',(0,0,.515),(.123*width,.087,.082))
    part('Collar','neck','skin',(0,0,.8),(.046,.046,.065))
    part('Face','head','skin',(0,0,.907),(.094,.09,.105))
    part('Mouth','head','detail',(0,-.081,.868),(.029,.006,.005))
    if job['hair']!='none':
        part('Hair','head','hair',(0,.01,.963),(.101,.099,.063))
        if job['hair']=='long': part('Back locks','head','hair',(0,.068,.874),(.1,.055,.135))
    for s,side in [(1,'left'),(-1,'right')]:
        x=s*.065*width
        link(side+'Thigh',(x,0,.49),(x,-.012,.26),'hips')
        link(side+'Shin',(x,-.012,.26),(x,0,.06),side+'Thigh')
        link(side+'Foot',(x,0,.06),(x,-.09,.035),side+'Shin')
        part('Trouser',side+'Thigh','bottom',(x,0,.377),(.061*width,.064,.15))
        part('Calf',side+'Shin','bottom' if p['outfit']=='long' else 'skin',(x,0,.161),(.048,.05,.124))
        part('Shoe',side+'Foot','boots',(x,-.027,.04),(.052,.091,.04))
        a,b,c=.1*width,(.1*width+reach)/2,reach
        for role,l,r,parent,col in [('Arm',a,b,'spine','top'),('Forearm',b,c,side+'Arm','top' if p['outfit']=='long' else 'skin'),('Hand',c,c+.073,side+'Forearm','skin')]:
            link(side+role,(s*l,0,.743),(s*r,0,.743),parent)
            rad=radius*dict(Arm=1,Forearm=.77,Hand=.62)[role]
            part(side+role,side+role,col,(s*(l+r)/2,0,.743),((r-l)/2+.019,rad,rad))
        part(side+'Eye','head','detail',(s*.034,-.084,.916),(.011,.007,.016))
        if job['hair']=='buns':part('Bun','head','hair',(s*.091,.02,.973),(.05,.05,.05))
    bpy.ops.object.mode_set(mode='OBJECT')
    mats={}
    for name,bone,color,center,scale in parts:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12)
        obj=bpy.context.object
        obj.name=name
        for v in obj.data.vertices:
            v.co=Vector([(v.co[i]*scale[i]+center[i])*h for i in range(3)])
        for poly in obj.data.polygons:poly.use_smooth=True
        if color not in mats:
            mat=bpy.data.materials.new(color)
            rgb=dict(detail='#211920',hair=job['hairColor']).get(color,p.get(color))
            def linear(x):return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
            mat.diffuse_color=[linear(int(rgb[i:i+2],16)/255) for i in (1,3,5)]+[1]
            mat.roughness=p['roughness']
            mat.metallic=0
            mat.use_nodes=True
            shader=mat.node_tree.nodes.get('Principled BSDF')
            shader.inputs['Base Color'].default_value=mat.diffuse_color
            shader.inputs['Roughness'].default_value=p['roughness']
            mats[color]=mat
        obj.data.materials.append(mats[color])
        if name=='Mouth' or name.endswith('Eye'):
            obj.shape_key_add(name='Basis')
            channels=['jawOpen','mouthSmileLeft','mouthSmileRight'] if name=='Mouth' else ['eyeBlink'+name[:-3].title()]
            for channel in channels:
                key=obj.shape_key_add(name=channel,from_mix=False)
                key.value=0
                for v in key.data:
                    if channel=='jawOpen':v.co.z-=.024*h*max(0,(.868-v.co.z/h)/.005)
                    elif channel.startswith('eye'):v.co.z=.916*h+.08*(v.co.z-.916*h)
                    else:v.co.z+=.014*h*max(0,v.co.x/(.029*h)*(1 if channel.endswith('Left') else -1))
        obj.vertex_groups.new(name=bone).add(list(range(len(obj.data.vertices))),1,'REPLACE')
        obj.parent=rig
        obj.modifiers.new('Skin','ARMATURE').object=rig
    return dict(parts=len(parts))

result=dress() if job.get('garment') else build()
bpy.ops.export_scene.gltf(filepath=job['output'],export_format='GLB',export_animations=bool(job.get('garment')))
print('HUB_RESULT '+json.dumps(result),flush=True)
