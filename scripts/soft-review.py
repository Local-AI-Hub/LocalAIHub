"""Fresh Blender process, disconnected source paths, independent PC2 reader."""
import bpy,sys,json,struct,hashlib,numpy as np
from pathlib import Path

def check_target(root,scene,name,cache,start,end,uv):
    obj=scene.objects[name]
    hair=obj.type=='CURVES'
    def attributes(data):
        assert data.materials[0].name=='Satin'
        assert np.allclose(data.materials[0].diffuse_color,[.2,.4,.8,1])
        if hair:
            assert [x.value for x in data.curve_offset_data]==[0,6,12,18,24]
            assert np.allclose([p.radius for p in data.points],[.003-.0003*(i%6) for i in range(24)])
            assert np.allclose([v.value for v in data.attributes['strand-weight'].data],np.arange(24)/24)
        else:
            assert uv[name] and np.array_equal([[list(v.uv) for v in layer.data] for layer in data.uv_layers],uv[name])
    attributes(obj.data)
    if not hair:
        finish=obj.modifiers['Finish']
        assert finish.type=='SOLIDIFY' and finish.show_viewport and abs(finish.thickness-.001)<1e-7
        # Compare the pre-thickness surface with its matching point cache.
        finish.show_viewport=False
    def positions(o):
        return np.array([p.position[:] for p in o.data.points] if hair else [v.co[:] for v in o.data.vertices])
    base=positions(obj)
    data=(root/cache).read_bytes()
    magic,version,n,first,step,count=struct.unpack('<12siiffi',data[:32])
    assert magic==b'POINTCACHE2\0' and version==1 and n==len(base) and first==start and step==1 and count==end-start+1
    samples=np.frombuffer(data,dtype='<f4',offset=32).reshape(count,n,3)
    actual=[]
    errors=[]
    for f in [end,start,(start+end)//2,start-1,end+1]:
        scene.frame_set(f)
        ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        attributes(ev.data)
        expected=base if f<start or f>end else samples[f-start]
        xyz=positions(ev)
        errors.append(float(np.max(abs(xyz-expected))))
        assert errors[-1]<1e-5,(name,f,errors[-1])
        if start<=f<=end:actual.append(xyz)
    motion=float(np.linalg.norm(np.ptp(actual,axis=0),axis=1).max())
    assert motion>.001,(name,'static fallback',motion)
    print('Relocated',name,cache,start,end,'max error',max(errors),'motion',motion,flush=True)

root=Path(sys.argv[-1])
manifest=json.loads((root/'manifest.json').read_text())
spec=manifest['spec']
uv=json.loads((root.parent/'fixture.json').read_text())
bpy.ops.wm.open_mainfile(filepath=str(root/'scene.blend'),load_ui=False,use_scripts=False)
scene=bpy.context.scene
expected={'motion.pc2':manifest['sha256'],**manifest['layers']}
paths=[m.filepath for o in scene.objects for m in o.modifiers if m.type=='MESH_CACHE']
assert sorted(paths)==sorted('//'+k for k in expected),paths
for key,digest in expected.items():
    p=root/key
    if not p.is_file():raise RuntimeError('Missing required PC2: '+key)
    assert hashlib.sha256(p.read_bytes()).hexdigest()==digest
check_target(root,scene,spec['bake']['target'],'motion.pc2',spec['start'],spec['end'],uv)
if manifest['layers']:
    check_target(root,scene,'Sheet','layer0.pc2',2,8,uv)
