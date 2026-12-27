"""Build the fitted A-pose, then verify the actual exported skin."""
import bpy as b, bmesh, json, os, sys, importlib.util
from mathutils import Vector as V
from math import sin, cos, pi, exp, sqrt, radians, isfinite

job=json.load(open(sys.argv[-1],encoding='utf8'))
def path(file):return os.path.join(job['dir'],file)
spec=importlib.util.spec_from_file_location('human_expression',os.path.join(os.path.dirname(__file__),'human_expression.py'))
expression=importlib.util.module_from_spec(spec)
spec.loader.exec_module(expression)
def stage(s):print('HUB_STAGE '+s,flush=True)
def require(ok,msg):
    if not ok:
        print('HUB_ERROR '+msg,flush=True)
        raise ValueError(msg)
fit=json.load(open(path('fit.json')))
m=fit['m']
style=fit['appearance']
h=job['height']
S,H,K,A,C=[m[k] for k in ('shoulder','hip','knee','ankle','chin')]
def pos(x,y,t):return V((x,y,1-t))
def blend(first,second,t):
    w=max(0,min(1,t))
    return {first:1-w,second:w}
stage('Building round limb sections, hands and a fitted head')
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.object.armature_add(enter_editmode=True)
rig=b.context.object
rig.name='Fitted human'
bones=rig.data.edit_bones
bones.remove(bones[0])
def joint(name,a,c,parent=None):
    bone=bones.new(name)
    bone.head=a*h
    bone.tail=c*h
    if parent:bone.parent=bones[parent]
joint('hips',pos(0,0,H),pos(0,0,H-.07))
mid=(H+S)/2
joint('spine',pos(0,0,H-.07),pos(0,0,mid),'hips')
joint('upperSpine',pos(0,0,mid),pos(0,0,S+.073),'spine')
joint('chest',pos(0,0,S+.073),pos(0,0,S-.015),'upperSpine')
joint('neck',pos(0,0,S-.015),pos(0,0,C-.005),'chest')
joint('head',pos(0,0,C-.005),pos(0,0,.01),'neck')
limbs=[]
digits={}
for sign,side in [(1,'left'),(-1,'right')]:
    x=sign*m['hips']*.264
    leg=[pos(x,0,H),pos(x*1.09,-.009,K),pos(x*1.17,0,A),pos(x*1.17,-.084,.982)]
    axis=V((sign*.71,0,-.704)).normalized()
    start=pos(sign*m['shoulderWidth']*.5,0,S)
    arm=[start,start+axis*m['armLength']*.535,start+axis*m['armLength'],start+axis*(m['armLength']+.086)]
    joint(side+'Clavicle',pos(sign*.013,0,S-.012),start,'chest')
    for chain,names,parent in [(leg,['Thigh','Shin','Foot'],'hips'),(arm,['Arm','Forearm','Hand'],side+'Clavicle')]:
        for i,name in enumerate(names):
            joint(side+name,chain[i],chain[i+1],parent)
            parent=side+name
    for i,name in enumerate(('Arm','Forearm')):
        joint(side+name+'Twist',arm[i].lerp(arm[i+1],.45),arm[i+1],side+name)
    lateral=V((.704,0,sign*.71)).normalized()
    wrist=arm[2]
    digits[side]=[]
    for j,(name,length) in enumerate(zip(('index','middle','ring','pinky','thumb'),(.099,.105,.101,.091,.055))):
        dx=sign*(j-1.5)
        a=wrist+axis*.045+lateral*(dx*.0104)
        end=wrist+axis*length+lateral*(dx*.014)+V((0,.002,0))
        if j==4:
            a=wrist+axis*.013-lateral*sign*.014
            end=wrist+axis*.055-lateral*sign*.039+V((0,-.005,0))
        names=[side+name.title()+str(i) for i in (1,2,3)]
        for i,(lo,hi) in enumerate(zip((0,.43,.76),(.43,.76,1))):
            joint(names[i],a.lerp(end,lo),a.lerp(end,hi),names[i-1] if i else side+'Hand')
            bones[names[i]].align_roll(V((0,-1,0)))
        digits[side].append((name,a,end,.0077 if j==4 else .0054,names))
    limbs.append((side,sign,leg,arm,axis))
b.ops.object.mode_set(mode='OBJECT')
materials={}
for key,color in {**fit['colors'],**expression.palette,'atlas':[255]*3}.items():
    mat=b.data.materials.new(key)
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=.75
    shader.inputs['Base Color'].default_value=[(x/255)**2.2 for x in color]+[1]
    if key=='atlas':
        tex=mat.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image=b.data.images.load(path('atlas.png'))
        tex.image.pack()
        mat.node_tree.links.new(tex.outputs[0],shader.inputs[0])
    materials[key]=mat

