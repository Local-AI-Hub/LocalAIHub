"""Prepare camera-facing planes and a CPU preview using identical perspective offsets."""
import os
os.environ["OPENCV_IO_MAX_IMAGE_PIXELS"] = "40000000"
import json
import sys
from pathlib import Path
import cv2
import numpy as np

def fail(message):
    print("HUB_ERROR " + message, flush=True)
    raise SystemExit(1)

def estimate(image, root):
    sys.path.insert(0, root)
    import torch
    from depth_anything_v2.dpt import DepthAnythingV2
    torch.set_num_threads(int(os.environ.get('HUB_WORKER_THREADS', '1')))
    torch.set_num_interop_threads(1)
    model = DepthAnythingV2(encoder="vits", features=64, out_channels=[48, 96, 192, 384])
    model.load_state_dict(torch.load(Path(root)/"depth_anything_v2_vits.pth",
                                    map_location="cpu", weights_only=True))
    with torch.inference_mode():
        return model.eval().infer_image(image, 518)

def read(path, flags):
    image = cv2.imdecode(np.fromfile(path, np.uint8), flags)
    if image is None:
        fail("Could not read this image. Use a PNG or JPEG.")
    return image

def save(path, data):
    cv2.imencode(".png", data)[1].tofile(path)

def planes(image, depth, count, margin):
    # Extend only the far side of each silhouette. Deeper hidden areas stay
    # transparent except on the back plate, which covers the entire frame.
    bands = np.minimum((depth*count).astype(int), count-1)
    for i in np.unique(bands):
        mask = bands == i
        color = image.copy()
        alpha = mask.copy()
        if i < bands.max():
            dist, labels = cv2.distanceTransformWithLabels(
                (~mask).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
            extend = (bands > i) & ((dist <= margin) | (i == bands.min()))
            color[extend] = image[mask][labels[extend]-1]
            alpha |= extend
        yield (1 if count == 1 else .35 + .65*i/(count-1)), color, alpha.astype(np.uint8)*255

def main(cfg):
    cv2.setNumThreads(int(os.environ.get('HUB_WORKER_THREADS','1')))
    folder = Path(cfg["dir"])
    image = read(folder/"image.png", cv2.IMREAD_COLOR)
    h,w = image.shape[:2]
    if min(h,w)<64 or max(w/h,h/w)>3:
        fail("Use a photo at least 64 pixels on each side and no wider or taller than 3 to 1.")
    scale = min(1, cfg["size"]/max(h,w))
    size = (int(w*scale)//2*2, int(h*scale)//2*2)
    image = cv2.resize(image,size,interpolation=cv2.INTER_AREA)
    if cfg["flat"]:
        depth = np.zeros(image.shape[:2],np.float32)
    else:
        if cfg["estimate"]:
            d = estimate(image,cfg["root"])
        else:
            d = read(folder/"input.png",cv2.IMREAD_GRAYSCALE | cv2.IMREAD_ANYDEPTH)
            if abs(d.shape[1]*h/(d.shape[0]*w)-1)>.01:
                fail("Match the depth map aspect ratio to the photo.")
        d = cv2.resize(d.astype(np.float32),size)
        lo,hi = d.min(),d.max()
        if not np.isfinite(hi-lo) or hi<=lo:
            fail("Depth needs visible contrast. Use white for near and black for far.")
        depth = cv2.GaussianBlur((d-lo)/(hi-lo),(5,5),1)
    save(folder/"depth.png",np.rint(depth*65535).astype(np.uint16))
    w,h = size
    dx,dy = cfg["travelX"]*w/100,cfg["travelY"]*h/100
    zoom = 1 + 2*max(abs(dx)/w,abs(dy)/h) + 4/min(w,h)
    layers = []
    for i,(parallax,color,alpha) in enumerate(planes(image,depth,1 if cfg["flat"] else 8,
                                                     int(np.hypot(dx,dy))+4)):
        save(folder/f"plane{i}.png",np.dstack((color,alpha)))
        layers.append((parallax,color,alpha))
    print("HUB_STAGE Animating the layered camera",flush=True)
    for frame in range(cfg["frames"]):
        t = frame/(cfg["frames"]-1)
        t = t*t*(3-2*t)
        for i,(p,color,alpha) in enumerate(layers):
            transform = np.float32([[zoom,0,(1-zoom)*(w-1)/2-t*p*dx],
                                    [0,zoom,(1-zoom)*(h-1)/2+t*p*dy]])
            rgb = cv2.warpAffine(color,transform,size)
            if not i:
                out = rgb
            else:
                a = cv2.warpAffine(alpha,transform,size)
                out = cv2.blendLinear(rgb,out,a.astype(np.float32),255-a.astype(np.float32))
        save(folder/f"frame{frame:04}.png",out)
    return dict(width=w,height=h,zoom=zoom,planes=[p for p,_,_ in layers],
                camera=[dx/w/zoom,dy/w/zoom])

if __name__ == "__main__":
    print("HUB_RESULT "+json.dumps(main(json.loads(Path(sys.argv[1]).read_text()))))
