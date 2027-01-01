# SPDX-License-Identifier: GPL-3.0-or-later
"""Read evaluated animation in the background process, without saving a scene."""
import bpy
from mathutils import Vector

def probe(spec, progress):
    result = evaluate(spec, progress)
    result["others"] = [evaluate(a, lambda n: None) for a in spec["actors"]]
    return result

def evaluate(spec, progress):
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
        targets = {}
        budget = 64
        for name in spec["targets"]:
            item = scene.objects[name].evaluated_get(graph)
            m = item.matrix_world
            target = dict(position=list(m.translation*scale), rotation=list(m.to_quaternion()))
            if name in spec["colliders"] and item.type == "MESH" and len(item.data.vertices):
                corners = [m @ Vector(c)*scale for c in item.bound_box]
                target["bounds"] = [[fn(p[i] for p in corners) for i in range(3)] for fn in (min,max)]
                target["distances"] = {}
                for role,b in sample.items():
                    p = Vector(b["position"])
                    if not all(lo <= x <= hi for lo,x,hi in zip(target["bounds"][0],p,target["bounds"][1])):
                        continue
                    if not budget or abs(m.determinant()) < 1e-10:
                        break
                    budget -= 1
                    hit,q,normal,_ = item.closest_point_on_mesh(m.inverted_safe() @ (p/scale))
                    if hit:
                        delta = p - (m @ q)*scale
                        normal = m.to_3x3().inverted_safe().transposed() @ normal
                        target["distances"][role] = delta.length if delta.dot(normal)<0 else -delta.length
            targets[name] = target
        face = {}
        for index,ref in enumerate(spec["references"]):
            if ref.get("shape") and ref["start"] <= frame <= ref["end"]:
                keys = getattr(scene.objects[ref["object"]].data,"shape_keys",None)
                if keys and ref["shape"] in keys.key_blocks:
                    face[index] = keys.evaluated_get(graph).key_blocks[ref["shape"]].value
        rows.append(dict(frame=frame, joints=sample, plane=plane, targets=targets, face=face))
        if len(rows)%10 == 0:
            progress(len(rows))
    return dict(fps=scene.render.fps/scene.render.fps_base, scale=scale, rows=rows)
