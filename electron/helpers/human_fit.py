"""Fit an upright human template in units of standing height, measured down from the crown."""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage, interpolate

cfg=json.load(open(sys.argv[1],encoding='utf8'))
def path(name):return os.path.join(cfg['dir'],name)
def stage(msg):print('HUB_STAGE '+msg,flush=True)
def require(ok,msg):
    if not ok:
        print('HUB_ERROR '+msg,flush=True)
        raise ValueError(msg)
def clamp(v,a,b):return float(np.clip(v,a,b))

stage('Aligning silhouettes and fitting body landmarks')
warnings=[]
corrections=[]
points=json.load(open(path('points.json'))) if os.path.exists(path('points.json')) else {}
body=np.array(points.get('body',[]))
face=np.array(points.get('face',[]))
views={}
centers={}
def spans(key,t):
    im=views[key]
    row=im[round(clamp(t,0,1)*(len(im)-1)),:,3]>100
    return [(a,b) for a,b in np.flatnonzero(np.diff(np.r_[False,row,False])).reshape(-1,2) if b-a>1]

for key in ('front','side','back','face'):
    if not os.path.exists(path(key+'.png')):continue
    views[key]=im=np.array(Image.open(path(key+'.png')).convert('RGBA'))
    # Register the head, chest, waist and pelvis separately to tolerate slight lean.
    ts=np.linspace(.025,.95,45)
    mids=[]
    for t in ts:
        intervals=spans(key,t)
        if not intervals:
            mids.append(im.shape[1]/2)
        elif t<.55:
            mids.append(sum(max(intervals,key=lambda pair:pair[1]-pair[0]))/2)
        else:
            mids.append((intervals[0][0]+intervals[-1][1])/2)
    centers[key]=ndimage.median_filter(mids,5)
def center(key,t):return np.interp(t,ts,centers[key])
def width(key,t):
    intervals=spans(key,t)
    if not intervals:return 0
    c=center(key,t)
    a,b=min(intervals,key=lambda p:abs(sum(p)*.5-c))
    return float((b-a)/len(views[key]))
def measured(key,t,prior):
    w=float(np.median([width(key,t+dt) for dt in (-.012,0,.012)]))
    return clamp(w,prior*.78,prior*1.24)
H,W=views['front'].shape[:2]
m=dict(chin=.137,shoulder=.196,hip=.52,knee=.741,ankle=.94,shoulderWidth=.208,armLength=.327,depthScale=1.)
if len(body)>=33:
    for part,i,lo,hi in [('shoulder',11,.15,.26),('hip',23,.435,.59),('knee',25,.68,.82),('ankle',27,.88,.96)]:
        if body[i:i+2,3].min()>.45:m[part]=clamp(body[i:i+2,1].mean(),lo,hi)
        else:warnings.append('Check the '+part+' guide. Landmark confidence was low.')
    m['shoulderWidth']=clamp(abs(body[11,0]-body[12,0])*W/H,.166,.287)
    lengths=[sum(np.linalg.norm((body[j,:2]-body[j+2,:2])*[W/H,1]) for j in (i,i+2)) for i in (11,12)]
    m['armLength']=clamp(np.mean(lengths),.275,.39)
    if abs(body[11,1]-body[12,1])>.065:warnings.append('Shoulders appear tilted. Use a level, front-facing view.')
if len(face)>454 and points['source']=='front':
    m['chin']=clamp(face[152,1],.103,.18)
for key,parent,gap,maximum in [('shoulder','chin',.04,.26),('hip','shoulder',.245,.57),
                                ('knee','hip',.13,.78),('ankle','knee',.1,.96)]:
    before=m[key]
    m[key]=clamp(before,m[parent]+gap,maximum)
    if before!=m[key]:corrections.append('Adjusted the '+key+' landmark to avoid overlapping joints.')
m.update(cfg['guides'])
chin,shoulder,hip,knee,ankle=[m[k] for k in ('chin','shoulder','hip','knee','ankle')]
require(chin+.023<shoulder and shoulder+.24<hip and hip+.125<knee and knee+.095<ankle and ankle<=.96,
        'Keep the chin, shoulders, hips, knees and ankles in anatomical order with space between joints.')
chest=min(measured('front',shoulder+.10,.192),m['shoulderWidth']*1.015)
waist=measured('front',hip-.092,.168)
hips=measured('front',hip-.01,.196)
head=measured('front',chin*.53,.092)
def section_scale(start,end,count,prior):
    widths=[]
    for t in np.linspace(start,end,15):
        intervals=spans('front',t)
        if len(intervals)==count:
            widths.extend((b-a)/H for a,b in (intervals[0],intervals[-1]))
    if len(widths)<6:return 1.
    return clamp(np.median(widths)/prior,.82,1.23)
