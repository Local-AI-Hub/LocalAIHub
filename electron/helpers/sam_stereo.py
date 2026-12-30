"""SAM-only camera fit. Eliminate joint positions by intersecting rays at every step."""
import numpy as np
import cv2 as cv
from scipy.optimize import least_squares

norm=lambda a: np.linalg.norm(a,axis=-1)
def unit(a):
    return a/np.maximum(norm(a)[...,None],1e-9)

# shoulders, elbows, wrists, hips, knees, ankles (left then right)
i,j=np.array([(0,1),(6,7),(0,6),(1,7),(0,2),(1,3),(2,4),(3,5),(6,8),(7,9),(8,10),(9,11)]).T
def bones(x):
    return x[...,j,:]-x[...,i,:]

def rotation(a,b):
    x,y=map(lambda p:unit(bones(p)).reshape(-1,3),(a,b))
    weights=np.ones(len(x))
    for _ in range(10):
        u,_,vt=np.linalg.svd((y*weights[:,None]).T@x)
        R=u@np.diag([1,1,np.linalg.det(u@vt)])@vt
        errors=norm(x@R.T-y)
        weights=(1+(errors/.35)**2)**-2
    if np.median(errors)>.45: raise ValueError('inconsistent body directions')
    return R

def triangulate(A,B,R,t,f):
    a=unit(np.concatenate([A/f[0],np.ones_like(A[...,:1])],-1))
    b=unit(np.concatenate([B/f[1],np.ones_like(B[...,:1])],-1))@R
    center=-t@R
    dot=(a*b).sum(-1)
    z=(a@center-dot*(b@center))/np.maximum(1-dot**2,1e-8)
    q=z*dot-b@center
    X=(a*z[...,None]+center+b*q[...,None])/2
    Y=X@R.T+t
    err=np.stack([p[...,:2]*k/np.maximum(.01,p[...,2:])-obs for p,k,obs in zip([X,Y],f,[A,B])],-2)
    return X,err,np.degrees(np.arccos(np.clip(abs(dot),0,1))),np.minimum(z,q)

