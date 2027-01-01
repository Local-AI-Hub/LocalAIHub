# SPDX-License-Identifier: GPL-3.0-or-later
"""Sample a packed snapshot and bake independent texture pages on CPU."""
import bpy, json, sys, struct
from pathlib import Path
from mathutils import Vector

base = Path(sys.argv[-1])
job = json.loads((base / "input.json").read_text(encoding="utf8"))
bpy.ops.wm.open_mainfile(filepath=str(base / "snapshot.blend"), load_ui=False, use_scripts=False)
if bpy.data.libraries or any(bpy.utils.blend_paths(absolute=True, packed=False)):
    print("HUB_PACK", flush=True)
    raise ValueError("Pack dependencies")
scene = bpy.data.scenes[job["scene"]]
bpy.context.window.scene = scene
scene.frame_set(job["frame"])
graph = bpy.context.evaluated_depsgraph_get()
scale = scene.unit_settings.scale_length
plan = job.get("plan")
out = base / "pages"
out.mkdir()
items = []
warnings = set()
lights = []
objects = {}
triangles = 0
for obj in scene.objects:
    if obj.hide_render:
        continue
    if obj.type == "LIGHT":
        lights.append(dict(name=obj.name, kind=obj.data.type, watts=obj.data.energy,position=list(obj.evaluated_get(graph).matrix_world.translation*scale)))
        continue
    if obj.type != "MESH":
        if obj.type not in ("ARMATURE", "CAMERA", "EMPTY") or obj.is_instancer:
            warnings.add("Only visible mesh objects are converted. Realize instances and convert curves first.")
        continue
    ev = obj.evaluated_get(graph)
    if not ev.data.polygons:
        continue
    corners = [ev.matrix_world @ Vector(p)*scale for p in ev.bound_box]
    lo, hi = [[fn(p[i] for p in corners) for i in range(3)] for fn in (min, max)]
    count = sum(len(f.vertices)-2 for f in ev.data.polygons)
    cast = bool(obj.find_armature())
    items.append(dict(name=obj.name, collections=[c.name for c in obj.users_collection],
                      materials=[m.name for m in ev.material_slots], triangles=count, bounds=[lo,hi], cast=cast))
    objects[obj.name] = obj
    if plan and obj.name in plan["include"]:
        triangles += count
        if triangles > 2000000:
            raise ValueError("Reduce geometry")
if not plan:
    info = dict(objects=items, lights=lights, scale=scale, warnings=sorted(warnings))
    (out/"inspection.json").write_text(json.dumps(info, allow_nan=False), encoding="utf8")
    sys.exit(0)

# Freeze evaluated geometry in world meters, relative to its original pivot.
originals = list(scene.objects)
copies = []
groups = {}
records = []
for index, name in enumerate(plan["include"]):
    ev = objects[name].evaluated_get(graph)
    mesh = bpy.data.meshes.new_from_object(ev, depsgraph=graph)
    mat = ev.matrix_world.copy()
    origin = mat.translation.copy()
    mat.translation = (0,0,0)
    mesh.transform(mat)
    if mat.determinant() < 0:
        mesh.flip_normals()
    mats = [slot.material for slot in ev.material_slots] or [None]
    copies.append((mesh, origin, mats))
for obj in originals:
    if obj.type != "LIGHT":
        obj.hide_render = True
bpy.ops.object.select_all(action="DESELECT")
for i,(mesh, origin, mats) in enumerate(copies):
    obj = bpy.data.objects.new("Surface", mesh)
    scene.collection.objects.link(obj)
    obj.location = origin
    group = plan["pages"][i]
    groups.setdefault(group, []).append(obj)
    for k,source in enumerate(mats):
        m = source.copy() if source else bpy.data.materials.new("Default")
        had_nodes = m.use_nodes
        m.use_nodes = True
        tree = m.node_tree
        bsdf = next((n for n in tree.nodes if n.type=="BSDF_PRINCIPLED"), None)
        output = next((n for n in tree.nodes if n.type=="OUTPUT_MATERIAL" and n.is_active_output), None)
        if not bsdf or not output:
            raise ValueError("Use Principled BSDF materials")
        if not had_nodes:
            bsdf.inputs["Base Color"].default_value = m.diffuse_color
            bsdf.inputs["Roughness"].default_value = m.roughness
            bsdf.inputs["Metallic"].default_value = m.metallic
        if not output.inputs[0].links or output.inputs[0].links[0].from_node != bsdf:
            raise ValueError("Unsupported surface graph")
        if k < len(mesh.materials):
            mesh.materials[k] = m
        else:
            mesh.materials.append(m)
    uv = mesh.uv_layers
    if uv and uv.active_index:
        active_uv = uv.active
        for layer in list(uv):
            if layer != active_uv:
                uv.remove(layer)
    while len(uv)>1:
        uv.remove(uv[-1])
    if not uv:
        uv.new(name="Original")
    uv.new(name="Atlas")
    uv.active_index=1
    uv[0].active_render=True
    records.append(dict(origin=list(origin*scale),page=group,surfaces=[]))

