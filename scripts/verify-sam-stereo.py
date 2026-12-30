"""Small, offline camera fixture. Run with -B in a Python environment with scipy, numpy and cv2."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'electron/helpers'))
from sam_stereo import solve_body,cv,np,unit,norm
from stereo import conventional

t=np.arange(72)/24
skeleton=np.array([[x*s,y,z] for x,y,z in
    [(.18,-.6,0),(.34,-.34,.12),(.45,-.1,-.1),(.12,-.06,0),(.14,.4,-.05),(.16,.82,.03)] for s in [-1,1]])
def view(times,rot,origin,f):
    poses=np.stack([skeleton@cv.Rodrigues(np.array([0.,.55*np.sin(3*u),0.]))[0]+
                    [.25*np.sin(4*u),0,.4*np.cos(3*u)] for u in times])
    x=(poses-origin)@rot.T
    xy=x[...,:2]/x[...,2:]*f/1200+.5
    assert np.all((xy>0)&(xy<1))
    return np.concatenate([xy,x],axis=-1)
R=cv.Rodrigues(np.array([0.,.85,0.]))[0]
views=np.stack([view(t,np.eye(3),[0,0,-3],900),view(t-.4/24,R,-R[2]*3,1040)])
cams=[dict(focal=f,fovAxis='horizontal',fov=np.degrees(2*np.arctan(600/f)),width=1200,height=1200,estimateFov=False) for f in [900,1040]]
p=dict(body=views,cameras=cams,baseline=norm(R[2]*3-[0,0,3]),fps=24)
r=solve_body(p)
assert abs(r['secondViewOffsetFrames']-.4)<.1,r
assert [v['focal'] for v in r['cameras']]==[900,1040]
assert r['heldOutSupport']>.95
# Clean synchronized tracks still take the original calibrated epipolar path.
b=view(t,R,-R[2]*3,1040)
ids=[11,12,13,14,15,16,23,24,25,26,27,28]
p['matches']=[[k,j,*views[0,k,ids.index(j),:2],*b[k,ids.index(j),:2]] for k in range(len(t)) for j in [11,12,13,14,15,16,23,24,25,26,27,28]]
assert conventional(p)['p90Px']<1
print('Known subframe shift',r['secondViewOffsetFrames'],'fixed lenses and conventional stereo passed')
for data in [views[:,:12],np.stack([views[0]]*2),np.repeat(views[:,0:1],len(t),axis=1),
             np.stack([views[0],np.roll(views[1],10,axis=0)])]:
    try: solve_body(dict(p,body=data))
    except ValueError: continue
    raise AssertionError('Unreliable fit was accepted')
