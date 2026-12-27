"""Run with the managed TripoSR Python. No checkpoint or GPU required."""
import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "electron" / "helpers"))
from studio_tripo import field_atlas


def rectangle(a, b):
    return [[(a,.1),(b,.1),(b,.9)],[(a,.1),(b,.9),(a,.9)]]


uv = np.array(rectangle(.06,.43) + rectangle(.57,.94))
xyz = np.pad(uv, ((0,0),(0,0),(0,1))) * .87
sizes = []


def swatches(points):
    sizes.append(len(points))
    assert np.max(points[:,0]) <= .94 and np.min(points[:,0]) >= .06
    return np.where(points[:,0,None] > .5, [0,.5,0],
                    np.where(points[:,1,None] > .5, [1,0,0], [0,0,1]))


pixels, count, padded = field_atlas(xyz, uv, swatches)
assert len(sizes)>1 and max(sizes)<=8192 and sum(sizes)==count and padded>0
for x,y,rgb in [(200,200,[255,0,0]),(200,800,[0,0,255]),(800,200,[0,188,0]),
                (443,200,[255,0,0]),(580,200,[0,188,0]),(512,200,[0,0,0])]:
    np.testing.assert_array_equal(pixels[y,x], rgb)
try:
    field_atlas(xyz, np.tile(uv[:2], (2,1,1)), swatches)
except ValueError as error:
    assert "overlap" in str(error)
else:
    raise AssertionError("accepted conflicting charts")
print("Field coordinates, swatches, orientation, padding, batching and overlap rejection passed.")