scene.render.engine="CYCLES"
scene.cycles.device="CPU"
scene.cycles.samples=plan["samples"]
scene.cycles.max_bounces=2
scene.cycles.use_denoising=False
scene.render.bake.use_selected_to_active=False
scene.render.bake.use_clear=True
scene.render.bake.target="IMAGE_TEXTURES"
scene.render.bake.margin=2
scene.render.bake.use_pass_direct=True
scene.render.bake.use_pass_indirect=True
scene.render.bake.use_pass_color=True
switches=[scene.objects[n] for n in plan["switchedLights"]]
if any(o.type!="LIGHT" or o.hide_render for o in switches):
    raise ValueError("Select visible lights")
for page, members in groups.items():
    bpy.ops.object.select_all(action="DESELECT")
    for o in members:
        o.select_set(True)
    bpy.context.view_layer.objects.active=members[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=.015, margin_method='FRACTION')
    bpy.ops.object.mode_set(mode="OBJECT")
    for channel in ["Base Color","Roughness","Metallic","Normal","Light"]+(["Off"] if switches else []):
        for light in switches:
            light.hide_render=channel=="Off"
        print("HUB_PAGE",page,channel,flush=True)
        size=plan["resolution"]
        image=bpy.data.images.new("Page",width=size,height=size,alpha=False)
        if channel not in ("Base Color","Light","Off"):
            image.colorspace_settings.name="Non-Color"
        restore=[]
        for o in members:
            for m in o.data.materials:
                tree=m.node_tree
                dest=tree.nodes.new("ShaderNodeTexImage")
                dest.image=image
                tree.nodes.active=dest
                output=next(n for n in tree.nodes if n.type=="OUTPUT_MATERIAL" and n.is_active_output)
                link=output.inputs[0].links[0].from_socket
                emit=None
                if channel not in ("Normal","Light","Off"):
                    src=link.node.inputs[channel]
                    emit=tree.nodes.new("ShaderNodeEmission")
                    if src.links:
                        tree.links.new(src.links[0].from_socket,emit.inputs[0])
                    else:
                        v=src.default_value
                        emit.inputs[0].default_value=(v,v,v,1) if isinstance(v,float) else v
                    tree.links.new(emit.outputs[0],output.inputs[0])
                tree.nodes.active=dest
                restore.append((tree,dest,emit,output,link))
        kind={"Normal":"NORMAL","Light":"DIFFUSE","Off":"DIFFUSE"}.get(channel,"EMIT")
        if 'FINISHED' not in bpy.ops.object.bake(type=kind,normal_space='TANGENT'):
            raise ValueError("Bake failed")
        image.filepath_raw=str(out/(str(page)+"_"+channel.replace(" ","")+".png"))
        image.file_format="PNG"
        image.save()
        for tree,dest,emit,output,link in restore:
            tree.nodes.remove(dest)
            if emit:
                tree.nodes.remove(emit)
                tree.links.new(link,output.inputs[0])
        bpy.data.images.remove(image)

(out/"lights.json").write_text(json.dumps([l for l in lights if l["kind"]=="POINT"][:64],allow_nan=False),encoding="utf8")
with (out/"geometry.bin").open("wb") as stream:
    for rec,(mesh,_,_) in zip(records,copies):
        mesh.calc_loop_triangles()
        slots={}
        for tri in mesh.loop_triangles:
            slots.setdefault(tri.material_index,[]).append(tri)
        uv,atlas=mesh.uv_layers[:2]
        normals=mesh.corner_normals
        for slot,tris in slots.items():
            rec["surfaces"].append(dict(slot=slot,count=len(tris)*3))
            for tri in tris:
                for li in reversed(tri.loops):
                    p=mesh.vertices[mesh.loops[li].vertex_index].co*scale
                    n=normals[li].vector
                    u,v=uv.data[li].uv
                    a,b=atlas.data[li].uv
                    stream.write(struct.pack("<10f",p.x,p.z,-p.y,n.x,n.z,-n.y,u,1-v,a,1-b))
(out/"geometry.json").write_text(json.dumps(records,allow_nan=False),encoding="utf8")

