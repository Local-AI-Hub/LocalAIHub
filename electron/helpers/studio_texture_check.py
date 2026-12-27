"""Compare visible textured triangles with registered, undistorted photos."""
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector, Quaternion
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform


def pixels(image):
    w, h = image.size
    if not w or not h or w*h > 8192**2:
        raise ValueError("Invalid texture size")
    raw = np.empty(w*h*4, dtype=np.float32)
    image.pixels.foreach_get(raw)
    return raw.reshape(h, w, 4)[:, :, :3]


def cameras(root):
    intrinsics = {}
    for line in (root/"cameras.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        idx, kind, width, height, *params = line.split()
        if kind != "PINHOLE":
            raise ValueError("Expected undistorted cameras")
        intrinsics[idx] = (int(width), int(height), *map(float, params))
    poses = []
    for line in (root/"images.txt").read_text().splitlines():
        if not line.lower().endswith((".png", ".jpg", ".jpeg")):
            continue
        row = line.split()
        name = row[9]
        if not Path(name).stem.isdecimal() or Path(name).name != name:
            raise ValueError("Unexpected photo path")
        rotation = Quaternion(tuple(map(float, row[1:5]))).inverted()
        center = rotation @ -Vector(tuple(map(float, row[5:8])))
        poses.append((name, intrinsics[row[8]], rotation, center))
    poses.sort(key=lambda p: p[0])
    if len(poses) < 3:
        raise ValueError("Insufficient views")
    return [poses[i] for i in np.linspace(0, len(poses)-1, min(6, len(poses)), dtype=int)]


def score(reference, observed):
    # Compare *matching* surface pixels. Empty atlas space, background and
    # legitimately black objects are not evidence of an unusable texture.
    a, b = np.asarray(reference)*255, np.asarray(observed)*255
    delta = np.abs(a-b).mean(1)
    bright = a.max(1) >= 40
    lost = (b.max(1) < 20) & bright
    collapse = lost.sum()/max(1, bright.sum())
    mae = float(delta.mean())
    bad = (bright.mean() >= .1 and collapse > .45) or mae > 70
    return dict(samples=len(a), meanError=round(mae, 2),
                lostHighlights=round(float(collapse), 4), passed=not bool(bad))


def verify(mesh, folder):
    root = Path(folder)
    # glTF import maps (x,y,z) to Blender (x,-z,y). Work in COLMAP space.
    xyz = [Vector((v.co.x, v.co.z, -v.co.y)) for v in mesh.vertices]
    tree = BVHTree.FromPolygons(xyz, [tuple(p.vertices) for p in mesh.polygons], all_triangles=True)
    uv = mesh.uv_layers.active.data
    textures = {}
    for index, mat in enumerate(mesh.materials):
        image = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image)
        textures[index] = pixels(image)
    views = []
    for name, (w,h,fx,fy,cx,cy), rotation, center in cameras(root):
        photo = bpy.data.images.load(str(root/"images"/name), check_existing=False)
        src = pixels(photo)
        refs, colors = [], []
        step = max(1, max(w,h)//112)
        for y in range(step//2,h,step):
            for x in range(step//2,w,step):
                direction = rotation @ Vector(((x+.5-cx)/fx, (y+.5-cy)/fy, 1))
                point, _, face, _ = tree.ray_cast(center, direction)
                if face is None:
                    continue
                poly = mesh.polygons[face]
                coords = [uv[i].uv.to_3d() for i in poly.loop_indices]
                u,v,_ = barycentric_transform(point, *(xyz[i] for i in poly.vertices), *coords)
                tex = textures[poly.material_index]
                th, tw = tex.shape[:2]
                colors.append(tex[min(th-1,max(0,int(v*th))),min(tw-1,max(0,int(u*tw)))])
                refs.append(src[h-1-y,x])
        if len(refs) >= 64:
            views.append(dict(view=name, **score(refs,colors)))
        bpy.data.images.remove(photo)
    return dict(views=views, passed=len(views)>=3 and sum(v["passed"] for v in views)*3>=len(views)*2)
