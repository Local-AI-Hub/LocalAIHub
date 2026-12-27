"""Shape keys and fitted anatomy for Studio's regular 96-column head grid."""
import bmesh
from math import exp, sqrt
from mathutils import Vector

palette=dict(sclera=[223,215,208],iris=[77,58,46],pupil=[26,20,19],enamel=[214,206,190],
             oral=[55,14,21],tongue=[170,83,90],highlight=[251,248,247])

def key(obj,name):
    if not obj.data.shape_keys:obj.shape_key_add(name='Basis')
    shape=obj.shape_key_add(name=name,from_mix=False)
    shape.value=0
    return shape

def corrective(obj,rows,pivot,name,h,radius):
    if min((row[0]-pivot).length for row in rows)>radius:return
    shape=key(obj,name)
    for i,v in enumerate(shape.data):
        center=rows[i//28][0]
        v.co+=(v.co-center*h)*(.16*exp(-((center-pivot).length/radius)**2))

def shift(obj,name,delta):
    for v in key(obj,name).data:v.co+=delta

def build(head,h,C,m,oval,pos):
    mesh=head.data
    w=m['head']
    eye=round(m.get('eyeLine',.455)*80)
    mouth=round(m.get('mouthLine',.775)*80)
    # Open the skin on the existing UV grid. Leave the uncut cheek and nose intact.
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    holes=[(41,eye,4,3),(55,eye,4,3),(48,mouth,7,1)]
    discard=[]
    for face in bm.faces:
        if len(face.verts)!=4:continue
        indices=[divmod(v.index,96) for v in face.verts]
        if any(all(abs(j-x)<=rx and abs(i-z)<=rz for i,j in indices) for x,z,rx,rz in holes):
            discard.append(face)
    bmesh.ops.delete(bm,geom=discard,context='FACES_ONLY')
    bm.to_mesh(mesh)
    bm.free()
    seams={}
    def locate(x,z):return mesh.vertices[z*96+x].co.copy()/h
    for x,z,rx,rz in holes:
        center=locate(x,z)
        is_eye=z==eye
        if is_eye:center.y+=.0035
        side='Left' if x>48 else 'Right'
        half=(.107 if is_eye else .182)*w
        for j in range(-rx,rx+1):
            arc=sqrt(max(.012,1-(j/rx)**2))
            for i in range(-rz,rz+1):
                if abs(i)!=rz and abs(j)!=rx:continue
                idx=(z+i)*96+x+j
                v=mesh.vertices[idx]
                v.co.x=(center.x+half*j/rx)*h
                v.co.z=(center.z-i/rz*arc*(.00395 if is_eye else .00026))*h
                if is_eye:
                    v.co.y=(center.y+.002*(j/rx)**2)*h
                seams[idx]=(side if is_eye else 'mouth',i/rz,arc)
        if is_eye:
            # Wrap the surrounding skin around the globe, including the lower
            # outer corner where the photographed cheek may be deeply inset.
            for row in range(z-8,z+9):
                for col in range(x-8,x+9):
                    v=mesh.vertices[row*96+col]
                    dx,_,dz=(v.co/h-center)
                    radius=(dx/(half*1.18))**2+(dz/.011)**2
                    if radius<1.35:
                        v.co.y=min(v.co.y,(center.y-.0016+.0027*radius)*h)
            # The eyelid boundary is in front of the iris even when fully closed.
            eyeball=center+Vector((0,.0105,0))
            oval('Eye'+side,eyeball,(half*1.18,.009,.011),'head','sclera')
            for label,r,offset,col in [('Iris',.0041,.00135,'iris'),('Pupil',.002,.001,'pupil'),('Catchlight',.00068,.0007,'highlight')]:
                dot=center+Vector((-.001 if col=='highlight' else 0,offset,.00135 if col=='highlight' else 0))
                part=oval(label+side,dot,(r,.00037,r),'head',col)
                sign=1 if x>48 else -1
                for direction,dx,dz in [('In',-sign*.004,0),('Out',sign*.004,0),('Up',0,.0026),('Down',0,-.0026)]:
                    shift(part,'eyeLook'+direction+side,Vector((dx,0,dz))*h)
        else:
            y=max(locate(x+j,z).y for j in (-5,0,5))+.006
            def inside(name,dy,dz,r,color):
                return oval(name,center+Vector((0,y-center.y+dy,dz)),r,'head',color)
            inside('Mouth interior',.016,-.006,(half*1.2,.008,.012),'oral')
            inside('Upper teeth',.0006,-.0016,(half*.84,.0018,.0032),'enamel')
            lower=inside('Lower teeth',.001,-.0044,(half*.84,.0016,.0028),'enamel')
            tongue=inside('Tongue',.004,-.006,(half*.68,.003,.003),'tongue')
            shift(lower,'jawOpen',Vector((0,.002,-.014))*h)
            shift(tongue,'jawOpen',Vector((0,.0008,-.009))*h)
            shift(tongue,'tongueUp',Vector((0,-.003,.005))*h)
            shift(tongue,'tongueOut',Vector((0,-.014,.001))*h)
    # Build all deltas from neutral, never from the previous pose.
    names=['jawOpen','jawLeft','jawRight','jawForward','mouthClose','mouthFunnel','mouthPucker',
           'mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper','mouthLeft','mouthRight',
           'browInnerUp','cheekPuff']
    pairs=['eyeBlink','eyeWide','eyeSquint','mouthSmile','mouthFrown','mouthDimple','mouthStretch','mouthPress',
           'mouthLowerDown','mouthUpperUp','browOuterUp','browDown','cheekSquint','noseSneer']
    keys={n:key(head,n) for n in names+[p+s for p in pairs for s in ('Left','Right')]}
    for idx,v in enumerate(mesh.vertices):
        x,y,z=v.co/h
        if y>-.009:continue
        t=(1-z)/C
        dx=x/w
        def bell(a,b,rx,ry):return exp(-((dx-a)/rx)**2-((t-b)/ry)**2)
        def move(name,X=0,Y=0,Z=0):
            keys[name].data[idx].co+=Vector((X,Y,Z))*h
        region,i,arc=seams.get(idx,('',0,0))
        jaw=max(0,min(1,(t-mouth/80+.008)/.083))*min(1,max(0,-y/.045))
        # Carry the chin with the lower lip so the next grid row cannot fold over it.
        if t>mouth/80:
            jaw=max(jaw,sqrt(max(0,1-(dx/.19)**2))*min(1,max(0,-y/.035)))
        if region=='mouth':jaw=arc if i>0 else 0
        lip=bell(0,mouth/80,.217,.085)
        lower=lip if t>=mouth/80 else 0
        upper=lip-lower
        move('jawOpen',0,.002*jaw,-.014*jaw)
        move('jawForward',0,-.006*jaw)
        move('jawLeft',.006*jaw);move('jawRight',-.006*jaw)
        move('mouthLeft',.007*lip);move('mouthRight',-.007*lip)
        move('mouthPucker',-x*.5*lip,-.008*lip)
        move('mouthFunnel',-x*.34*lip,-.004*lip,-.003*lower+.002*upper)
        move('mouthClose',0,0,.00026*(lower-upper))
        move('mouthRollLower',0,.004*lower,.002*lower)
        move('mouthRollUpper',0,.004*upper,-.002*upper)
        move('mouthShrugLower',0,-.002*lower,.003*lower)
        move('mouthShrugUpper',0,-.002*upper,.003*upper)
        move('browInnerUp',0,0,.006*bell(0,eye/80-.098,.18,.064))
        move('cheekPuff',0,-.007*bell(abs(dx),.62,.13,.12)*exp(-((abs(dx)-.28)/.14)**2))
        for s,sign in [('Left',1),('Right',-1)]:
            c=bell(.179*sign,mouth/80,.116,.086)
            a=bell(.223*sign,eye/80,.135,.071)
            brow=bell(.247*sign,eye/80-.101,.156,.059)
            if region==s:blink=i*.00395*arc
            elif region:blink=0
            else:blink=(t-eye/80)*C*a*.55
            move('eyeBlink'+s,0,0,blink)
            move('eyeSquint'+s,0,0,blink*.54)
            move('eyeWide'+s,0,0,-blink*.61)
            move('browOuterUp'+s,0,0,.006*brow)
            move('browDown'+s,0,0,-.005*brow)
            move('cheekSquint'+s,0,-.003*c,.004*bell(sign*.26,.59,.137,.089))
            move('noseSneer'+s,0,-.001*c,.004*bell(sign*.089,.62,.08,.068))
            move('mouthSmile'+s,sign*.004*c,0,.006*c)
            move('mouthFrown'+s,0,0,-.005*c)
            move('mouthDimple'+s,0,.003*c)
            move('mouthPress'+s,0,.002*c,.00025*c*(1 if lower else -1))
            move('mouthStretch'+s,sign*.006*c)
            move('mouthLowerDown'+s,0,0,-.005*lower*bell(sign*.103,.8,.113,.116))
            move('mouthUpperUp'+s,0,0,.005*upper*bell(sign*.103,.75,.113,.116))
    # Loose vertices are excluded by the glTF triangle exporter.
    mesh.update()