def loft(name,rows,material,n=28,lateral=V((1,0,0)),tile=None,relief=None):
    # Each ring stores its center, two radii and normalized bone influences.
    vertices=[]
    faces=[]
    for i,(p,w,d,weights) in enumerate(rows):
        for j in range(n):
            a=2*pi*j/n-pi
            offset=relief[i][j]*m['head'] if relief else 0
            vertices.append((p+lateral*(sin(a)*w)+V((0,-cos(a)*d-offset,0)))*h)
            if i:
                k=i*n+j
                q=i*n+(j+1)%n
                faces.append((k-n,k,q,q-n))
    faces.extend([tuple(range(n)),tuple(range(len(vertices)-1,len(vertices)-n-1,-1))])
    mesh=b.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    obj=b.data.objects.new(name,mesh)
    b.context.scene.collection.objects.link(obj)
    mesh.materials.append(materials[material])
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    for poly in mesh.polygons:poly.use_smooth=True
    if tile:
        uv=mesh.uv_layers.new()
        x,y,width,height=tile
        for poly in mesh.polygons:
            seam=len(poly.vertices)==4 and max(i%n for i in poly.vertices)-min(i%n for i in poly.vertices)>1
            for loop in poly.loop_indices:
                i,j=divmod(mesh.loops[loop].vertex_index,n)
                u=1 if seam and j==0 else j/n
                v=(1-rows[i][0].z-tile_start)/(tile_end-tile_start)
                uv.data[loop].uv=((x+2+u*(width-4))/1536,1-(y+2+max(0,min(1,v))*(height-4))/1536)
    for i,row in enumerate(rows):
        for bone,weight in row[3].items():
            if weight>0:
                group=obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
                group.add(list(range(i*n,(i+1)*n)),weight,'REPLACE')
    obj.parent=rig
    obj.modifiers.new('Skin','ARMATURE').object=rig
    return obj

def oval(name,p,radii,bone,color):
    x,y,z=radii
    rows=[]
    for i in range(15):
        a=(i/14-.5)*3.08
        rows.append((p+V((0,0,-z*sin(a))),x*cos(a),y*cos(a),{bone:1}))
    return loft(name,rows,color,20)

tile_start,tile_end=0,C
skull=[]
for i,r in enumerate(fit['surface']['outline']):
    t=i/80
    skull.append((pos(0,-.006*t*t,C*t),r*m['head']*.5,r*m['headDepth']*.5,{'head':1}))
head=loft('Portrait',skull,'atlas',96,tile=(0,0,1024,768),relief=fit['surface']['relief'])
stage('Preparing eyelids, eyes, speech anatomy and facial expressions')
expression.build(head,h,C,m,oval,pos)
oval('Neck',pos(0,.003,(S+C)/2),(.033,.036,(S-C)/2+.028),'neck','skin')
for sign in (-1,1):
    oval('Ear',pos(sign*m['head']*.486,.001,C*.59),(.008,.01,.017),'head','skin')
if style['hair']!='none':
    # A conforming cap keeps the forehead clear while covering the back of the skull.
    cap=[]
    for i,(p,w,d,_) in enumerate(skull[:43]):
        a=i/42
        shift=m['headDepth']*.28*a*a
        cap.append((p+V((0,shift,.002)),w*(1.04-.16*a**4),d*1.035-shift,{'head':1}))
    loft('Hair',cap,'hair',64)
    if style['hair']=='long':
        oval('Back hair',pos(0,.045,S*.76),(m['head']*.59,.029,S*.64),'head','hair')
if style['accessory']=='glasses':
    for sign in (-1,1):
        for j in range(24):
            a=2*pi*j/24
            oval('Rim',pos(sign*.023+.019*cos(a),-m['headDepth']*.52,C*.46+.012*sin(a)),(.003,.0016,.0024),'head','frames')
    oval('Bridge',pos(0,-m['headDepth']*.532,C*.45),(.008,.002,.002),'head','frames')

tile_start,tile_end=S-.046,H-.022
torso=[]
for t,w,d in [(tile_start,.077,.078),(S-.035,.15,.092),(S-.017,m['shoulderWidth']*1.04,.114),
    (S+.012,m['shoulderWidth']*1.09,.127),(S+.063,m['chest'],m['chestDepth']),
    (S+.106,m['chest']*.986,m['chestDepth']),(H-.127,m['waist'],m['waistDepth']),
    (H-.068,m['hips']*.978,m['hipDepth']),(tile_end,m['hips']*1.054,m['hipDepth']*1.08)]:
    if t<mid-.03:weights=blend('chest','upperSpine',(t-S-.03)/.07)
    elif t<H-.10:weights=blend('upperSpine','spine',(t-mid+.03)/.065)
    else:weights=blend('spine','hips',(t-H+.10)/.065)
    torso.append((pos(0,0,t),w/2,d/2,weights))
