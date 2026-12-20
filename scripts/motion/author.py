"""Run in background Blender on a disposable input copy. See docs/motion-authoring.md."""
import bpy, math, sys, json
from pathlib import Path
from mathutils import Vector, Quaternion, Matrix

def ik(a,b,c,start,end,pole):
    l,m=(a-b).length,(b-c).length
    u=end-start
    if min(l,m,u.length)<1e-5:
        raise ValueError("Check segment lengths and target distance")
    d=min(l+m-.00001,max(abs(l-m)+.00001,u.length))
    u.normalize()
    bend=pole-u*pole.dot(u)
    if bend.length<1e-5:
        raise ValueError("Choose a bend direction away from the target axis")
    t=(l*l-m*m+d*d)/(2*d)
    return start+t*u+math.sqrt(max(0,l*l-t*t))*bend.normalized(),start+d*u

def sample(keys,t):
    # Shape-preserving cubic interpolation. Holds and reversals have zero tangent.
    i=min(len(keys)-2,max(j for j,k in enumerate(keys) if k[0]<=t))
    p,q=keys[i:i+2]
    a,b=keys[max(0,i-1)],keys[min(len(keys)-1,i+2)]
    h=q[0]-p[0]
    u=min(1,(t-p[0])/h)
    def tangent(x,y,z):
        l=(y[1]-x[1])/(y[0]-x[0]) if x!=y else 0
        r=(z[1]-y[1])/(z[0]-y[0]) if y!=z else 0
        return 2*l*r/(l+r) if l*r>0 else 0
    result=[]
    for k in range(1,len(p)):
        A,P,Q,B=[(v[0],v[k]) for v in (a,p,q,b)]
        result.append(p[k]+(q[k]-p[k])*u*u*(3-2*u)+h*u*(1-u)*((1-u)*tangent(A,P,Q)-u*tangent(P,Q,B)))
    return result

def bake(plan):
    rig=bpy.data.objects[plan['rig']]
    if rig.type!='ARMATURE' or rig.library or rig.name not in bpy.context.scene.objects:
        raise ValueError("Use a local armature in the active scene")
    bones=plan['bones']
    points={k:rig.data.bones[v].head_local.copy() for k,v in bones.items()}
    mid=(points['hip.L']+points['hip.R'])/2
    if rig.data.bones[bones['root']].parent:
        raise ValueError("Map root to a parentless bone")
    keys=plan['keys']
    if len(keys)<2 or keys[0][0]!=0 or any(len(k)!=20 or not all(map(math.isfinite,k)) for k in keys) or any(b[0]<=a[0] for a,b in zip(keys,keys[1:])):
        raise ValueError("Supply ascending 20-number rows starting at zero")
    fps=plan.get('fps',24)
    if type(fps) is not int or not 1<=fps<=120 or not 1<=round(keys[-1][0]*fps)<=100000:
        raise ValueError("Use 1 to 120 fps and 2 to 100001 frames")
    sc=bpy.context.scene
    sc.render.fps,sc.render.fps_base=fps,1
    sc.frame_start,sc.frame_end=1,1+round(keys[-1][0]*fps)
    ad=rig.animation_data_create()
    if ad.action: ad.action.use_fake_user=True
    ad.action=None
    ad.use_nla=False
    for pb in rig.pose.bones:
        pb.matrix_basis=Matrix.Identity(4)
    def rotation(axis,angle):
        return Quaternion(Vector(axis),math.radians(angle))
    X=lambda a:rotation((1,0,0),a)
    Z=lambda a:rotation((0,0,1),a)
    worst=0
    for f in range(1,sc.frame_end+1):
        v=sample(keys,(f-1)/fps)
        hip=Vector(v[:3])
        yaw,lean,turn,nod=v[3:7]
        heading=Z(yaw)
        torso=heading@X(lean)
        D={bones['root']:heading,bones['spine']:torso,bones['neck']:Z(yaw+turn)@X(nod)}
        for i,s in enumerate(['.L','.R']):
            j=1-2*i
            def p(n):return points[n+s]
            def limb(names,start,target,pole):
                a,b,c=names
                joint,end=ik(p(a),p(b),p(c),start,target,heading@Vector(pole))
                for first,last,direction in [(a,b,joint-start),(b,c,end-joint)]:
                    D[bones[first+s]]=heading@(p(last)-p(first)).rotation_difference(heading.inverted()@direction)
                return (target-end).length
            start=hip+heading@(p('hip')-mid)
            offset=7+6*i
            foot=Vector(v[offset:offset+3])
            wrist=Vector(v[offset+3:offset+6])
            worst=max(worst,limb(('hip','knee','ankle'),start,foot,(.15*j,-1,0)))
            D[bones['ankle'+s]]=heading
            shoulder=hip+heading@(points['spine']-mid)+torso@(p('shoulder')-points['spine'])
            worst=max(worst,limb(('shoulder','elbow','wrist'),shoulder,wrist,(j*.4,1,-.6)))
            D[bones['wrist'+s]]=heading@(p('hand')-p('wrist')).rotation_difference(Vector((-.08*j,-.35,-1)))
        inherited={}
        for bone in rig.data.bones:
            n=bone.name
            parent=inherited.get(bone.parent.name,Quaternion()) if bone.parent else Quaternion()
            inherited[n]=D.get(n,parent)
            if n not in D: continue
            q=bone.matrix_local.to_quaternion()
            value=q.inverted()@parent.inverted()@D[n]@q
            pb=rig.pose.bones[n]
            pb.rotation_mode='QUATERNION'
            if value.dot(pb.rotation_quaternion)<0:value.negate()
            pb.rotation_quaternion=value
            pb.keyframe_insert('rotation_quaternion',frame=f)
        root=rig.pose.bones[bones['root']]
        root.location=root.bone.matrix_local.to_quaternion().inverted()@(hip+heading@(points['root']-mid)-points['root'])
        root.keyframe_insert('location',frame=f)
    ad.action.name=plan.get('name','Directed action')
    sc.frame_set(1)
    print('Baked frames',sc.frame_end,'Maximum requested reach shortfall',round(worst,5))

if __name__=='__main__':
    source,out=sys.argv[sys.argv.index('--')+1:]
    if Path(out).exists() or not out.endswith('.blend'):
        raise ValueError("Choose a new .blend destination")
    bake(json.loads(Path(source).read_text(encoding='utf-8-sig')))
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(out).resolve()),relative_remap=True)