m['armScale']=section_scale(shoulder+.115,hip-.018,3,.05)
m['legScale']=section_scale(knee+.025,ankle-.014,2,.072)
if 'back' in views:
    chest=.75*chest+.25*measured('back',shoulder+.10,.192)
    waist=.75*waist+.25*measured('back',hip-.092,.168)
    hips=.75*hips+.25*measured('back',hip-.01,.196)
if len(body)<33 and width('front',chin*.45)>chest*.87:
    warnings.append('No distinct head detected. Check that the input shows one upright person.')
if 'side' in views and width('side',shoulder+.08)>chest*1.15:
    warnings.append('Side view looks unusually wide. Use a profile facing left with arms clear of the torso.')
if 'back' in views and abs(width('back',.07)-head)>.05:
    warnings.append('Rear silhouette differs from the front. Check subject scale, pose and background removal.')
scan=None
if cfg.get('scan'):
    import trimesh
    vertices=trimesh.load(cfg['scan'],force='mesh',process=False).vertices
    require(len(vertices)>100 and np.ptp(vertices[:,1])>.001,'TripoSR returned too little surface. Disable depth assistance.')
    scan=(vertices-vertices[:,1].max()*np.array([0,1,0]))/np.ptp(vertices[:,1])
def depth(t,prior):
    samples=[(prior,1)]
    if scan is not None:
        band=scan[abs(scan[:,1]+t)<.012,0]
        if len(band)>10:samples.append((clamp(np.ptp(band),prior*.72,prior*1.34),2))
    if 'side' in views:samples.append((measured('side',t,prior),6))
    return sum(x*w for x,w in samples)/sum(w for x,w in samples)*m['depthScale']
m.update(chest=chest,waist=waist,hips=hips,head=head,headDepth=depth(.075,.122),
         chestDepth=depth(shoulder+.1,.134),waistDepth=depth(hip-.09,.118),hipDepth=depth(hip,.137))
if not any(len(spans('front',t))>=3 for t in np.linspace(.29,.465,14)):
    corrections.append('Rebuilt separate arms from shoulder and wrist guides.')
if not any(len(spans('front',t))>=2 for t in np.linspace(.63,.9,15)):
    corrections.append('Separated the legs with independent thigh and shin profiles.')
if scan is None and 'side' not in views:corrections.append('Estimated depth from anatomical proportions.')
if 'face' in views and points.get('source')!='face':
    warnings.append('Close-up landmarks unavailable. Using the body photograph for the face.')
alignment={key:dict(heightPixels=len(image),aspect=round(image.shape[1]/len(image),4),
                    centerOffset=round(float(np.median(centers[key])-image.shape[1]/2)/len(image),4))
           for key,image in views.items() if key!='face'}
if len(body)>=33:
    alignment['front']['shoulderTiltDegrees']=round(float(np.degrees(np.arctan2(
        (body[11,1]-body[12,1])*H,abs(body[11,0]-body[12,0])*W))),2)
report=dict(measurements={k:round(v,5) for k,v in m.items()},views=list(views),alignment=alignment,warnings=warnings,
            corrections=corrections,depthSources=['template']+(['side'] if 'side' in views else [])+(['TripoSR'] if scan is not None else []))
if cfg['review']:
    # Small, mask-only cross-sections for the landmark editor, without source pixels.
    report['silhouette']=[[[round((a-W/2)/H,4),round((b-W/2)/H,4)] for a,b in
                           sorted(spans('front',t),key=lambda row:row[0]-row[1])[:4]]
                          for t in np.linspace(0,1,100)]
    print('HUB_RESULT '+json.dumps(report),flush=True)
    sys.exit(0)

stage('Fitting a contoured head and baking the appearance atlas')
# Latitude and longitude grid shared with the Blender head surface.
def bell(x,y,w,h):return np.exp(-((X-x)/w)**2-((T-y)/h)**2)
angles=np.linspace(-np.pi,np.pi,97)[None,:]
T=np.linspace(0,1,81)[:,None]
outline=interpolate.PchipInterpolator([0,.035,.13,.27,.45,.62,.8,.94,1],[.05,.52,.85,.985,1,.98,.84,.58,.08])(T)
X=outline*np.sin(angles)*.5
front=np.maximum(0,np.cos(angles))
delta=.086*bell(0,.53,.074,.157)+.085*bell(0,.605,.103,.061)+.046*bell(0,.79,.185,.048)+.071*bell(0,.918,.18,.095)
for side in (-1,1):
    delta+=.04*bell(side*.207,.369,.18,.057)-.053*bell(side*.208,.464,.14,.069)+.039*bell(side*.272,.615,.148,.107)
