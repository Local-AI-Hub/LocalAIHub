"""Measure evaluated contacts and render selected frames from a saved action."""
import bpy,json,sys,math
from pathlib import Path
from mathutils import Vector
source,folder=sys.argv[sys.argv.index('--')+1:]
plan=json.loads(Path(source).read_text(encoding='utf-8-sig'))
out=Path(folder).resolve()
out.mkdir()
sc=bpy.context.scene
rig=bpy.data.objects[plan['rig']]
frames=[]
for f in range(sc.frame_start,sc.frame_end+1):
    sc.frame_set(f)
    bones=rig.evaluated_get(bpy.context.evaluated_depsgraph_get()).pose.bones
    def pos(key):return bones[plan['bones'][key]].head.copy()
    row={'frame':f}
    for suffix in ['.L','.R']:
        knee=pos('knee'+suffix)
        ankle=pos('ankle'+suffix)
        row['knee'+suffix]=math.degrees((pos('hip'+suffix)-knee).angle(ankle-knee))
        row['ankle'+suffix]=list(ankle)
    frames.append(row)
(out/'measurements.json').write_text(json.dumps(frames,indent=2))
for side in ['ankle.L','ankle.R']:
    for first,last in plan.get('contacts',{}).get(side,[]):
        segment=[Vector(r[side]) for r in frames if first<=r['frame']<=last]
        if not segment:raise ValueError('Check contact frame range')
        print(side,first,last,'maximum displacement',max((v-segment[0]).length for v in segment))
if sc.camera and plan.get('review'):
    sc.render.engine='BLENDER_WORKBENCH'
    sc.render.resolution_x,sc.render.resolution_y,sc.render.resolution_percentage=480,640,100
    sc.render.image_settings.file_format='PNG'
    for f in plan['review']:
        sc.frame_set(f)
        sc.render.filepath=str(out/f'pose-{f:06d}.png')
        bpy.ops.render.render(write_still=True)
else:
    print('Measurements only. To render, supply a scene camera and review frames.')
