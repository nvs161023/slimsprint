import importlib.util
import random
import unittest
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

spec = importlib.util.spec_from_file_location("photoaudit", Path(__file__).with_name("audit-recipe-photos.py"))
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)

def sample(seed):
    rng = random.Random(seed)
    im = Image.new("RGB", (640,640), (233,227,218))
    d = ImageDraw.Draw(im)
    for _ in range(40):
        x,y = rng.randrange(620),rng.randrange(620)
        w,h = rng.randrange(20,170),rng.randrange(20,170)
        d.ellipse((x,y,x+w,y+h), fill=tuple(rng.randrange(20,230) for _ in range(3)))
    return im

class Tests(unittest.TestCase):
    def test_exact_and_reencoded(self):
        im = sample(10)
        pixel, f = a.features(im)
        self.assertEqual(pixel,a.features(im.copy())[0])
        from io import BytesIO
        b = BytesIO()
        im.save(b,format="WEBP",quality=65)
        with Image.open(b) as compressed:
            self.assertIsNotNone(a.match(f,a.features(compressed)[1]))
    def test_transforms(self):
        im = sample(20)
        _, f = a.features(im)
        for transformed in [ImageOps.mirror(im), im.crop((32,32,608,608)), im.crop((80,80,560,560)), ImageOps.grayscale(im).convert("RGB")]:
            self.assertIsNotNone(a.match(f,a.features(transformed)[1]))
    def test_review_bound_to_unchanged_files(self):
        pair={"a":23,"b":94}
        items=[{"id":23,"new":False,"sha":"a"},{"id":94,"new":False,"sha":"b"}]
        review={"a":23,"b":94,"status":"visually_distinct","a_sha256":"a","b_sha256":"b","evidence":"different ingredients","reviewer":"visual reviewer","reviewedAt":"2026-12-11","reviewArtifactId":1}
        self.assertEqual(a.resolve_reviewed_pairs([pair],items,[review]),([pair],[]))
        items[1]["sha"]="changed"
        self.assertEqual(a.resolve_reviewed_pairs([pair],items,[review]),([],[pair]))
        items[1]["sha"]="b"
        items[1]["new"]=True
        self.assertEqual(a.resolve_reviewed_pairs([pair],items,[review]),([],[pair]))

    def test_unrelated(self):
        self.assertIsNone(a.match(a.features(sample(10))[1],a.features(sample(11))[1]))

if __name__=="__main__":
    unittest.main()
