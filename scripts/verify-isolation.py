"""Local CPU mask controls, no downloads. Run with the reconstruction Python."""
from pathlib import Path
import sys
import tempfile
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'electron' / 'helpers'))
import studio_views as views


def sample(file, mode):
    views.cfg = dict(engine='triposr', threshold=.18, isolation=mode, single=False, segment=None)
    crop, method = views.foreground(file)
    return method, crop, views.cfg.get('comparison')


with tempfile.TemporaryDirectory() as root:
    file = Path(root) / 'object.png'
    pic = Image.new('RGB', (128, 128), 'white')
    draw = ImageDraw.Draw(pic)
    draw.rectangle((28, 10, 100, 90), 'black')
    draw.rectangle((45, 10, 79, 64), 'white')
    pic.save(file)
    method, crop, comparison = sample(file, 'auto')
    assert method == 'border' and not comparison and crop.getpixel((36, 24))[3] == 0
    draw.rectangle((12, 90, 116, 127), 'black')
    pic.save(file)
    assert sample(file, 'border')[2] is None
    method, _, comparison = sample(file, 'auto')
    assert method == 'border' and comparison['borderContact'] > .05
    pic.putalpha(255)
    ImageDraw.Draw(pic).rectangle((45, 24, 79, 64), (255, 255, 255, 0))
    pic.save(file)
    method, crop, comparison = sample(file, 'auto')
    assert method == 'alpha' and not comparison and crop.getpixel((57, 35))[3] == 0
print('Explicit border, openings, uncertain border without local weights and alpha passed.')