portrait=points.get('source','front')
p=views[portrait]
if len(face)>454:
    px=face[:,0]*p.shape[1]
    py=face[:,1]*len(p)
    span=max(1,abs(px[454]-px[234]))
    cx=(px[454]+px[234])/2
    bottom=py[152]
    fh=max(1,(bottom-py[10])/.85)
    top=bottom-fh
    coords=np.c_[(px-cx)/span,(py-top)/fh]
    m['eyeLine']=clamp(np.mean(coords[[33,263,133,362],1]),.38,.53)
    m['mouthLine']=clamp(np.mean(coords[[13,14],1]),.71,.82)
    # Estimate the midsagittal profile from the detected bridge, nose and lips.
    # A tilted portrait cannot provide absolute depth. Remove its chin-to-brow slope.
    ids=[10,151,9,168,6,197,1,2,13,17,152]
    profile=-face[ids,2]*p.shape[1]/span
    profile-=np.linspace(profile[0],profile[-1],len(ids))
    residual=np.interp(T,np.maximum.accumulate(coords[ids,1]),profile)
    delta=.68*delta+.32*residual*np.exp(-(X/.102)**2)
    if np.ptp(coords[:,1])>.25 and np.ptp(coords[:,0])>.25:
        from scipy.spatial import QhullError
        try:
            relief=interpolate.griddata(coords,-face[:,2]*p.shape[1]/span,(X,np.broadcast_to(T,X.shape)))
            # Remove broad spherical curvature already supplied by the skull.
            detail=np.nan_to_num(relief)-ndimage.gaussian_filter(np.nan_to_num(relief),[5,3])
            delta+=np.clip(detail,-.04,.045)*np.isfinite(relief)
        except QhullError:
            warnings.append('Face depth samples were ambiguous. Using template contours.')
else:
    cx=center('front',chin*.5)
    top=0
    fh=chin*H
    span=head*H
report['faceSource']=portrait
surface=dict(outline=outline[:,0].tolist(),relief=ndimage.gaussian_filter(delta*front,.92).tolist())

def read(key,u,v):
    image=views[key]
    i=np.clip(np.rint(v).astype(int),0,len(image)-1)
    j=np.clip(np.rint(u).astype(int),0,image.shape[1]-1)
    return image[i,j].astype(np.float32)
def swatch(key,x,y,default):
    pic=views[key]
    r=max(2,int(len(pic)*.009))
    patch=pic[max(0,int(y)-r):int(y)+r,max(0,int(x)-r):int(x)+r]
    valid=patch[patch[:,:,3]>128,:3]
    return np.median(valid,axis=0) if len(valid) else np.array(default)
def sample(t,offset=0):
    return swatch('front',center('front',t)+offset*H,t*H,[116,107,95])
skin=swatch(portrait,cx+span*.235,top+fh*.608,[183,132,105])
hairSamples=[swatch(portrait,cx+span*dx,top+fh*dy,skin) for dx,dy in
             [(-.19,.04),(.19,.04),(-.37,.16),(.37,.16),(0,.018),(-.31,.11),(.31,.11)]]
hair=np.median(sorted(hairSamples,key=np.mean)[:3],axis=0)
band=p[max(0,int(top)):int(top+.14*fh),max(0,int(cx-.34*span)):int(cx+.34*span)]
valid=band[band[:,:,3]>170,:3]
if len(valid)>20:
    hair=np.percentile(valid,14,axis=0)
# Estimate lower-face coverage relative to this subject's cheeks. Preserve the
# actual portrait pixels and displace only the beard region, leaving the lips free.
beardSamples=np.array([swatch(portrait,cx+span*dx,top+fh*dy,skin)
                       for dy in (.845,.89,.925) for dx in (-.19,-.09,0,.09,.19)])
contrast=1-float(np.median(beardSamples.mean(axis=1)))/max(1,float(skin.mean()))
beard=cfg['beard']
if beard=='auto':
    beard='short' if contrast>.34 else 'none'
if beard!='none':
    coverage=np.clip((T-.82+np.abs(X)*.29)*12,0,1)*np.clip((1-T)*20,0,1)
    coverage*=1-.96*bell(0,.78,.21,.084)
    surface['relief']=(np.asarray(surface['relief'])+coverage*front*(.045 if beard=='short' else .115)).tolist()
shirt=sample(hip-.104)
pants=sample(hip+.105,.058)
shoe=sample(.973,.061)
def limb_color(t):
    rows=spans('front',t)
    if len(rows)>=3:
        return swatch('front',sum(rows[-1])/2,H*t,skin)
    return skin
