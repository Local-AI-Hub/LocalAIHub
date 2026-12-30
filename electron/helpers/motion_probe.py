# SPDX-License-Identifier: GPL-3.0-or-later
"""Read evaluated animation in the background process, without saving a scene."""
import bpy
from mathutils import Vector

def probe(spec, progress):
    scene = bpy.data.scenes[spec["scene"]]
    bpy.context.window.scene = scene
    rig = scene.objects[spec["actor"]]
    if rig.type != 'ARMATURE':
        raise ValueError("Select an armature")
    scale = scene.unit_settings.scale_length
    support = spec.get("surface")
    rows = []
    for frame in range(spec["start"], spec["end"]+1):
        scene.frame_set(frame)
        graph = bpy.context.evaluated_depsgraph_get()
        obj = rig.evaluated_get(graph)
        sample = {}
        for role, name in spec["map"].items():
            bone = obj.pose.bones.get(name)
            if bone is None:
                raise ValueError("Unmapped bone")
            matrix = obj.matrix_world @ bone.matrix
            rest = bone.bone.matrix_local
            posed = bone.matrix
            if bone.parent:
                rest = bone.parent.bone.matrix_local.inverted_safe() @ rest
                posed = bone.parent.matrix.inverted_safe() @ posed
            delta = rest.to_quaternion().rotation_difference(posed.to_quaternion())
            sample[role] = dict(position=list(matrix.translation*scale), rotation=list(matrix.to_quaternion()),
                                local=list(delta))
        if support:
            m = scene.objects[support].evaluated_get(graph).matrix_world
            normal = (m.to_3x3().inverted_safe().transposed() @ Vector((0,0,1))).normalized()
            plane = dict(normal=list(normal), point=list(m.translation*scale),
                         rotation=list(m.to_quaternion()))
        else:
            plane = spec["plane"]
        rows.append(dict(frame=frame, joints=sample, plane=plane))
        if len(rows)%10 == 0:
            progress(len(rows))
    return dict(fps=scene.render.fps/scene.render.fps_base, scale=scale, rows=rows)
