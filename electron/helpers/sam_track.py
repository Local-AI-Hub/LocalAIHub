"""Offline single-person observation worker. Host validates the runtime and owns checkpoints."""
import sys, os, json, pathlib, subprocess, hashlib, time

job = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
paths = job["runtime"]
if sys.version_info[:2] != (3, 12):
    raise RuntimeError("Python version mismatch")
sys.path[:0] = [paths["site"], paths["sam"], paths["dino"]]
out = sys.stdout
sys.stdout = sys.stderr
import torch
import cv2
import numpy as np
from torchvision.models.detection import fasterrcnn_mobilenet_v3_large_fpn

threads = int(os.environ["HUB_WORKER_THREADS"])
torch.set_num_threads(threads)
torch.set_num_interop_threads(1)
cv2.setNumThreads(1)
if not torch.cuda.is_available():
    raise RuntimeError("CUDA required")

def local_backbone(repo, name, **kwargs):
    if repo != "facebookresearch/dinov3" or name != "dinov3_vith16plus" or kwargs.get("pretrained") is not False:
        raise RuntimeError("Unexpected backbone")
    from dinov3.hub.backbones import dinov3_vith16plus
    return dinov3_vith16plus(pretrained=False, drop_path=kwargs.get("drop_path", 0.0))

torch.hub.load = local_backbone
from sam_3d_body import SAM3DBodyEstimator
from sam_3d_body.models.meta_arch import SAM3DBody
from sam_3d_body.utils.config import get_config
from sam_3d_body.utils.checkpoint import load_state_dict

def load():
    for key in ("model", "mhr", "config", "detector"):
        with open(paths[key], "rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != job["pins"][key]:
                raise RuntimeError("Changed model")
    cfg = get_config(paths["config"])
    cfg.defrost()
    cfg.MODEL.MHR_HEAD.MHR_MODEL_PATH = paths["mhr"]
    cfg.TRAIN.USE_FP16 = True
    cfg.TRAIN.FP16_TYPE = "float16"
    cfg.freeze()
    network = SAM3DBody(cfg)
    state = torch.load(paths["model"], map_location="cpu", weights_only=True, mmap=True)
    load_state_dict(network, state.get("state_dict", state), strict=False)
    del state
    detector = fasterrcnn_mobilenet_v3_large_fpn(weights=None, weights_backbone=None)
    detector.load_state_dict(torch.load(paths["detector"], map_location="cpu", weights_only=True))
    estimator = SAM3DBodyEstimator(sam_3d_body_model=network.cuda().eval(), model_cfg=cfg)
    return estimator, detector.cuda().eval()

@torch.inference_mode()
def observe(image, spec):
    h, w = image.shape[:2]
    pred = detector([torch.from_numpy(image).permute(2, 0, 1).float().cuda()/255])[0]
    keep = (pred["labels"] == 1) & (pred["scores"] >= spec["threshold"])
    boxes = pred["boxes"][keep].cpu().numpy()
    if len(boxes) != 1:
        return {"missing": "multiple people" if len(boxes) else "no person"}
    f = spec["focal"]
    k = torch.tensor([[[f, 0, w/2], [0, f, h/2], [0, 0, 1]]], dtype=torch.float32)
    result = estimator.process_one_image(image, bboxes=boxes, cam_int=k,
        inference_type="full" if spec["hands"] else "body")
    if not result:
        return {"missing": "no pose"}
    person = result[0]
    xyz = person["pred_keypoints_3d"][:70] + person["pred_cam_t"].reshape(1, 3)
    xy = person["pred_keypoints_2d"][:70, :2] / [w, h]
    if not np.isfinite(xyz).all() or not np.isfinite(xy).all():
        return {"missing": "invalid projection"}
    return {"score": float(pred["scores"][keep][0]), "xyz": xyz.tolist(), "xy": xy.tolist()}

estimator, detector = load()
for spec in job["views"]:
    if not spec["needed"]:
        continue
    size = spec["width"] * spec["height"] * 3
    needed = set(spec["needed"])
    with subprocess.Popen(spec["decoder"], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as decoder:
        try:
            for i in range(spec["count"]):
                buf = decoder.stdout.read(size)
                if len(buf) != size:
                    raise RuntimeError("Incomplete decoded frame")
                if i not in needed:
                    continue
                image = np.frombuffer(buf, np.uint8).reshape(spec["height"], spec["width"], 3).copy()
                observation = observe(image, spec)
                print(json.dumps([spec["index"], i, observation], allow_nan=False), file=out, flush=True)
                if job["cooldown"] and (i+1) % 16 == 0 and i+1 < spec["count"]:
                    time.sleep(job["cooldown"])
            if decoder.wait(timeout=10):
                raise RuntimeError("Decoder failed")
        finally:
            if decoder.poll() is None:
                decoder.kill()
