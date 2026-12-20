"""Exploratory T-pose fitter. Input names refer only to disposable study fixtures."""
import bpy, sys, pathlib, time, json, math
from mathutils import Vector
out=pathlib.Path(sys.argv[sys.argv.index('--')+1])
for name in ('toy','inferred','dense','separated','template'):
    path=out/('dense.glb' if name=='separated' else name+'.glb')
    if not path.exists(): continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    obj=next(o for o in bpy.context.scene.objects if o.type=='MESH')
    start=time.perf_counter()
    def select(o):
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active=o
        o.select_set(True)
    if name!='template':
        select(obj)
        bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
        bpy.context.view_layer.update()
        span=lambda i:max(v.co[i] for v in obj.data.vertices)-min(v.co[i] for v in obj.data.vertices)
        print('SPAN',name,span(0),span(1),span(2),flush=True)
        if span(1)>span(0):
            for v in obj.data.vertices:
                v.co.x,v.co.y=-v.co.y,v.co.x
        bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.remove_doubles(threshold=.00001)
        bpy.ops.object.mode_set(mode='OBJECT')
        obj.data.validate()
        obj.data.update()
        lo,hi=[Vector(fn(v.co[i] for v in obj.data.vertices) for i in range(3)) for fn in (min,max)]
        center=(hi+lo)/2
        center.z=lo.z
        for v in obj.data.vertices: v.co=(v.co-center)*2/(hi.z-lo.z)
        if name=='separated':
            # Controlled ablation only. The original toy has a known empty gap here.
            import bmesh
            bm=bmesh.new()
            bm.from_mesh(obj.data)
            gap=[v for v in bm.verts if v.co.z<.28 and abs(v.co.x)<.016]
            bmesh.ops.delete(bm,geom=gap,context='VERTS')
            bmesh.ops.holes_fill(bm,edges=[e for e in bm.edges if e.is_boundary])
            bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
            assert all(e.is_manifold for e in bm.edges)
            bm.to_mesh(obj.data)
            bm.free()
            obj.data.update()
        bpy.ops.object.armature_add(enter_editmode=True)
        rig=bpy.context.object
        bones=rig.data.edit_bones
        bones.remove(bones[0])
        def bone(n,a,b,p=None):
            j=bones.new(n)
            j.head=a
            j.tail=b
            if p: j.parent=bones[p]
        bone('hips',(0,0,.94),(0,0,1.15))
        bone('spine',(0,0,1.15),(0,0,1.56),'hips')
        bone('head',(0,0,1.56),(0,0,1.97),'spine')
        vs=[v.co.copy() for v in obj.data.vertices]
        arm=max(abs(v.x) for v in vs)
        shoulder=sum(v.z for v in vs if abs(v.x)>.65*arm)/sum(abs(v.x)>.65*arm for v in vs)
        def depth(region):
            group=[v.y for v in vs if region(v)]
            return (max(group)+min(group))/2
        arm_y=depth(lambda v:abs(v.x)>.6*arm)
        leg_y=depth(lambda v:.35<v.z<.6)
        leg=max(abs(v.x) for v in vs if .35<v.z<.6)*.55
        for side,s in [('left',1),('right',-1)]:
            a=lambda u:(s*u*arm,arm_y,shoulder)
            b=lambda z:(s*leg,leg_y,z)
            bone(side+'Arm',a(.17),a(.51),'spine')
            bone(side+'Forearm',a(.51),a(.84),side+'Arm')
            bone(side+'Hand',a(.84),a(.98),side+'Forearm')
            bone(side+'Thigh',b(.94),b(.5),'hips')
            bone(side+'Shin',b(.5),b(.11),side+'Thigh')
            bone(side+'Foot',b(.11),(s*leg,leg_y-.14,.06),side+'Shin')
        bpy.ops.object.mode_set(mode='OBJECT')
        select(rig)
        obj.select_set(True)
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')
        bpy.ops.export_scene.gltf(filepath=str(out/(name+'-bound.glb')),export_animations=False)
    else:
        rig=obj.find_armature()
    elapsed=time.perf_counter()-start
    relevant={g.index for g in obj.vertex_groups if g.name in rig.data.bones}
    missing=sum(not any(g.group in relevant and g.weight>.00001 for g in v.groups) for v in obj.data.vertices)
    def points():
        ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return [ev.matrix_world@v.co for v in ev.data.vertices]
    rest=points()
    prefix='mixamorig:' if name=='template' else ''
    key=prefix+'LeftForeArm' if prefix else 'leftForearm'
    def move(b):
        j=rig.pose.bones[b]
        j.rotation_mode='XYZ'
        j.rotation_euler.x=math.radians(60)
        bpy.context.view_layer.update()
        result=points()
        j.rotation_euler.x=0
        bpy.context.view_layer.update()
        return [(a-b).length for a,b in zip(rest,result)]
    arm_delta=move(key)
    leg_delta=move(prefix+'LeftLeg' if prefix else 'leftShin')
    h=max(v.z for v in rest)
    width=max(v.x for v in rest)
    def peak(delta,condition):
        return round(max((d for d,v in zip(delta,rest) if condition(v)),default=0),5)
    crossing=sum(1 for edge in obj.data.edges if 0<rest[edge.vertices[0]].z<.35*h and
        min(rest[i].x for i in edge.vertices)<0<=max(rest[i].x for i in edge.vertices))
    print('BIND',json.dumps(dict(name=name,seconds=round(elapsed,3),vertices=len(rest),unweighted=missing,
        arm=peak(arm_delta,lambda v:v.x>.85*width),other_arm=peak(arm_delta,lambda v:v.x<-.85*width),
        leg=peak(leg_delta,lambda v:v.x>0 and v.z<h*.2),other_leg=peak(leg_delta,lambda v:v.x<0 and v.z<h*.2),
        lower_midline_edges=crossing)),flush=True)
