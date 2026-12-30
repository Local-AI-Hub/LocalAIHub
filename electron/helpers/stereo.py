import json,sys
import cv2 as cv
import numpy as np

def solve(p):
    cv.setNumThreads(1)
    cv.setRNGSeed(17)
    x=np.array(p['matches'],float)
    if len(x)<36 or len(set(x[:,0]))<5:raise ValueError()
    rays=[]
    focal=[]
    for k,c in zip([2,4],p['cameras']):
        f=c['width' if c['fovAxis']=='horizontal' else 'height']/(2*np.tan(np.radians(c['fov'])/2))
        rays.append((x[:,k:k+2]-.5)*[c['width'],c['height']]/f)
        focal.append(f)
    a,b=rays
    E,mask=cv.findEssentialMat(a,b,np.eye(3),method=cv.RANSAC,prob=.999,threshold=2/max(focal))
    n,R,t,mask=cv.recoverPose(E,a,b,np.eye(3),mask=mask)
    ok=mask.ravel()>0
    if n<max(30,len(x)*.65):raise ValueError()
    X=cv.triangulatePoints(np.eye(3,4),np.c_[R,t],a[ok].T,b[ok].T)
    X=(X[:3]/X[3]).T
    Y=X@R.T+t.ravel()
    error=np.maximum(*[np.linalg.norm(z[:,:2]/z[:,2,None]-v[ok],axis=1)*f for z,v,f in zip([X,Y],rays,focal)])
    center=(-R.T@t).ravel()
    ray=X-center
    angle=np.degrees(np.arccos(np.clip(np.abs((X*ray).sum(1))/(np.linalg.norm(X,axis=1)*np.linalg.norm(ray,axis=1)),0,1)))
    if np.median(angle)<6 or np.percentile(error,90)>4:raise ValueError()
    if np.linalg.svd(X-X.mean(0),compute_uv=False)[2]/np.sqrt(n)<.012:raise ValueError()
    points={tuple(k):v for k,v in zip(x[ok,:2],X)}
    axes=[]
    for i in set(x[ok,0]):
        if all((i,j) in points for j in (11,12,23,24)):
            axes.append(points[i,11]+points[i,12]-points[i,23]-points[i,24])
    if len(axes)<4:raise ValueError()
    up=np.median(axes,axis=0)
    up/=np.linalg.norm(up)
    if up[1]>-.65:raise ValueError()
    right=np.cross([0,0,1],up)
    right/=np.linalg.norm(right)
    basis=np.array([right,np.cross(up,right),up])
    cameras=[]
    for o,M in [(np.zeros(3),np.eye(3)),(center,R.T)]:
        pos=basis@o*p['baseline']
        cameras.append(dict(position=pos.tolist(),lookAt=(pos+basis@M[:,2]).tolist(),up=(-basis@M[:,1]).tolist()))
    return dict(cameras=cameras,inliers=n,total=len(x),medianPx=float(np.median(error)),p90Px=float(np.percentile(error,90)),parallaxDegrees=float(np.median(angle)),baseline=p['baseline'])
def conventional(request):
    if not any(c.get('estimateFov') for c in request['cameras']):
        answer=solve(request)
    else:
        # Search fixed focal lengths against robust two-view reprojection.
        import copy, math
        candidates=[]
        for ratio in (0.65,0.82,1.0,1.22,1.55):
            trial=copy.deepcopy(request)
            for cam in trial['cameras']:
                if cam.get('estimateFov'):
                    cam['fov']=math.degrees(2*math.atan(math.tan(math.radians(cam['fov']/2))/ratio))
            try:
                result=solve(trial)
            except (ValueError,cv.error,np.linalg.LinAlgError):
                continue
            for c,t in zip(result['cameras'],trial['cameras']):
                c['fov']=t['fov']
            candidates.append(result)
        answer=min(candidates,key=lambda r:r['p90Px']+3*(1-r['inliers']/r['total']))
    return answer

if __name__=='__main__':
    request=json.load(sys.stdin)
    try:
        answer=conventional(request)
    except (ValueError,cv.error,np.linalg.LinAlgError):
        if not request.get('body'): raise
        answer=solve_body(request)
    print(json.dumps(answer,allow_nan=False))
