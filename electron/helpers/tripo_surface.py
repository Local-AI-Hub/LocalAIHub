"""CPU marching cubes for the managed TripoSR web app on Windows."""
import torch
from skimage.measure import marching_cubes as surface

def marching_cubes(volume, threshold):
    verts,faces,_,_=surface(volume.detach().float().cpu().numpy(),level=float(threshold))
    return torch.from_numpy(verts.copy()).to(volume.device),torch.from_numpy(faces.copy()).long().to(volume.device)
