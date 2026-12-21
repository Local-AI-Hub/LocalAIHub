"""Offline, bounded Bullet and cloth bakes for Studio. No input scene scripts."""
import bpy, json, math, sys
from mathutils import Vector, Quaternion
from pathlib import Path

root=Path(sys.argv[-1])
job=json.loads((root/'input.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.fps=job['fps']
scene.frame_start=1
scene.frame_end=n=job['count']
scene.gravity.z=-job['gravity']
cloth=job['task']=='cloth'
active={}
def keys(obj,poses):
    obj.rotation_mode='QUATERNION'
    prev=None
    for i,(p,q) in enumerate(poses,1):
        obj.location=p
        rot=Quaternion((q[3],*q[:3]))
        if prev and rot.dot(prev)<0:rot.negate()
        obj.rotation_quaternion=rot
        prev=rot
        if len(poses)>1:
            for prop in ('location','rotation_quaternion'):obj.keyframe_insert(data_path=prop,frame=i)
for body in job['bodies']:
    typ=body['type']
    if body.get('landscape'):
        grid=body['landscape']
        k=grid['n']
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=k,y_subdivisions=k,size=4)
        for v in bpy.context.object.data.vertices:
            i,j=[round((t+2)*k/4) for t in (v.co.y,v.co.x)]
            v.co.z=grid['heights'][i*(k+1)+j]
    elif typ=='sphere':bpy.ops.mesh.primitive_uv_sphere_add(radius=.5,segments=20,ring_count=12)
    elif typ=='cylinder':bpy.ops.mesh.primitive_cylinder_add(radius=.5,depth=1)
    else:bpy.ops.mesh.primitive_cube_add(size=1)
    obj=bpy.context.object
    obj.scale=body['size']
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    keys(obj,body['poses'])
    if cloth:
        bpy.ops.object.modifier_add(type='COLLISION')
        obj.collision.thickness_outer=.012
        continue
    bpy.ops.rigidbody.object_add()
    r=obj.rigid_body
    r.type='ACTIVE' if body['dynamic'] else 'PASSIVE'
    r.kinematic=not body['dynamic'] and len(body['poses'])>1
    r.collision_shape='MESH' if body.get('landscape') else {'sphere':'SPHERE','cylinder':'CYLINDER'}.get(typ,'BOX')
    r.mass=body['mass']
    r.restitution=job['bounce']
    r.friction=job['friction']
    r.use_margin=True
    r.collision_margin=.002
    if body['dynamic']:active[body['id']]=obj
if not cloth:
    world=scene.rigidbody_world
    world.substeps_per_frame=job['quality']
    world.solver_iterations=20
    world.point_cache.frame_start=1
    world.point_cache.frame_end=n
    if job.get('joint'):
        j=job['joint']
        bpy.ops.object.empty_add(location=j['pivot'])
        empty=bpy.context.object
        empty.rotation_euler=Vector(j['axis']).to_track_quat('Z','Y').to_euler()
        bpy.ops.rigidbody.constraint_add()
        c=empty.rigid_body_constraint
        c.type=j['type']
        c.object1,c.object2=list(active.values())[:2]
        c.disable_collisions=True
        if c.type=='HINGE':
            c.use_limit_ang_z=True
            c.limit_ang_z_lower=math.radians(j['low'])
            c.limit_ang_z_upper=math.radians(j['high'])
    result={key:[] for key in active}
    for frame in range(1,n+1):
        scene.frame_set(frame)
        for key,obj in active.items():
            m=obj.matrix_world
            result[key].append([list(m.translation),list(m.to_quaternion())])
else:
    size=job['grid']
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=size,y_subdivisions=size,size=1)
    obj=bpy.context.object
    obj.scale=job['sheet']['size']
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    keys(obj,job['sheet']['poses'])
    mod=obj.modifiers.new('Drape','CLOTH')
    mod.settings.quality=job['quality']
    mod.settings.mass=job['mass']
    mod.settings.bending_stiffness=job['bending']
    mod.collision_settings.use_self_collision=job['self']
    mod.collision_settings.distance_min=.008
    mod.collision_settings.self_distance_min=.008
    mod.point_cache.frame_start=1
    mod.point_cache.frame_end=n
    if job['pin']!='none':
        pins=obj.vertex_groups.new(name='Pins')
        y=max(v.co.y for v in obj.data.vertices)
        x=max(v.co.x for v in obj.data.vertices)
        pins.add([v.index for v in obj.data.vertices if v.co.y>=y-.0001 and (job['pin']=='edge' or abs(v.co.x)>=x-.0001)],1,'REPLACE')
        mod.settings.vertex_group_mass=pins.name
    obj.data.calc_loop_triangles()
    result={'indices':[i for t in obj.data.loop_triangles for i in t.vertices],'frames':[]}
    for frame in range(1,n+1):
        scene.frame_set(frame)
        ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result['frames'].append([v for p in ev.data.vertices for v in ev.matrix_world@p.co])
(root/'result.json').write_text(json.dumps(result,allow_nan=False))

