import os,pathlib,numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Resource
root=pathlib.Path(os.environ['MNROOT'])
import opentimelineio as otio
path=pathlib.Path((root/'otio.txt').read_text())
t=otio.adapters.read_from_file(str(path))
assert t.duration().value==12 and t.global_start_time.value==86400
assert t.tracks.markers[0].marked_range.start_time.value==6
assert isinstance(t.tracks[0][1],otio.schema.Transition) and t.tracks[0][1].out_offset.value==2
assert isinstance(t.tracks[-1][1],otio.schema.Stack)
for c in t.find_clips():
    assert (path.parent/c.media_reference.target_url).is_file()
otio.adapters.write_to_file(t,str(path.with_name('official.otio')))
print('Official OTIO round trip passed')
for ext in ['psd','psb']:
    original=PSDImage.open(root.parent/'dot-h-photo-live'/('strict-mask.'+ext))
    doc=PSDImage.open(root/('layers.'+ext))
    assert doc.depth==16 and doc[-1].name=='Outer' and doc[-1][0].name=='Inner'
    layer=doc[-1][0][0]
    assert layer.opacity==153 and layer.blend_mode.value==b'mul '
    for kind in ['color','shape','mask']:
        a,b=[np.rint(x.numpy(kind)*65535).astype(np.uint16) for x in [original[-1],layer]]
        np.testing.assert_array_equal(a,b)
        if kind=='mask':assert (b==60000).all()
    assert original.image_resources.get_data(Resource.ICC_PROFILE)==doc.image_resources.get_data(Resource.ICC_PROFILE)
    print(ext,'NumPy color, transparency, mask and ICC passed')