def resembles(a,b):return np.linalg.norm(a.astype(float)-b)<58
sleeves=cfg['sleeves']
if sleeves=='auto':sleeves='short' if resembles(limb_color(shoulder+.206),skin) else 'long'
hem=cfg['hem']
if hem=='auto':hem='short' if resembles(sample(.838,.062),skin) else 'long'
style=cfg['hair']
if style=='auto':
    style='none' if np.linalg.norm(hair-skin)<36 else 'long' if width('front',chin*1.08)>.094 else 'short'
report['appearance']=dict(hair=style,beard=beard,sleeves=sleeves,hem=hem,accessory=cfg['accessory'])
colors={k:np.clip(v,0,255).astype(int).tolist() for k,v in
        dict(skin=skin,hair=hair,shirt=shirt,pants=pants,shoe=shoe,frames=[40,38,35]).items()}
if cfg.get('hairColor'):
    colors['hair']=list(bytes.fromhex(cfg['hairColor'][1:]))
    hair=np.array(colors['hair'],dtype=float)

# Bake cylindrical strips with matching wrap edges. Only subject pixels enter the atlas.
atlas=np.zeros((1536,1536,3),dtype=np.uint8)
def strip(kind,x0,y0,w,h,start,end,base):
    a=np.linspace(-np.pi,np.pi,w,dtype=np.float32)[None,:]
    t=np.linspace(0,1,h,dtype=np.float32)[:,None]
    z=start+t*(end-start)
    nx=np.sin(a)
    nz=np.cos(a)
    if kind=='head':
        r=.485*np.interp(t,T[:,0],outline[:,0])
        u=cx+nx*r*span
        v=top+fh*t
        radius=r*head
        hairline=np.clip((.29-t)*9,0,1)[:,:,None] if style!='none' else 0
        backup=skin+(hair-skin)*hairline
        src=portrait
    elif kind=='shirt':
        radius=np.interp(z,[start,shoulder,shoulder+.09,hip-.1,end],[.042,m['shoulderWidth']*.42,chest*.407,waist*.44,hips*.43])
        u=center('front',z)+nx*radius*H
        v=np.maximum(z,chin+.035)*H
        backup=base
        src='front'
    else:
        radius=np.interp(z,[start,knee,ankle],[.044,.031,.022])
        u=center('front',z)+((.055 if kind=='left' else -.055)+nx*radius)*H
        v=np.maximum(z,hip+.034)*H
        backup=base
        src='front'
    rgb=np.zeros((h,w,3),dtype=np.float32)
    total=np.zeros((h,w),dtype=np.float32)
    def accumulate(key,u,v,weight):
        pixels=read(key,u,v)
        weight=weight*(pixels[:,:,3]>160)
        rgb[:]+=pixels[:,:,:3]*weight[:,:,None]
        total[:]+=weight
    accumulate(src,u,v,np.maximum(0,nz)**(2.8 if kind=='shirt' else 1.6))
    for key in ('back','side'):
        if key not in views:continue
        n=len(views[key])
        if key=='back':
            offset=nx*radius+{'left':.055,'right':-.055}.get(kind,0)
            weight=np.maximum(0,-nz)**1.6
        else:
            depth={'head':m['headDepth']*.44,'shirt':m['chestDepth']*.4}.get(kind,.031)
            offset=nz*depth
            weight=np.abs(nx)**3
            if kind=='head':weight*=.38
        accumulate(key,center(key,z)-offset*n,(np.maximum(z,hip+.016) if kind in ('left','right') else z)*n,weight)
    # Fade unobserved angles towards regional swatches rather than duplicating a face or logo.
    confidence=np.clip(total*3,0,1)[:,:,None]
    result=rgb/np.maximum(total[:,:,None],1e-6)*confidence+backup*(1-confidence)
    result[:,0]=result[:,-1]=(result[:,0]+result[:,-1])*.5
    atlas[y0:y0+h,x0:x0+w]=np.clip(result,0,255).astype(np.uint8)
strip('head',0,0,1024,768,0,chin,skin)
strip('shirt',0,768,1024,768,shoulder-.046,hip-.022,shirt)
strip('left',1024,0,512,768,hip-.042,ankle,pants)
strip('right',1024,768,512,768,hip-.042,ankle,pants)
Image.fromarray(atlas).save(path('atlas.png'))
with open(path('fit.json'),'w') as out:
    json.dump(dict(m=m,surface=surface,colors=colors,appearance=report['appearance']),out,allow_nan=False)
print('HUB_RESULT '+json.dumps(report,allow_nan=False),flush=True)
