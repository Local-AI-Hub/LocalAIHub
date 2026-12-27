"""Run in managed Python. Analytic orthographic box, with independent held-out view."""
from pathlib import Path
import itertools,json,sys,tempfile
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'electron/helpers'))
from studio_surface import Surface,observe,depth_map,camera,unit
from studio_geometry import fit
from scipy.spatial import ConvexHull

xyz=np.array(list(itertools.product([-.4,.4],[-.45,.45],[-.5,.5])),'f')
idx=ConvexHull(xyz).simplices.astype('<u2')
uv=np.arange(16,dtype='f').reshape(-1,2)/16
data=[xyz,unit(xyz),uv,idx]
box=Surface.__new__(Surface)
box.bin=b''
box.doc=dict(buffers=[{}],nodes=[dict(mesh=0)],meshes=[dict(primitives=[dict(indices=3,attributes=dict(POSITION=0,NORMAL=1,TEXCOORD_0=2))])],
             bufferViews=[],accessors=[])
for i,a in enumerate(data):
    box.doc['bufferViews'].append(dict(byteOffset=len(box.bin),byteLength=a.nbytes))
    box.doc['accessors'].append(dict(bufferView=i,count=a.size if i==3 else len(a),componentType=5123 if i==3 else 5126))
    box.bin+=a.tobytes()

def silhouette(points,yaw):
    uvw=points[idx]@camera(yaw,0)/1.5+[.5,.5,0]
    return np.isfinite(depth_map(uvw,192))

with tempfile.TemporaryDirectory() as tmp:
    source=Path(tmp)/'box.glb'
    box.save(source)
    photos=[]
    truth=xyz*[.6,.9,1]
    for yaw in [0,90,180]:
        file=Path(tmp)/(str(yaw)+'.png')
        pic=Image.new('RGBA',(192,192),'red')
        pic.putalpha(Image.fromarray(silhouette(truth,yaw).astype('uint8')*255))
        pic.save(file)
        photos.append(dict(file=str(file),yaw=yaw,pitch=0,zoom=1,dx=0,dy=0,isolation='alpha',threshold=.18))
    def run(views,width=1.5):
        surface=Surface(source,True)
        stats=dict(warnings=[])
        fit(surface,dict(frameSpan=width,photos=views),stats,observe,depth_map,unit)
        if not stats['accepted']:
            assert surface.bin==box.bin
            return False
        out=Path(tmp)/'result.glb'
        surface.save(out)
        checked=Surface(out,True)
        pos=checked.array(0,3)
        assert np.array_equal(checked.array(2,2),uv)
        assert np.array_equal(checked.array(3,1).ravel(),idx.ravel())
        assert np.allclose(checked.array(1,3),unit(unit(xyz)/stats['scale']),atol=1e-5)
        ref=silhouette(truth,42)
        def iou(k):return (ref&k).sum()/(ref|k).sum()
        assert iou(silhouette(pos,42))>iou(silhouette(xyz,42))+.08
        return True
    assert run(photos)
    assert not run(photos[::2])
    assert not run(photos,5)
    box.doc['animations']=[{}]
    box.save(source)
    try:
        Surface(source,True)
    except ValueError as e:
        assert 'unanimated' in str(e)
    else:
        raise AssertionError('Animated input accepted')
    print('Calibrated fit, held-out view, normals, UVs, indices, fallback and animation guard passed.')

