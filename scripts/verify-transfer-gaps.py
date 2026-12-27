"""Blender headless. Two closely spaced surfaces, a recess and black paint."""
import bpy, runpy, tempfile, sys, json
from pathlib import Path
import numpy as np

ops=bpy.ops
ops.wm.read_factory_settings(use_empty=True)
# Both sheets face up so an oversized cage can paint the lower one red.
ops.mesh.primitive_grid_add(x_subdivisions=48,y_subdivisions=48,size=2)
obj=bpy.context.object
for v in obj.data.vertices:
    v.co.z=-.08*np.exp(-20*(v.co.x**2+v.co.y**2))
for name,color in [('Ink',(0,0,0,1)),('Green',(0,1,0,1)),('Red',(1,0,0,1))]:
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=color
    obj.data.materials.append(mat)
for face in obj.data.polygons:
    face.use_smooth=True
    face.material_index=int(face.center.x>0)
upper=obj.copy()
upper.data=obj.data.copy()
bpy.context.collection.objects.link(upper)
upper.location.z=.012
for face in upper.data.polygons:
    face.material_index=2
upper.select_set(True)
ops.object.join()
with tempfile.TemporaryDirectory() as root:
    folder=Path(root)
    src=str(folder/'high.glb')
    ops.export_scene.gltf(filepath=src,export_format='GLB')
    cfg=folder/'job.json'
    cfg.write_text(json.dumps(dict(source=src,output=str(folder/'low.glb'),transfer=True,target=0,quads=False)))
    sys.argv.append(str(cfg))
    state=runpy.run_path(str(Path(__file__).resolve().parents[1]/'electron/helpers/studio_lod.py'))
    stats=state['stats']
    assert stats['components']==stats['boundaryLoops']==2 and not stats['uncoveredAfterPadding']
    mesh=state['low'].data
    image=bpy.data.images['TransferColor']
    pixels=np.empty(1024*1024*4,'f')
    image.pixels.foreach_get(pixels)
    rgb=pixels.reshape(-1,4)[:,:3]
    uv=state['triangles'](mesh)
    xyz=np.array([[mesh.vertices[i].co[:] for i in t.vertices] for t in mesh.loop_triangles])
    counts=np.zeros(3,int)
    for ids,f,w in state['raster'](uv,1024):
        x,y,z=np.einsum('ij,ijk->ik',w,xyz[f]).T
        above=z+.08*np.exp(-20*(x*x+y*y))>.006
        for k,mask in enumerate([~above&(x<-.06),~above&(x>.06),above]):
            target=np.array([[0,0,0],[0,1,0],[1,0,0]])[k]
            counts[k]+=mask.sum()
            if mask.any():
                assert np.mean(np.max(abs(rgb[ids[mask]]-target),axis=1)<.02)>.99
    assert counts.min()>10000
    print('Black, green and red samples verified',counts)
