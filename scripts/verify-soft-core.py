"""Single-threaded numerical smoke test without opening Blender. No scene evaluation."""
import ast, hashlib, json, os, tempfile, uuid
from pathlib import Path
import numpy as np

source=Path(__file__).resolve().parents[1]/'electron/helpers/soft_bake.py'
module=ast.parse(source.read_text(encoding='utf-8-sig'))
module.body=[node for node in module.body if isinstance(node,ast.FunctionDef) and node.name not in
             ('bone','targets','surfaces','coords','group')]
exec(compile(module,str(source),'exec'))

class Floor:
    def find_nearest(self,p):
        return np.array([*p[:2],0]),np.array([0.,0.,1.]),0,abs(p[2])
def surfaces(graph):
    return [(Floor(),False,np.array([-2,-2,-1]),np.array([2,2,.01]))]
def bone(name,frame):
    m=np.eye(4)
    m[0,3]=frame*.001
    return m
gap=.005
steps=4
dt=1/(24*steps)
b={}
n=12
chain='fixed'
for variant in ['bedding','garment','hair']:
    hair=variant=='hair'
    pins=np.zeros(n)
    grabs,grabIds=[],[]
    if hair:
        base=np.array([[i*.025,0,.23-j*.05] for i in range(2) for j in range(6)])
        edges=np.array([(i,i+1) for i in range(n) if i%6<5])
        bends=np.array([(i,i+2) for i in range(n) if i%6<4])
        pins[::6]=1
        zone=np.zeros(n)
        zone[-2:]=2
        follow=np.arange(n)%6
        followers=np.arange(n)>=6
    else:
        base=np.array([[i*.04,j*.04,.06] for i in range(3) for j in range(4)])
        edges=np.array([(i,i+1) for i in range(n) if i%4<3]+[(i,i+4) for i in range(8)])
        bends=np.array([(i,i+8) for i in range(4)])
        if variant=='garment':
            pins[:2]=1
            grabs=[dict(start=2,end=11,bone='Grip')]
            grabIds=[np.array([4])]
    stretch=constraints(edges)
    flex=constraints(bends)
    with tempfile.TemporaryDirectory() as folder:
        state=Path(folder)
        file=state/'frame.npz'
        stamp=state/'frame.sha256'
        complete=[]
        hits=0
        for frame in range(1,14):
            goal=base+([.002*frame,0,0] if hair else np.zeros(3))
            m=advance(frame,goal,frame,frame==1)
            hits+=m['contacts']
            assert not m['clearanceFailures']
            complete.append(x.copy())
            if frame==6:
                atomic(file,lambda f:np.savez(f,chain=chain,frame=6,x=x,v=v,offset=offset,oldGoal=oldGoal,
                                             local=x.astype('<f4'),metrics=json.dumps(m)))
                atomic(stamp,lambda f:f.write(sha(file).encode()))
        assert hits and np.max(abs(x-base))>.001
        assert restore(file,stamp,7) is None
        x,v,offset,oldGoal,*_=restore(file,stamp,6)
        for frame in range(7,14):
            advance(frame,base+([.002*frame,0,0] if hair else np.zeros(3)),frame,False)
            assert x.tobytes()==complete[frame-1].tobytes()
        file.write_bytes(b'bad')
        assert restore(file,stamp,6) is None
        print(variant,'contact corrections',hits,'exact suffix verified')
