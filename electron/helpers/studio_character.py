"""Isolated character creation, guided biped fitting and exported skin checks."""
import bpy, bmesh, sys, json, math, pathlib
from mathutils import Vector

job = json.loads(pathlib.Path(sys.argv[-1]).read_text(encoding='utf8'))
p = job['settings']
report = {'warnings': []}


def stage(message):
    print('HUB_STAGE '+message, flush=True)


def require(condition, message):
    if not condition:
        print('HUB_ERROR '+message,flush=True)
        raise ValueError(message)


def select(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def material(name, color):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    def linear(value):
        return value/12.92 if value<=.04045 else ((value+.055)/1.055)**2.4
    shader.inputs['Base Color'].default_value = [linear(int(color[i:i+2],16)/255) for i in (1,3,5)]+[1]
    shader.inputs['Roughness'].default_value = p['roughness']
    return mat


def template():
    import addon_utils
    stage('Loading MPFB')
    require(addon_utils.enable('bl_ext.blender_org.mpfb', default_set=True), 'Check the MPFB installation')
    from bl_ext.blender_org.mpfb.services.humanservice import HumanService
    from bl_ext.blender_org.mpfb.services.targetservice import TargetService
    macros = TargetService.get_default_macro_info_dict()
    for key in ('height','weight','muscle','gender','proportions'):
        macros[key] = p[key]
    stage('Building the character and fitting the MPFB skeleton')
    body = HumanService.create_human(macro_detail_dict=macros)
    HumanService.add_builtin_rig(body,'mixamo')
    rig = body.find_armature()
    require(rig, 'MPFB could not attach the Mixamo skeleton')
    select(body)
    rig.select_set(True)
    # Bake MPFB helper masks and shape keys before tailoring the visible surface.
    intermediate = str(pathlib.Path(job['output']).with_name('base.glb'))
    bpy.ops.export_scene.gltf(filepath=intermediate,use_selection=True,export_apply=True,
                              export_animations=False,export_materials='NONE')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    bpy.ops.import_scene.gltf(filepath=intermediate)
    body = next(o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature())
    body.data.materials.clear()
    body.data.materials.append(material('Base',p['skin']))
    stage('Tailoring fitted clothing')
    # Replace covered faces with a raised fitted surface. Keep skin weights and
    # seam vertices shared so motion cannot expose an intersecting body layer.
    for key in ('top','bottom','boots'):
        body.data.materials.append(material(key,p[key]))
    rig = body.find_armature()
    def height(name):
        return (rig.matrix_world @ rig.data.bones['mixamorig:'+name].head_local).z
    waist, knee, ankle = height('Hips'),height('LeftLeg'),height('LeftFoot')
    neck = height('Neck')
    names = {g.index:g.name.lower() for g in body.vertex_groups}
    slots = []
    for v in body.data.vertices:
        group = max(v.groups,key=lambda g:g.weight,default=None)
        name = names[group.group] if group else ''
        z = (body.matrix_world @ v.co).z
        if 'hand' in name or 'head' in name or 'neck' in name:
            slot = 0
        elif 'arm' in name or 'shoulder' in name:
            slot = 0 if p['outfit']=='short' and 'forearm' in name else 1
        elif z > neck:
            slot = 0
        elif z > waist:
            slot = 1
        elif z < ankle*1.55:
            slot = 3
        elif z < knee and p['outfit']=='short':
            slot = 0
        else:
            slot = 2
        slots.append(slot)
    for face in body.data.polygons:
        face.material_index = max(range(4),key=lambda k:sum(slots[i]==k for i in face.vertices))
    normals = [v.normal.copy() for v in body.data.vertices]
    for v,slot in zip(body.data.vertices,slots):
        if slot:
            v.co += normals[v.index]*(.008 if slot!=3 else .013)/max(.001,body.matrix_world.to_scale().z)
    body.data.update()
    report['outfit'] = p['outfit']
    return body


def topology(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    crossings = sum(min(v.co.x for v in e.verts)<0<=max(v.co.x for v in e.verts)
                    and max(v.co.z for v in e.verts)<.7 for e in bm.edges)
    bad = sum(not e.is_manifold for e in bm.edges)
    unseen = set(bm.verts)
    parts = 0
    while unseen:
        parts += 1
        stack = [unseen.pop()]
        while stack:
            v = stack.pop()
            for e in v.link_edges:
                other = e.other_vert(v)
                if other in unseen:
                    stack.append(other)
                    unseen.remove(other)
    bm.free()
    return dict(crossings=crossings,nonManifold=bad,components=parts,vertices=len(obj.data.vertices))


def prepare():
    stage('Checking static humanoid geometry')
    bpy.ops.import_scene.gltf(filepath=job['source'])
    meshes = [o for o in bpy.context.scene.objects if o.type=='MESH']
    require(meshes and sum(len(o.data.vertices) for o in meshes)<=200000 and
            not any(o.data.shape_keys for o in meshes),'Use a static mesh under 200,000 vertices without morphs')
    select(meshes[0])
    for o in meshes:
        o.select_set(True)
        o.data = o.data.copy()
        m = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = m
    if len(meshes)>1:
        bpy.ops.object.join()
    obj = meshes[0]
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    vs = obj.data.vertices
    def bounds():
        return [Vector(fn(v.co[i] for v in vs) for i in range(3)) for fn in (min,max)]
    lo,hi = bounds()
    yaw = p['yaw']
    if yaw=='auto':
        yaw = 90 if (hi-lo).y>(hi-lo).x else 0
    report['yaw'] = yaw
    center = (lo+hi)/2
    center.z = lo.z
    require(hi.z-lo.z>.0001,'Choose an upright mesh')
    from mathutils import Matrix
    rotate = Matrix.Rotation(math.radians(yaw),3,'Z')
    for v in vs:
        v.co = rotate @ ((v.co-center)*(2/(hi.z-lo.z)))
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.00001)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate()
    obj.data.update()
    report['before'] = topology(obj)
    if p['gap']>0:
        require(p['confirmRepair'] and report['before']['crossings'] and not report['before']['nonManifold'],
                'Foot separation requires confirmation and a closed mesh with a lower bridge')
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        cut = [v for v in bm.verts if v.co.z<p['cutHeight'] and abs(v.co.x)<p['gap']]
        require(0<len(cut)<len(bm.verts)*.05,'Adjust the gap or repair this mesh manually')
        bmesh.ops.delete(bm,geom=cut,context='VERTS')
        bmesh.ops.holes_fill(bm,edges=[e for e in bm.edges if e.is_boundary])
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()
    report['after'] = t = topology(obj)
    if p['gap']:
        require(not t['nonManifold'] and not t['crossings'] and t['components']==report['before']['components'],
                'Separation did not yield a closed, connected repair')
    if t['crossings']: report['warnings'].append('Geometry crosses between the lower legs. Inspect for fused feet.')
    if t['nonManifold']: report['warnings'].append('Open or non-manifold edges may affect weights.')
    if t['components']>1: report['warnings'].append('Separate mesh islands may move independently.')
    points = [v.co.copy() for v in obj.data.vertices]
    arm = max(abs(v.x) for v in points)
    arms = [v for v in points if abs(v.x)>.65*arm]
    legs = [v for v in points if .35<v.z<.6]
    require(arms and legs and .39<arm<1.65,'Use an upright A or T pose with both arms extended')
    def depth(group):
        return (max(v.y for v in group)+min(v.y for v in group))/2
    marks = dict(shoulder=sum(v.z for v in arms)/len(arms),hip=.94,knee=.5,ankle=.11,
                 leg=max(abs(v.x) for v in legs)*.55,armDepth=depth(arms),legDepth=depth(legs),
                 shoulderX=.17*arm,elbow=.51*arm,wrist=.84*arm)
    # Estimate downward slope from the outer arm, excluding torso and fingertips.
    samples=[v for v in points if .43*arm<abs(v.x)<.9*arm and v.z>.78]
    def height_at(x):
        near=[v.z for v in samples if abs(abs(v.x)-x*arm)<.09*arm]
        return (max(near)+min(near))/2 if near else marks['shoulder']
    slope=(height_at(.48)-height_at(.81)) / (.33*arm)
    angled=p.get('pose')=='A' or (p.get('pose','auto')=='auto' and slope>.28)
    report['pose']='A' if angled else 'T'
    if angled:
        shoulder=max(1.34,min(1.8,height_at(.48)+max(.3,slope)*.31*arm))
        marks.update(shoulder=shoulder,elbowZ=height_at(.51),wristZ=height_at(.84))
    marks.update(p['marks'])
    report['marks'] = marks
    # Coordinates are measured on the normalized two-meter rest mesh.
    elbow=marks.get('elbowZ',marks['shoulder'])
    wrist=marks.get('wristZ',marks['shoulder'])
    require(.6<=wrist<=elbow+.08 and .85<=elbow<=marks['shoulder']+.08 and wrist<=marks['shoulder']+.08,
            'Keep wrists and elbows along the extended arms, level or sloping down from the shoulders.')
    for side in (-1,1):
        for key,height in [('elbow',elbow),('wrist',wrist)]:
            center=Vector((side*marks[key],marks['armDepth'],height))
            require(min((v-center).length for v in points)<.19,
                    'Place each elbow and wrist near the arm surface. Check height, depth and orientation.')
    # Sparse frontal projection for placing landmarks without loading the GLB in the renderer.
    if job['action']=='analyze':
        report['front'] = [[round(v.x,3),round(v.z,3)] for v in points[::max(1,math.ceil(len(points)/1800))]]
    if job['action']=='analyze': return obj
    require(0<marks['ankle']<marks['knee']<marks['hip']<marks['shoulder']<1.96 and
            0<marks['shoulderX']<marks['elbow']<marks['wrist']<arm and 0<marks['leg']<arm,
            'Check landmark order and rest orientation')
    stage('Binding the fitted skeleton with automatic weights')
    bpy.ops.object.armature_add(enter_editmode=True)
    rig = bpy.context.object
    bones = rig.data.edit_bones
    bones.remove(bones[0])
    def bone(name,a,b,parent=None):
        j = bones.new(name)
        j.head,j.tail = a,b
        if parent: j.parent = bones[parent]
    spine = marks['hip']+.4*(marks['shoulder']-marks['hip'])
    neck = marks['shoulder']+.2*(2-marks['shoulder'])
    bone('hips',(0,0,marks['hip']),(0,0,spine))
    bone('spine',(0,0,spine),(0,0,neck),'hips')
    bone('head',(0,0,neck),(0,0,2),'spine')
    for side,s in [('left',1),('right',-1)]:
        a = lambda x:(s*marks[x],marks['armDepth'],marks.get(x+'Z',marks['shoulder']))
        b = lambda z:(s*marks['leg'],marks['legDepth'],marks[z])
        bone(side+'Arm',a('shoulderX'),a('elbow'),'spine')
        bone(side+'Forearm',a('elbow'),a('wrist'),side+'Arm')
        bone(side+'Hand',a('wrist'),(s*arm,marks['armDepth'],marks.get('wristZ',marks['shoulder'])),side+'Forearm')
        bone(side+'Thigh',b('hip'),b('knee'),'hips')
        bone(side+'Shin',b('knee'),b('ankle'),side+'Thigh')
        bone(side+'Foot',b('ankle'),(s*marks['leg'],marks['legDepth']-.14,.06),side+'Shin')
    bpy.ops.object.mode_set(mode='OBJECT')
    select(rig)
    obj.select_set(True)
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    return obj

def validate():
    stage('Testing the exported skin and both sides of the rig')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    bpy.ops.import_scene.gltf(filepath=job['output'])
    obj = next(o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature())
    rig = obj.find_armature()
    relevant = {g.index for g in obj.vertex_groups if g.name in rig.data.bones}
    report['unweighted'] = sum(not any(g.group in relevant and g.weight>.00001 for g in v.groups)
                               for v in obj.data.vertices)
    def points():
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return [ev.matrix_world@v.co for v in ev.data.vertices]
    rest = points()
    h = max(v.z for v in rest)
    w = max(v.x for v in rest)
    report['materials'] = [m.name for m in obj.data.materials if m]
    report.update(height=h,joints=len(rig.data.bones),tests={})
    for side,s in [('left',1),('right',-1)]:
        for arm in (True,False):
            name = side+('Forearm' if arm else 'Shin')
            key = 'mixamorig:'+side.title()+('ForeArm' if arm else 'Leg') if job['action']=='character' else name
            j = rig.pose.bones[key]
            j.rotation_mode = 'XYZ'
            j.rotation_euler.x = math.radians(60)
            bpy.context.view_layer.update()
            delta = [(a-b).length for a,b in zip(rest,points())]
            j.rotation_euler.x = 0
            bpy.context.view_layer.update()
            def peak(sign):
                return max((d for d,v in zip(delta,rest) if
                            (sign*v.x>.85*w if arm else sign*v.x>0 and v.z<h*.2)),default=0)
            driven,opposite = peak(s),peak(-s)
            report['tests'][name] = dict(driven=driven,opposite=opposite)
            if driven<.05 or opposite>.005:
                report['warnings'].append(name+' failed the isolated bend test.')
    if report['unweighted']: report['warnings'].append('Some vertices have no skin weights.')
    report['passed'] = not report['warnings']


bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
body = template() if job['action']=='character' else prepare()
if job['action']!='analyze':
    select(body)
    body.find_armature().select_set(True)
    bpy.ops.export_scene.gltf(filepath=job['output'],use_selection=True,export_animations=False)
    validate()
print('HUB_RESULT '+json.dumps(report,allow_nan=False),flush=True)
