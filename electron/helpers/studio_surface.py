"""Offline surface maps on a Blender-exported static GLB. glTF axes, top-left UV origin."""
import io, json, math, os, struct, sys, time
from pathlib import Path
import numpy as np
from scipy import ndimage as nd
from PIL import Image, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio_views as views
from studio_raster import raster


def require(ok, message):
    if not ok:
        print('HUB_ERROR '+message, flush=True)
        raise ValueError(message)


class Surface:
    def __init__(self, file, geometry=False):
        data=Path(file).read_bytes()
        length=struct.unpack_from('<I',data,12)[0]
        self.doc=d=json.loads(data[20:20+length])
        self.bin=data[28+length:]
        require(not (d.get('animations') or d.get('skins') or
                     any(p.get('targets') for m in d['meshes'] for p in m['primitives'])),
                'Choose an unanimated static mesh without skinning or morph targets.')
        if geometry:
            self.unsupported=True
            if len(d['meshes'])!=1 or len(d['meshes'][0]['primitives'])!=1:
                return
            p=d['meshes'][0]['primitives'][0]
            if 'indices' not in p or p.get('mode',4)!=4 or d['accessors'][p['indices']]['count']>600000:
                return
            self.mat=d['materials'][p['material']] if 'material' in p else {}
            self.xyz=self.array(p['attributes']['POSITION'],3)[self.array(p['indices'],1).reshape(-1,3)]
            self.unsupported=False
            return
        require(len(d['meshes'])==1 and len(d['meshes'][0]['primitives'])==1,
                'Use a single static surface material or first transfer the high mesh onto one atlas.')
        p=d['meshes'][0]['primitives'][0]
        a=p['attributes']
        require('TEXCOORD_0' in a and 'COLOR_0' not in a and 'material' in p,
                'Use a UV-textured copy. For vertex colors, enable high-to-low transfer first.')
        self.mat=d['materials'][p['material']]
        self.pbr=self.mat['pbrMetallicRoughness']
        tex=self.pbr.get('baseColorTexture')
        require(tex and self.pbr.get('baseColorFactor',[1]*4)==[1]*4,
                'Use a textured material without a color multiplier.')
        self.base=self.image(tex)
        self.n=self.base.width
        require(self.base.size==(self.n,self.n) and 128<=self.n<=2048,
                'Use a square base color atlas from 128 to 2048 pixels.')
        idx=self.array(p['indices'],1).reshape(-1,3)
        require(len(idx)<=200000,'Reduce to 200,000 triangles before processing maps.')
        self.xyz=self.array(a['POSITION'],3)[idx]
        self.uv=self.array(a['TEXCOORD_0'],2)[idx]
        require(np.isfinite(self.uv).all() and self.uv.min()>=0 and self.uv.max()<=1,
                'Use a non-repeating atlas within the first UV tile.')
        self.norm=self.array(a['NORMAL'],3)[idx] if 'NORMAL' in a else None

    def view(self,i):
        v=self.doc['bufferViews'][i]
        start=v.get('byteOffset',0)
        return memoryview(self.bin)[start:start+v['byteLength']]

    def array(self,i,n):
        a=self.doc['accessors'][i]
        v=self.doc['bufferViews'][a['bufferView']]
        dt=np.dtype({5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']])
        return np.ndarray((a['count'],n),dtype=dt,buffer=self.view(a['bufferView']),
                          offset=a.get('byteOffset',0),strides=(v.get('byteStride',n*dt.itemsize),dt.itemsize))

    def image(self,tex):
        require(tex.get('texCoord',0)==0 and not tex.get('extensions'),'Use a single untransformed UV set.')
        i=self.doc['images'][self.doc['textures'][tex['index']]['source']]
        pic=Image.open(io.BytesIO(self.view(i['bufferView'])))
        require(max(pic.size)<=4096,'Use textures no larger than 4096.')
        require('A' not in pic.getbands() or pic.getchannel('A').getextrema()==(255,255),
                'Use an opaque surface for map processing.')
        return pic.convert('RGB')

    def bind(self,pic,name):
        buf=io.BytesIO()
        pic.save(buf,format='PNG')
        data=buf.getvalue()
        d=self.doc
        self.bin+=bytes(-len(self.bin)%4)
        d['bufferViews'].append(dict(buffer=0,byteOffset=len(self.bin),byteLength=len(data)))
        self.bin+=data
        d['images'].append(dict(bufferView=len(d['bufferViews'])-1,mimeType='image/png',name=name))
        d['textures'].append(dict(source=len(d['images'])-1))
        return dict(index=len(d['textures'])-1)

    def save(self,file):
        self.doc['buffers'][0]['byteLength']=len(self.bin)
        js=json.dumps(self.doc,separators=(',',':')).encode()
        js+=b' '*(-len(js)%4)
        binary=self.bin+bytes(-len(self.bin)%4)
        Path(file).write_bytes(struct.pack('<4s4I',b'glTF',2,28+len(js)+len(binary),len(js),0x4e4f534a)
                               +js+struct.pack('<2I',len(binary),0x004e4942)+binary)


def unit(a):
    return a/np.maximum(np.linalg.norm(a,axis=-1,keepdims=True),1e-12)


def atlas(s):
    n=s.n
    owner=np.full(n*n,-1,np.int32)
    weights=np.zeros((n*n,3),'f')
    for i,f,w in raster(s.uv,n):
        # Shared triangle edges are allowed. Reject competing island interiors.
        interior=np.min(w,axis=1)>1e-5
        hit=i[interior]
        require(not ((weights[hit].min(1)>1e-5).any() or len(np.unique(hit))!=len(hit)),
                'Overlapping UVs. Transfer onto a fresh atlas first.')
        owner[i]=f
        weights[i]=w
    ids=np.flatnonzero(owner>=0)
    require(len(ids)>0,'Empty UV map.')
    f=owner[ids]
    def interpolate(values):
        return np.einsum('ij,ijk->ik',weights[ids],values[f])
    a,b,c=s.xyz.transpose(1,0,2)
    normals=unit(np.cross(b-a,c-a))[f]
    return ids,interpolate(s.xyz),normals,unit(interpolate(s.norm)) if s.norm is not None else normals


def camera(yaw,pitch):
    a,b=np.deg2rad([yaw,pitch])
    eye=np.array([np.cos(a)*np.cos(b),np.sin(b),-np.sin(a)*np.cos(b)],'f')
    right=np.array([-np.sin(a),0,-np.cos(a)],'f')
    return np.stack([right,np.cross(right,eye),eye],axis=1)


def frame(xyz,cam,aspect=1,zoom=1,dx=0,dy=0):
    p=xyz@cam
    low=p.reshape(-1,3).min(0)
    high=p.reshape(-1,3).max(0)
    scale=zoom/max((high[0]-low[0])/aspect,high[1]-low[1])
    return (low+high)/2,np.array([scale/aspect,scale,scale],'f'),np.array([.5+dx,.5+dy,0],'f')


def depth_map(tris,n):
    depth=np.full(n*n,-np.inf,'f')
    for ids,f,w in raster(tris[:,:,:2],n):
        np.maximum.at(depth,ids,np.einsum('ij,ij->i',tris[f,:,2],w))
    return depth.reshape(n,n)


def visibility(p,depth):
    n=len(depth)
    x,y=(p[:,:2]*n-.5).T
    z=nd.map_coordinates(depth,(y,x),order=0,cval=-np.inf)
    return np.isfinite(z)&(np.abs(p[:,2]-z)<3/n)


def gutter(values,n,ids):
    mask=np.zeros(n*n,bool)
    mask[ids]=True
    dist,nearest=nd.distance_transform_edt(~mask.reshape(n,n),return_indices=True)
    k=(dist>0)&(dist<=5)
    values[k]=values[nearest[0][k],nearest[1][k]]
    return values


def observe(s,cfg,view,n,calibration):
    views.cfg=dict(engine='triposr',single=view.get('single',False),segment=cfg.get('segment'),
                   isolation=view['isolation'],threshold=view['threshold'])
    crop,method=views.foreground(view['file'])
    tr=views.cfg['transform']
    cam=camera(view['yaw'],view['pitch'])
    if calibration:
        # Full frame, shared orthographic width in mesh units. Never refit
        # a side camera independently to the current (possibly wrong) depth.
        w,h=tr['maskSize']
        tr['crop']=[0,0,w,h]
        center=np.asarray(calibration['center'],'f')@cam
        scale=np.array([1,w/h,1],'f')*view['zoom']/calibration['width']
        origin=np.array([.5+view['dx'],.5+view['dy'],0],'f')
        alpha=views.cfg['mask']
    else:
        center,scale,origin=frame(s.xyz,cam,crop.width/crop.height,view['zoom'],view['dx'],view['dy'])
        alpha=crop.getchannel('A')
    return cam,center,scale,origin,np.asarray(alpha.resize((n,n)))>96,tr,method


def project(s,cfg,stats):
    ids,points,faces,smooth=atlas(s)
    color=np.zeros_like(points)
    total=np.zeros(len(ids),'f')
    confidence=np.zeros(len(ids),'f')
    stats['views']=[]
    for view in cfg['photos']:
        cam,center,scale,origin,mask,tr,method=observe(s,cfg,view,1024,cfg.get('calibration'))
        def transform(x):
            return (x@cam-center)*scale+origin
        depth=depth_map(transform(s.xyz),1024)
        # Penalize geometry outside the crop as well as silhouette disagreement.
        silhouette=np.isfinite(depth)
        overlap=(silhouette&mask).sum()/max(1,(silhouette|mask).sum())
        outside=np.maximum(0,np.abs(transform(s.xyz)[:,:,:2]-.5)-.5).max()
        score=float(overlap*max(0,1-2*outside))
        row=dict(transform=tr,mask=method,score=round(score,4),yaw=view['yaw'],pitch=view['pitch'],
                 center=center.tolist(),scale=scale.tolist(),origin=origin.tolist())
        stats['views'].append(row)
        if score<.58:
            stats['warnings'].append('Skipped a poorly aligned photo (silhouette score %.2f).'%score)
            continue
        if score<.78:
            stats['warnings'].append('Weak alignment (%.2f). Check the projected edges.'%score)
        p=transform(points)
        facing=np.minimum(faces@cam[:,2],smooth@cam[:,2])
        vis=visibility(p,depth)&(facing>.16)
        # Map the crop back to original EXIF-oriented pixels, bypassing the encoder resample.
        uv=p[:,:2]
        x,y=(uv*1024-.5).T
        dist=nd.distance_transform_edt(np.pad(mask,1))[1:-1,1:-1]
        edge=nd.map_coordinates(dist,(y,x),order=1,cval=0)
        w=vis*np.clip((facing-.16)/.48,0,1)*np.clip(edge/15,0,1)*min(1,score/.78)
        x0,y0,x1,y1=tr['crop']
        pix=(uv*[x1-x0,y1-y0]+[x0,y0])*np.array(tr['oriented'])/tr['maskSize']-.5
        with Image.open(view['file']) as src:
            image=np.asarray(ImageOps.exif_transpose(src).convert('RGBA'))
        for ch in [3,0,1,2]:
            value=nd.map_coordinates(image[:,:,ch],pix[:,::-1].T,order=1,cval=0).astype('f')/255
            if ch==3:
                w*=value
                vote=w*facing**2
            else:
                color[:,ch]+=value**2.2*vote
        row['visibleTexels']=int(np.sum(w>.01))
        total+=vote
        confidence=np.maximum(confidence,w)
    require(np.count_nonzero(total)>.005*len(ids),'No usable photo alignment. Check the view angles and foreground masks.')
    base=np.array(s.base)
    original=(base.reshape(-1,3)[ids]/255.)**2.2
    blended=original+(color/np.maximum(total[:,None],1e-10)-original)*confidence[:,None]
    base.reshape(-1,3)[ids]=np.rint(np.clip(blended,0,1)**(1/2.2)*255)
    stats['coverage']=round(float(np.mean(confidence>.01)),4)
    s.pbr['baseColorTexture']=s.bind(Image.fromarray(gutter(base,s.n,ids)),'Photo color')
    stats['warnings'].append('Unseen and grazing surfaces retain the previous texture. Verify camera direction on symmetric shapes.')


def spatial_average(points,values,sigma):
    # Filter in object space to avoid lighting discontinuities at UV chart edges.
    coords=1+(points-points.min(0))*(93/max(float(np.ptp(points,axis=0).max()),1e-8))
    cells=np.rint(coords).astype(int).T
    index=np.ravel_multi_index(cells,(96,96,96))
    def sample(w):
        volume=np.bincount(index,weights=w,minlength=96**3).reshape(96,96,96).astype('f')
        return nd.map_coordinates(nd.gaussian_filter(volume,sigma),coords.T,order=1)
    return sample(values)/np.maximum(1e-8,sample(None))


def pbr(s,cfg,stats):
    ids,pts,_,normal=atlas(s)
    n=s.n
    # Low-frequency screen-space visibility from a fixed set of object-space directions.
    visible=np.zeros(len(pts),'f')
    weight=np.zeros_like(visible)
    for i in range(12):
        cam=camera(i*137.508,math.degrees(math.asin((2*i+1)/12-1)))
        center,scale,origin=frame(s.xyz,cam,zoom=.97)
        z=depth_map((s.xyz@cam-center)*scale+origin,384)
        w=np.maximum(0,normal@cam[:,2])
        visible+=w*visibility((pts@cam-center)*scale+origin,z)
        weight+=w
    ao=np.ones(n*n,'f')
    ao[ids]=.48+.52*spatial_average(pts,visible/np.maximum(weight,1e-6),.85)
    ao=gutter(ao.reshape(n,n),n,ids)
    base=np.array(s.base,dtype='f')/255
    if cfg['delight']:
        # Estimate broad achromatic attenuation on covered pixels only. Limit color shifts.
        y=base@np.array([.2126,.7152,.0722],'f')
        low=spatial_average(pts,y.flat[ids],2.4)
        reference=np.percentile(low,65)
        gain=np.clip((reference+.06)/(low+.06),1,1.34)
        base.reshape(-1,3)[ids]=np.clip(base.reshape(-1,3)[ids]*(1+cfg['delight']*(gain-1))[:,None],0,1)
        base=gutter(base,n,ids)
        stats['warnings'].append('Delighting is approximate. Dark paint and real shadow can be confused.')
    rough,metal={'matte':(.8,0),'ceramic':(.28,0),'plastic':(.44,0),'metal':(.33,1),'wood':(.66,0)}[cfg['preset']]
    if 'normalTexture' in s.mat:
        normal_map=s.image(s.mat['normalTexture'])
    else:
        normal_map=Image.new('RGB',(n,n),(128,128,255))
        stats['warnings'].append('Flat tangent normal used. Enable high-to-low transfer for geometry detail.')
    maps={'BaseColor':Image.fromarray(np.rint(base*255).astype('uint8')),
          'Roughness':Image.new('L',(n,n),round(rough*255)),
          'Metallic':Image.new('L',(n,n),round(metal*255)),
          'AO':Image.fromarray(np.rint(ao*255).astype('uint8')),'Normal':normal_map}
    maps['ORM']=Image.merge('RGB',(maps['AO'],maps['Roughness'],maps['Metallic']))
    for name,pic in maps.items():
        pic.save(Path(cfg['output']).with_name(name+'.png'))
    orm=s.bind(maps['ORM'],'Estimated occlusion roughness metallic')
    s.pbr.update(baseColorTexture=s.bind(maps['BaseColor'],'Base color'),roughnessFactor=1,metallicFactor=1,
                 metallicRoughnessTexture=orm)
    s.mat['occlusionTexture']=orm
    if 'normalTexture' not in s.mat:
        s.mat['normalTexture']=s.bind(normal_map,'Tangent normal')
    stats['warnings'].append('Estimated '+cfg['preset']+' roughness and metallic values. AO approximated from 12 directions.')
    stats.update(preset=cfg['preset'],roughness=rough,metallic=metal,delight=cfg['delight'])


if __name__=='__main__':
    cfg=json.loads(Path(sys.argv[1]).read_text(encoding='utf8'))
    stats=dict(warnings=[])
    surface=Surface(cfg['source'],cfg['stage']=='Geometry')
    if cfg['stage']=='Geometry':
        from studio_geometry import fit
        fit(surface,cfg,stats,observe,depth_map,unit)
    elif cfg['stage']=='Photo':
        project(surface,cfg,stats)
    else:
        pbr(surface,cfg,stats)
    if stats.get('accepted') is False:
        import shutil
        shutil.copyfile(cfg['source'],cfg['output'])
    else:
        surface.save(cfg['output'])
    if os.name=='nt':
        import ctypes as c
        counters=(c.c_size_t*12)()
        if c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1),c.byref(counters),c.sizeof(counters)):
            stats['peakWorkingSetMB']=round(counters[1]/1048576)
    print('HUB_RESULT '+json.dumps(stats),flush=True)
