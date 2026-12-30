"""Offline image isolation and bounded orthographic silhouette reconstruction."""
import json, os, sys, time, math
started=time.perf_counter()
import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage as nd

def stage(s):
    print('HUB_STAGE '+s,flush=True)

def require(ok,message):
    if not ok:
        print('HUB_ERROR '+message,flush=True)
        raise ValueError(message)

cfg={}
session=None

def foreground(file):
    with Image.open(file) as im:
        require(im.width*im.height<=40000000,'Use images under 40 megapixels')
        orientation=im.getexif().get(274,1)
        original=im.size
        pic=ImageOps.exif_transpose(im).convert('RGBA')
        oriented=pic.size
        size=2048 if cfg['engine']=='human' else 1024
        pic.thumbnail((size,size))
    a=np.array(pic)
    method=cfg['isolation']
    if method=='auto':
        method='alpha' if a[:,:,3].min()<64 else 'border'
    def subject(threshold):
        global session
        if session is None:
            import onnxruntime as ort
            opts=ort.SessionOptions()
            opts.intra_op_num_threads=int(__import__('os').environ.get('HUB_WORKER_THREADS','1'))
            opts.inter_op_num_threads=1
            session=ort.InferenceSession(cfg['segment'],sess_options=opts,providers=['CPUExecutionProvider'])
        rgb=np.asarray(pic.convert('RGB').resize((320,320)),dtype=np.float32)/255
        x=((rgb-[.485,.456,.406])/[.229,.224,.225]).transpose(2,0,1)[None].astype('float32')
        score=session.run([session.get_outputs()[0].name],{session.get_inputs()[0].name:x})[0].squeeze()
        score=(score-score.min())/max(float(np.ptp(score)),1e-6)
        return np.asarray(Image.fromarray(score).resize(pic.size))>threshold

    if method=='alpha':
        mask=a[:,:,3]>96
    elif method=='subject':
        mask=subject(cfg['threshold'])
    else:
        rgb=a[:,:,:3].astype(np.float32)
        edge=np.concatenate([rgb[0],rgb[-1],rgb[:,0],rgb[:,-1]])
        similar=np.linalg.norm(rgb-np.median(edge,axis=0),axis=2)<cfg['threshold']*255
        seed=np.zeros_like(similar)
        seed[[0,-1],:]=True
        seed[:,[0,-1]]=True
        mask=~nd.binary_propagation(seed&similar,mask=similar)
        # A border-connected support surface is ambiguous. Compare one local
        # candidate before inference, never recursing or altering explicit masks.
        if cfg['isolation']=='auto' and cfg['engine']=='triposr':
            def edge_share(m):
                return float(np.concatenate([m[0],m[-1],m[:,0],m[:,-1]]).mean())
            contact=edge_share(mask)
            if contact>.05 or mask.mean()>=.985 or mask.sum()<=32:
                decision=dict(borderContact=round(contact,4),borderArea=round(float(mask.mean()),4),
                              note='Uncertain border mask. Check the cutout or choose a mask method.')
                cfg['comparison']=decision
                if cfg.get('segment') and os.path.isfile(cfg['segment']):
                    try:
                        candidate=subject(.5) & (a[:,:,3]>32)
                        area=float(candidate.mean())
                        overlap=float((mask & candidate).sum()/max(1,candidate.sum()))
                        touches=edge_share(candidate)
                        decision.update(subjectArea=round(area,4),subjectContact=round(touches,4),overlap=round(overlap,4))
                        if (.015<area<.9 and candidate.sum()>32 and touches<.02 and
                                (mask.sum()<=32 or (overlap>.7 and area>mask.mean()*.18))):
                            mask,method=candidate,'subject'
                            decision['note']='Subject mask reduced border contact. Check for missing fine details.'
                    except Exception:
                        decision['note']='Subject comparison unavailable. Check the border mask.'
    mask &= a[:,:,3]>32
    labels,count=nd.label(mask)
    sizes=np.bincount(labels.ravel())
    sizes[0]=0
    if count:
        mask=labels==sizes.argmax() if cfg['single'] else sizes[labels]>=max(4,sizes.max()*.002)
    require(mask.sum()>32,'No clear subject detected. Check the mask method or use transparent images')
    if method!='alpha':
        require(mask.mean()<.985,'Background separation failed. Try subject segmentation or a cutout')
    a[:,:,3]=np.where(mask,a[:,:,3],0)
    result=Image.fromarray(a)
    box=result.getbbox()
    if cfg['engine']=='triposr':
        region=result.crop(box)
        fit=ImageOps.contain(region,(435,435),Image.Resampling.LANCZOS)
        cfg['transform']=dict(exif=orientation,original=original,oriented=oriented,maskSize=pic.size,
            crop=box,fit=fit.size,scale=[fit.width/region.width,fit.height/region.height],
            offset=[(512-fit.width)//2,(512-fit.height)//2],canvas=512)
        cfg['mask']=result.getchannel('A')
    if cfg['engine']=='human':
        return result.crop(box),method,box[0]==0 or box[1]==0 or box[2]==pic.width or box[3]==pic.height
    return result.crop(box),method

def reconstruct(images):
    from skimage.measure import marching_cubes
    import trimesh
    n=min(cfg['resolution'],128)
    hull=cfg['engine']=='hull'
    ratios=[im.width/im.height for im in images]
    height=(n-5)/max(1,max(ratios))
    views=[]
    for im,ratio in zip(images,ratios):
        pic=Image.new('RGBA',(n,n))
        target=im.resize((max(1,round(height*ratio)),max(1,round(height))),Image.Resampling.LANCZOS)
        pic.paste(target,((n-target.width)//2,(n-target.height)//2))
        views.append(np.asarray(pic)[::-1])
    coords=np.arange(n,dtype=np.float32)-(n-1)/2
    x,y=coords[:,None],coords[None,:]
    volume=np.ones((n,n,n),dtype=bool)
    angles=np.radians(cfg['angles'])
    for a,im in zip(angles,views):
        u=np.rint(x*np.cos(a)+y*np.sin(a)+(n-1)/2).astype(int)
        volume &= ((u>=0)&(u<n))[:,:,None] & (im[:,:,3].T[u.clip(0,n-1)]>95)
    if not hull:
        mask=views[0][:,:,3].T>95
        distance=nd.distance_transform_edt(mask)
        depth=cfg['depth']*n*.46
        radius=np.minimum(depth,np.sqrt(np.maximum(distance*depth*1.6,0)))
        if cfg['engine']=='relief':
            radius*=.25+.75*views[0][:,:,:3].mean(axis=2).T/255
        volume &= np.abs(coords)[None,:,None]<=radius[:,None,:]
    volume[[0,-1],:,:]=False
    volume[:,[0,-1],:]=False
    volume[:,:,[0,-1]]=False
    require(volume.sum()>24,'Too little shared volume. Check angles, masks and alignment')
    field=nd.gaussian_filter(volume.astype(np.float32),.75)
    require(field.max()>.5,'Subject is too thin at this resolution')
    verts,faces,normals,_=marching_cubes(field,.5,allow_degenerate=False)
    require(len(faces)<=400000,'Reduce resolution or simplify the masks')
    # Project colors from the most front-facing valid source view.
    score=np.full(len(verts),-np.inf)
    colors=np.zeros((len(verts),4),dtype=np.uint8)
    z=verts[:,2].round().astype(int)
    for a,im in zip(angles,views):
        u=np.rint((verts[:,0]-(n-1)/2)*np.cos(a)+(verts[:,1]-(n-1)/2)*np.sin(a)+(n-1)/2).astype(int).clip(0,n-1)
        v=normals[:,0]*np.sin(a)-normals[:,1]*np.cos(a)
        better=(v>score)&(im[z,u,3]>32)
        colors[better]=im[z[better],u[better]]
        score[better]=v[better]
    if not np.isfinite(score).all():
        from scipy.spatial import cKDTree
        good=np.isfinite(score)
        require(good.any(),'No usable surface color')
        colors[~good]=colors[good][cKDTree(verts[good]).query(verts[~good])[1]]
    colors[:,3]=255
    v=(verts-(n-1)/2)/n
    v[:,2]-=v[:,2].min()
    mesh=trimesh.Trimesh(v[:,[0,2,1]]*[1,1,-1],faces,vertex_colors=colors,process=False)
    if mesh.volume<0:mesh.invert()
    mesh.export(cfg['output'],file_type='glb')
    return dict(resolution=n,vertices=len(verts),faces=len(faces),watertight=bool(mesh.is_watertight))

def review():
    folder=cfg['dir']
    scores=[]
    warnings=[]
    best=-1
    selected=None
    for role,file in cfg['files'].items():
        stage('Checking '+role+' image')
        if role=='face':
            with Image.open(file) as image:
                require(image.width*image.height<=40000000,'Use a portrait under 40 megapixels.')
                pic=ImageOps.exif_transpose(image).convert('RGB')
                pic.thumbnail((1536,1536))
                pic.save(os.path.join(folder,'face.png'))
            continue
        try:
            pic,method,clipped=foreground(file)
        except ValueError:
            if role.startswith('sample'):
                continue
            raise
        if role in ('side','back'):
            require(pic.height>=96 and .07<pic.width/pic.height<1.55,'Use upright full-body side and back photographs.')
            if clipped:
                warnings.append('The '+role+' silhouette touches the frame. Check the crop.')
            pic.save(os.path.join(folder,role+'.png'))
            continue
        small=np.asarray(pic.resize((192,384)))
        mask=small[:,:,3]>128
        gray=small[:,:,:3].mean(axis=2)
        interior=nd.binary_erosion(mask,iterations=2)
        if interior.sum()<100 or pic.height<128 or not .15<pic.width/pic.height<1.55:
            continue
        sharp=float(nd.laplace(gray)[interior].std())
        brightness=float(gray[interior].mean())
        spans=np.diff(np.pad(mask.astype(int),((0,0),(1,1))),axis=1)
        runs=(spans==1).sum(axis=1)
        arms=float((runs[100:195]>=3).mean())
        legs=float((runs[260:365]>=2).mean())
        score=round(20*min(sharp/14,1)+20*(not clipped)+20*arms+20*legs+20*min(1,brightness/80,(255-brightness)/65))
        at=cfg['times'][int(role[6:])] if role.startswith('sample') else None
        scores.append(dict(seconds=at,score=score))
        if score>best:
            best=score
            selected=dict(score=score,seconds=at,brightness=round(brightness),sharpness=round(sharp,2),
                          clipped=clipped,armsClear=arms>.22,legsClear=legs>.45,isolation=method)
            pic.save(os.path.join(folder,'front.png'))
    require(selected,'Choose a larger, upright full-body view with a clear background.')
    with Image.open(os.path.join(folder,'front.png')) as body:
        w,h=body.size
        # Include some margin above the head for the detector.
        crop=Image.new('RGB',(round(h*.29),round(h*.29)),(128,128,128))
        crop.paste(body,((crop.width-w)//2,round(h*.045)),body)
        crop.save(os.path.join(folder,'head.png'))
    if selected['clipped']:warnings.append('Subject touches the frame. Include the head and both shoes.')
    if not selected['armsClear']:warnings.append('Arms overlap the body. Check estimated sleeves and hands or retake with arms apart.')
    if not selected['legsClear']:warnings.append('Legs overlap. Stand with feet apart for more accurate proportions.')
    if selected['sharpness']<3:warnings.append('Low image detail. Use a sharper, evenly lit photograph.')
    if not 48<selected['brightness']<220:warnings.append('Check exposure and avoid strong backlighting.')
    suggestions=dict(side='Add a side view for body depth.',back='Add a rear view for clothing.',face='Add a close-up for facial detail.')
    print('HUB_RESULT '+json.dumps(dict(selected=selected,candidates=scores,warnings=warnings,
          suggestions=[v for k,v in suggestions.items() if k not in cfg['files']])),flush=True)

if __name__=='__main__':
    cfg=json.load(open(sys.argv[1],encoding='utf8'))
    if cfg['engine']=='human':
        review()
        sys.exit(0)
    stage('Separating foreground from background')
    pairs=[foreground(f) for f in cfg['files']]
    imgs=[p[0] for p in pairs]
    imgs[0].save(cfg['cutout'])
    result=dict(views=len(imgs),methods=[p[1] for p in pairs],engine=cfg['engine'],device='CPU',peakReservedMB=0)
    if 'transform' in cfg:result['transform']=cfg['transform']
    if 'comparison' in cfg:result['comparison']=cfg['comparison']
    if cfg['engine']!='triposr':
        stage('Intersecting subject silhouettes and projecting colors')
        result.update(reconstruct(imgs))
    if os.name=='nt':
        import ctypes as c
        buf=(c.c_size_t*12)()
        if c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1),c.byref(buf),c.sizeof(buf)):
            result['peakWorkingSetMB']=round(buf[1]/1048576)
    result['seconds']=round(time.perf_counter()-started,3)
    print('HUB_RESULT '+json.dumps(result),flush=True)