loft('Top',torso,'atlas',48,tile=(0,768,1024,768))
oval('Pelvis',pos(0,0,H-.014),(m['hips']*.49,m['hipDepth']*.41,.059),'hips','pants')

for side,sign,leg,arm,axis in limbs:
    upper,lower,hand=[side+n for n in ('Arm','Forearm','Hand')]
    lateral=V((.704,0,sign*.71)).normalized()
    rows=[]
    for f,r in [(-.083,.009),(-.05,.03),(0,.042),(.135,.041),(.26,.037),(.36,.036),
                (.42,.029),(.49,.025),(.535,.024),(.577,.025),(.65,.029),(.76,.026),(.92,.018),(1,.016),(1.023,.016)]:
        weights=blend(upper,lower,(f-.45)/.17) if f<.88 else blend(lower,hand,(f-.92)/.1)
        if f<.14:weights=blend(side+'Clavicle',upper,(f+.09)/.23)
        for name in (upper,lower):
            if name in weights:
                fraction=max(0,min(1,(f-(0 if name==upper else .54))/.44))
                amount=weights[name]*fraction*.68
                weights[name]-=amount
                weights[name+'Twist']=amount
        radius=r*(1+(m['armScale']-1)*max(0,1-abs(f-.58)*1.9))
        rows.append((arm[0]+axis*f*m['armLength'],radius,radius*.94,weights))
    split=5 if style['sleeves']=='short' else 12
    for name,strip,color in [('Sleeve',rows[:split+1],'shirt'),('Arm',rows[split:],'skin')]:
        section=loft(name,strip,color,lateral=lateral)
        expression.corrective(section,strip,arm[1],side+'ElbowVolume',h,.045)
        if name=='Sleeve':expression.corrective(section,strip,arm[0],side+'ShoulderVolume',h,.052)
    wrist=arm[2]
    loft('Palm',[(wrist+axis*t,w,d,{hand:1}) for t,w,d in
         [(-.005,.014,.012),(.011,.021,.014),(.035,.024,.012),(.052,.021,.009),(.056,.016,.006)]],'skin',24,lateral)
    for name,a,end,radius,names in digits[side]:
        parts=[]
        for t,w in [(0,.8),(.12,1),(.34,.94),(.43,1),(.51,.93),(.69,.87),(.76,.93),(.83,.86),(.93,.74),(.98,.48),(1,.12)]:
            weights=blend(hand,names[0],t/.12) if t<.16 else blend(names[0],names[1],(t-.34)/.18) if t<.6 else blend(names[1],names[2],(t-.69)/.14)
            parts.append((a.lerp(end,t),radius*w,.84*radius*w,weights))
        loft('Thumb' if name=='thumb' else 'Finger',parts,'skin',14,lateral)
    thigh,shin,foot=[side+n for n in ('Thigh','Shin','Foot')]
    tile_start,tile_end=H-.042,A
    rows=[]
    for t,r,d in [(tile_start,.043,.046),(H,.05,.061),(H+.052,.049,.06),((H+K)/2,.044,.05),
            (K-.044,.036,.04),(K-.022,.034,.038),(K,.033,.036),(K+.022,.031,.036),
            ((K+A)/2,.035,.042),(A-.026,.025,.029),(A,.023,.026),(.978,.023,.025)]:
        p=leg[0].lerp(leg[1],(t-H)/(K-H)) if t<K else leg[1].lerp(leg[2],(t-K)/(A-K))
        weights=blend(thigh,shin,(t-K+.039)/.078) if t<=K+.05 else blend(shin,foot,(t-A+.025)/.052)
        scale=1+(m['legScale']-1)*max(0,1-abs(t-K-.03)*5)
        rows.append((p,r*scale,d*scale,weights))
    split=4 if style['hem']=='short' else 10
    pants=loft('Trousers',rows[:split+1],'atlas',tile=(1024,0 if sign==1 else 768,512,768))
    calf=loft('Leg',rows[split:],'skin')
    expression.corrective(pants,rows[:split+1],leg[1],side+'KneeVolume',h,.05)
    expression.corrective(calf,rows[split:],leg[1],side+'KneeVolume',h,.05)
    loft('Shoe',[(pos(leg[2].x,y,t),w,d,{foot:1}) for t,y,w,d in
        [(min(A,.95),0,.024,.027),(.962,-.012,.031,.05),(.978,-.034,.035,.076),
         (.993,-.034,.035,.078),(1,-.034,.034,.076)]],'shoe')