def solve_body(p):
    cv.setNumThreads(1)
    cams=p['cameras']
    size=np.array([[c['width'],c['height']] for c in cams])
    f0=np.array([c['focal'] for c in cams])
    free=np.array([c['estimateFov'] for c in cams])
    # Require contiguous triples for subframe interpolation and temporal checks.
    data=np.array(p['body'],float)
    valid=np.isfinite(data).all(axis=(0,2,3))
    idx=np.where(valid[1:-1]&valid[:-2]&valid[2:])[0]+1
    if len(idx)<24 or len(idx)<len(valid)*.6: raise ValueError('insufficient shared body')
    hold=(idx//6)%5==2
    if hold.sum()<4: raise ValueError('insufficient validation')
    train=idx[(idx%30<11)|(idx%30>=19)]
    if len(train)<16: raise ValueError("insufficient training frames")
    a,b=data[:,train,:,2:]
    R0=rotation(a,b)
    t0=np.median((b-a@R0.T).reshape(-1,3),axis=0)
    if norm(t0)<.15: raise ValueError('baseline')
    lengths=np.median(norm(bones(np.concatenate([a,b]))),axis=0)
    uv=(data[...,:2]-.5)*size[:,None,None,:]
    height=np.ptp(uv[...,1],axis=-1)
    if np.min(height[:,idx])<100 or np.max(np.std(uv[:,idx],axis=1)/np.median(height[:,idx]))<.05:
        raise ValueError('insufficient motion')
    def params(v):
        return cv.Rodrigues(v[:3])[0]@R0,t0+v[3:6],f0*np.exp(v[6:8]*free),v[8]
    def fit(v,k):
        R,t,f,dt=params(v)
        B=uv[1,k]+abs(dt)*(uv[1,k+(1 if dt>=0 else -1)]-uv[1,k])
        return triangulate(uv[0,k],B,R,t,f)
    def cost(v):
        X,e,_,_=fit(v,train)
        # Robust pixel, anthropometric, constant-length and acceleration terms.
        L=norm(bones(X))
        median=np.median(L,axis=0)
        smooth=np.diff(X,n=2,axis=0)[(train[2:]-train[:-2])==2]
        return np.concatenate([(e/6).ravel(),
            ((unit(bones(X))-unit(bones(a)))/.18).ravel(),
            ((unit(bones(X))@params(v)[0].T-unit(bones(b)))/.18).ravel(),((L/median-1)/.045).ravel(),
            (median-lengths)/.003,(smooth/np.median(median)/.08).ravel(),v[:3]/.08,np.tile(v[6:8]/.15,len(train)//4),v[8:]/.2])
    bounds=[.45]*3+[1.5]*3+[.48,.48,.95]
    opt=least_squares(cost,np.zeros(9),bounds=(-np.array(bounds),bounds),loss='soft_l1',max_nfev=55)
    R,t,f,dt=params(opt.x)
    X,e,angles,z=fit(opt.x,idx)
    errors=norm(e).max(-1)
    lengths3=norm(bones(X))
    reference=np.median(norm(bones(fit(opt.x,train)[0])),axis=0)
    drift=np.abs(lengths3-reference)
    # A 2D RANSAC count cannot certify a noisy body model. Validate on contiguous
    # withheld blocks, excluding even their neighbours from interpolation in training.
    if not opt.success or abs(dt)>.85 or np.any(abs(opt.x[:8])>.98*np.array(bounds[:8])):
        raise ValueError('unstable camera or sync')
    if not np.isfinite(X).all() or np.min(z)<=0 or np.median(angles)<6:
        raise ValueError('poor parallax')
    if np.linalg.svd(X.reshape(-1,3)-X.mean((0,1)),compute_uv=False)[-1]/np.sqrt(z.size)/norm(t)<.012:
        raise ValueError('flat motion')
    bias=norm(np.median(e[hold],axis=0)).max(-1)
    frac=drift/reference
    relative=(norm(e)/height[:,idx].T[:,None,:]).max(-1)
    # Lengths index segments, while errors index joints. Test them separately.
    supported=(relative<.01)&(angles>=6)
    for split in [hold,~hold]:
        if (supported[split].mean()<.65 or np.median(relative[split])>.006 or
            np.percentile(relative[split],90)>.016 or np.percentile(frac[split],90)>.1):
            raise ValueError('unreliable reconstruction')
    if (bias<=4).mean()<.65 or np.max(abs(np.median(lengths3,axis=0)/lengths-1))>.15:
        raise ValueError('body disagreement')
    up=unit(np.median((X[:,0]+X[:,1]-X[:,6]-X[:,7]),axis=0))
    if up[1]>-.65: raise ValueError('upright pose required')
    right=unit(np.cross([0,0,1],up))
    basis=np.stack([right,np.cross(up,right),up])
    output=[]
    for c,k,o,M in zip(cams,f,[np.zeros(3),-t@R],[np.eye(3),R.T]):
        pos=basis@o*p['baseline']/norm(t)
        fov=np.degrees(2*np.arctan(c['width' if c['fovAxis']=='horizontal' else 'height']/(2*k)))
        if not 5<=fov<=160: raise ValueError('lens range')
        output.append(dict(position=pos.tolist(),lookAt=(pos+basis@M[:,2]).tolist(),
                           up=(-basis@M[:,1]).tolist(),fov=fov,focal=k))
    return dict(method='sam-body-v1',cameras=output,baseline=p['baseline'],
        secondViewOffsetFrames=dt,secondViewOffsetMs=1000*dt/p['fps'],
        total=int(errors.size),bodySupportCount=int(supported.sum()),rawWithin4Px=int((errors<=4).sum()),
        medianPx=float(np.median(errors)),p90Px=float(np.percentile(errors,90)),
        heldOutFrames=int(hold.sum()),heldOutSupport=float(supported[hold].mean()),
        heldOutMedianFraction=float(np.median(relative[hold])),heldOutP90Fraction=float(np.percentile(relative[hold],90)),
        heldOutBiasPx=bias.tolist(),boneVariationP90=float(np.percentile(frac,90)),
        parallaxDegrees=float(np.median(angles)))
