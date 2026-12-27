"""Run with Blender -b --factory-startup --offline-mode --python-exit-code 1 -P scripts/verify-lod.py."""
import bpy, numpy as np, json, sys, runpy, tempfile
from pathlib import Path

ops=bpy.ops
with tempfile.TemporaryDirectory() as root:
    root=Path(root)
    ops.wm.read_factory_settings(use_empty=True)
    # Corrugated panel with a real perimeter. Preserve both the opening and paint.
    ops.mesh.primitive_grid_add(x_subdivisions=96,y_subdivisions=96,size=2)
    obj=bpy.context.object
    mesh=obj.data
    for v in mesh.vertices:
        x,y,z=v.co
        v.co.z=.016*np.sin(32*x)*np.cos(24*y)
    for face in mesh.polygons:
        face.use_smooth=True
    mat=bpy.data.materials.new('Ochre')
    mat.use_nodes=True
    mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=(.65,.23,.04,1)
    obj.data.materials.append(mat)
    source=str(root/'panel.glb')
    output=str(root/'reduced.glb')
    ops.export_scene.gltf(filepath=source,export_format='GLB')
    cfg=dict(source=source,output=output,target=3600,transfer=True,quads=True)
    file=root/'test.json'
    file.write_text(json.dumps(cfg))
    sys.argv.append(str(file))
    state=runpy.run_path(str(Path(__file__).resolve().parents[1]/'electron/helpers/studio_lod.py'))
    stats=state['stats']
    assert stats['boundaryLoops']==1 and stats['components']==1 and stats['triangles']<=3700
    assert stats['quads']>0 and (root/'Quad.obj').exists()
    ops.wm.read_factory_settings(use_empty=True)
    ops.import_scene.gltf(filepath=output)
    obj=next(o for o in bpy.context.scene.objects if o.type=='MESH')
    nodes=obj.data.materials[0].node_tree.nodes
    shader=next(n for n in nodes if n.type=='BSDF_PRINCIPLED')
    assert shader.inputs['Normal'].links[0].from_node.type=='NORMAL_MAP'
    def pixels(name):
        im=next(n.image for n in nodes if n.type=='TEX_IMAGE' and n.image.colorspace_settings.name==name)
        data=np.empty(len(im.pixels),'f')
        im.pixels.foreach_get(data)
        return data.reshape(-1,4)[:,:3]
    normal=pixels('Non-Color')
    color=pixels('sRGB')
    valid=color[:,0]>.3
    assert valid.mean()>.1 and np.mean(color[valid,1])>.1
    assert np.std(normal[valid,0])>.02 and np.mean(normal[valid,2])>.85
    print('Relief, open perimeter, color and normal transfer verified',valid.mean(),normal[valid,0].std())