stage('Checking the exported character and testing joint deformation')
expected=sum(o.type=='MESH' for o in b.context.scene.objects)
b.ops.export_scene.gltf(filepath=job['output'],export_format='GLB',export_animations=False,export_morph_normal=False)
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.import_scene.gltf(filepath=job['output'])
rig=next(obj for obj in b.context.scene.objects if obj.type=='ARMATURE')
# Blender adds a separate display shape for the bones on import.
objects=[obj for obj in b.context.scene.objects if obj.type=='MESH' and obj.find_armature()==rig]
require(len(objects)==expected,'Part of the character was detached during export.')
require(all(abs(k.value)<.00001 for obj in objects if obj.data.shape_keys for k in list(obj.data.shape_keys.key_blocks)[1:]),
        'The exported character must start in a neutral pose.')
travel={}
for obj in objects:
    if not obj.data.shape_keys:continue
    for key in list(obj.data.shape_keys.key_blocks)[1:]:
        distance=max((p.co-v.co).length for p,v in zip(key.data,obj.data.vertices))
        require(isfinite(distance),'A deformation target contains invalid coordinates.')
        travel[key.name]=max(distance,travel.get(key.name,0))
require(all(v>1e-7 for v in travel.values()),'An exported expression or bend correction has no movement.')
require(all(travel.get(name,0)>1e-6 for name in ('eyeBlinkLeft','eyeBlinkRight','jawOpen','tongueOut','mouthSmileLeft','mouthSmileRight')),
        'Some expression targets did not survive export.')
bad=0
for obj in objects:
    for v in obj.data.vertices:
        total=sum(g.weight for g in v.groups if obj.vertex_groups[g.group].name in rig.data.bones)
        bad+=abs(total-1)>.005
require(not bad,'Could not normalize all bone weights. Check the selected proportions.')
def positions():
    b.context.view_layer.update()
    graph=b.context.evaluated_depsgraph_get()
    return [obj.matrix_world@v.co for obj in objects for v in obj.evaluated_get(graph).data.vertices]
rest=positions()
def thickness(prefix):
    depths=[]
    for obj in objects:
        if obj.name.split('.')[0]!=prefix:continue
        ys=[(obj.matrix_world@v.co).y for v in obj.data.vertices]
        depths.append(max(ys)-min(ys))
    return min(depths,default=0)
depths={key:round(thickness(key),5) for key in ['Palm','Arm','Sleeve','Finger','Portrait']}
require(depths['Palm']>.018*h and depths['Arm']>.018*h and depths['Finger']>.005*h and depths['Portrait']>.05*h,
        'Character has insufficient depth. Check the hand and head proportions.')
tests={}
fingers={}
warnings=[]
for side,sign in [('left',1),('right',-1)]:
    for digit in ('Thumb','Index','Middle','Ring','Pinky'):
        name=side+digit
        bones=[rig.pose.bones[name+str(i)] for i in range(1,4)]
        for bone in bones:
            bone.rotation_mode='XYZ'
            bone.rotation_euler.x=radians(30)
        distances=[(v-w).length for v,w in zip(rest,positions())]
        for bone in bones:bone.rotation_euler.x=0
        require(max(distances)>.004*h and max((d for v,d in zip(rest,distances) if v.x*sign<0),default=0)<.0001,
                'Finger bend test failed. Check the hand proportions.')
        fingers[name]=round(max(distances),5)
    for part in ('Forearm','Shin','Arm'):
        name=side+part
        bone=rig.pose.bones[name]
        bone.rotation_mode='XYZ'
        bone.rotation_euler.x=radians(55)
        current=positions()
        bone.rotation_euler.x=0
        moving=[(v-w).length for v,w in zip(rest,current)]
        peak=max(moving)
        opposite=max((d for v,d in zip(rest,moving) if v.x*sign<-.05*h),default=0)
        require(isfinite(peak) and peak>.04*h and opposite<.005*h,'One limb failed its isolated bend test. Check body guides.')
        tests[name]=round(peak,4)
require(all(isfinite(x) for v in rest for x in v),'Invalid geometry. Check the selected proportions.')
print('HUB_RESULT '+json.dumps(dict(vertices=len(rest),unweighted=bad,bends=tests,fingerTests=fingers,targetTravel={k:round(v,6) for k,v in travel.items()},depthMetres=depths,warnings=warnings)),flush=True)
