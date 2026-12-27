"""Synthetic cameras, occlusion and map channels. Run in managed TripoSR Python."""
import sys, tempfile
from pathlib import Path
from types import SimpleNamespace
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'electron/helpers'))
import studio_surface as lib


def plane(x,flip=False):
    corners=np.array([[x,1,1],[x,-1,1],[x,-1,-1],[x,1,-1]],'f')
    return corners[[[0,1,2],[2,3,0]]][:,::-1 if flip else 1]


def sheet(i):
    return np.array([[.04,.04],[.04,.96],[.96,.96],[.96,.04]],'f')[[[0,1,2],[2,3,0]]]/[3,1]+[i/3,0]


def model():
    return SimpleNamespace(xyz=np.concatenate([plane(1),plane(.5),plane(-1,True)]),
        uv=np.concatenate([sheet(i) for i in range(3)]),n=256,norm=None,
        base=Image.new('RGB',(256,256),(9,28,54)),bind=lambda pic,name:pic,pbr={},mat={})


with tempfile.TemporaryDirectory() as folder:
    folder=Path(folder)
    def camera(name,yaw):
        return dict(file=str(folder/name),yaw=yaw,pitch=0,dx=0,dy=0,zoom=1,isolation='alpha',threshold=.18)
    front=camera('front.png',0)
    rear=camera('rear.png',180)
    pic=Image.new('RGBA',(2400,1900))
    pic.paste((230,30,5,255),(100,50,1900,1850))
    pic.paste((20,180,10,255),(100,50,1000,950))
    pic.save(front['file'])
    Image.new('RGBA',(512,512),(20,60,210,255)).save(rear['file'])
    def projection(photos):
        s=model()
        stats={'warnings':[]}
        lib.project(s,dict(segment='',photos=photos),stats)
        return s.pbr['baseColorTexture'],stats
    out,stats=projection([front])
    tr=stats['views'][0]['transform']
    assert tr['oriented']==(2400,1900) and tr['maskSize'][0]==1024 and max(tr['fit'])==435
    assert out.getpixel((20,60))==(20,180,10) and out.getpixel((60,60))==(230,30,5)
    for x in [125,215]:
        assert out.getpixel((x,128))==(9,28,54)
    out,stats=projection([front,rear])
    assert out.getpixel((215,128))==(20,60,210) and out.getpixel((125,128))==(9,28,54)
    out,stats=projection([front,{**rear,'dx':.48}])
    assert 'Skipped' in stats['warnings'][0] and out.getpixel((215,128))==(9,28,54)
    exif=Image.Exif()
    exif[274]=6
    pic.save(front['file'],exif=exif)
    out,stats=projection([front])
    assert stats['views'][0]['transform']['oriented']==(1900,2400)
    assert out.getpixel((61,60))==(20,180,10)
    s=model()
    s.base.paste((100,100,100),(0,0,256,256))
    s.base.paste((50,50,50),(0,0,45,256))
    stats=dict(warnings=[])
    lib.pbr(s,dict(preset='metal',delight=.5,output=str(folder/'test.glb')),stats)
    assert 50<s.pbr['baseColorTexture'].getpixel((22,90))[0]<=59
    orm=np.asarray(s.mat['occlusionTexture'])
    assert np.all(orm[:,:,1]==84) and np.all(orm[:,:,2]==255)
    assert orm[128,125,0]<orm[128,40,0]
    print('Orientation, crop, mask, camera direction, occlusion, rear fallback, rejection, delight and ORM passed.')
