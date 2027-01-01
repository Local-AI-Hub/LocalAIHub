# SPDX-License-Identifier: GPL-3.0-or-later
import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.name="Room"
scene.world=bpy.data.worlds.new("World")
scene.world.color=(.12,.12,.12)
def box(name,p,size,color):
    bpy.ops.mesh.primitive_cube_add(size=1,location=p)
    obj=bpy.context.object
    obj.name=name
    obj.dimensions=size
    m=bpy.data.materials.new(name+" finish")
    m.use_nodes=True
    node=m.node_tree.nodes.get("Principled BSDF")
    node.inputs["Base Color"].default_value=(*color,1)
    node.inputs["Roughness"].default_value=.6
    node.inputs["Metallic"].default_value=.2
    obj.data.materials.append(m)
gray=(.6,.55,.5)
box("Floor",(0,0,-.1),(8,8,.2),gray)
box("Partition",(-1.75,1,1.4),(2.5,.2,2.8),gray)
box("Wall",(1.75,1,1.4),(2.5,.2,2.8),gray)
box("Door",(0,1,1.1),(1,.12,2.2),(.65,.23,.13))
box("Switch",(-.8,.84,1.4),(.18,.12,.24),(.85,.72,.16))
box("Obstacle",(1.5,0,.42),(1,.85,.84),gray)
box("Drawer",(1.5,-.5,.64),(.85,.15,.22),(.1,.25,.6))
box("Pickup",(1.5,0,1),(.18,.18,.32),(.2,.8,.36))
bpy.ops.object.light_add(type="POINT",location=(0,-1,2.7))
bpy.context.object.data.energy=350
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
missing=bpy.data.images.new("External",width=8,height=8)
missing.source="FILE"
missing.filepath="//not-present.png"
missing.use_fake_user=True
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1]+".missing.blend")
