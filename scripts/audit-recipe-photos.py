"""Read-only image uniqueness screen. No image is approved by a hash alone."""
import argparse
import hashlib
import itertools
import json
import math
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
MENU = ROOT / "docs/dev/menu"
RESAMPLE = Image.Resampling.LANCZOS
DCT = [[math.cos(math.pi * (2*x+1)*k/64) for x in range(32)] for k in range(8)]
VARIANTS = ("full", "center90", "center75", "mirror", "mirror90", "mirror75")

def bits(seq):
    n = 0
    for b in seq:
        n = (n << 1) | bool(b)
    return n

def fingerprint(im):
    gray = ImageOps.grayscale(im)
    d = list(gray.resize((9, 8), RESAMPLE).getdata())
    dh = bits(d[y*9+x] > d[y*9+x+1] for y in range(8) for x in range(8))
    p = list(gray.resize((32,32), RESAMPLE).getdata())
    rows = [[sum(p[y*32+x]*DCT[k][x] for x in range(32)) for k in range(8)] for y in range(32)]
    coeff = [sum(rows[y][kx]*DCT[ky][y] for y in range(32)) for ky in range(8) for kx in range(8)][1:]
    median = sorted(coeff)[len(coeff)//2]
    return (bits(v > median for v in coeff), dh)

def features(im):
    im = ImageOps.exif_transpose(im).convert("RGB")
    out = []
    for mirrored in (False, True):
        base = ImageOps.mirror(im) if mirrored else im
        for frac in (1, .9, .75):
            w,h = base.size
            cw,ch = round(w*frac),round(h*frac)
            x,y = (w-cw)//2,(h-ch)//2
            out.append(fingerprint(base.crop((x,y,x+cw,y+ch))))
    pixels = hashlib.sha256(im.resize((128,128), RESAMPLE).tobytes()).hexdigest()
    return pixels,out

def match(a,b):
    # Compare the uncropped image on either side to transformed variants.
    # This catches common recompression, recoloring, cropping and mirroring;
    # semantically repeated compositions still require human visual review.
    best = None
    for x,y in itertools.chain(((0,j) for j in range(len(b))), ((i,0) for i in range(1,len(a)))):
        p = (a[x][0]^b[y][0]).bit_count()
        d = (a[x][1]^b[y][1]).bit_count()
        if p <= 3 or (p <= 6 and d <= 10):
            score = (p+d,p,d,x,y)
            if best is None or score < best:
                best = score
    if best is None:
        return None
    _,p,d,x,y = best
    return {"phash_distance":p,"dhash_distance":d,"variant_a":VARIANTS[x],"variant_b":VARIANTS[y]}

def load_item(id, file, new):
    raw = file.read_bytes()
    with Image.open(file) as im:
        if im.format != "WEBP":
            raise ValueError("not WebP")
        im.load()
        w,h = im.size
        if new and (min(w,h)<512 or w!=h):
            raise ValueError("new image must be square and at least 512 pixels")
        pixel, fps = features(im)
    return {"id":id,"new":new,"sha":hashlib.sha256(raw).hexdigest(),"pixel":pixel,"fps":fps}

def audit():
    manifest = json.loads((MENU/"recipe-images.json").read_text(encoding="utf-8"))["recipes"]
    queue = json.loads((ROOT/"nutrition/recipe-photo-queue-1105-1154.json").read_text(encoding="utf-8"))["entries"]
    items,missing,errors = [],[],[]
    for new, entries in ((False,manifest),(True,queue)):
        for row in entries:
            id = row["id"]
            file = MENU/"images"/f"recipe-{id}.webp"
            if not file.exists():
                (missing if new else errors).append(id)
                continue
            try:
                items.append(load_item(id,file,new))
            except Exception as e:
                errors.append({"id":id,"error":str(e)})
    exact,similar,blocked = [],[],set()
    for a,b in itertools.combinations(items,2):
        pair = {"a":a["id"],"b":b["id"]}
        if a["sha"]==b["sha"] or a["pixel"]==b["pixel"]:
            exact.append(pair)
            for x in (a,b):
                if x["new"]: blocked.add(x["id"])
            continue
        evidence = match(a["fps"],b["fps"])
        if evidence is not None:
            similar.append({**pair,**evidence})
            for x in (a,b):
                if x["new"]: blocked.add(x["id"])
    return {"baseline_checked":sum(not i["new"] for i in items),
            "candidate_checked":sum(i["new"] for i in items),
            "candidate_missing":missing,"errors":errors,"exact_pairs":exact,
            "similar_pairs":similar,"blocked_candidate_ids":sorted(blocked),
            "note":"Similarity is a conservative screening flag, not proof of duplicate content. New flagged images require replacement; all images still require recipe-specific visual review."}

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--strict",action="store_true")
    args=parser.parse_args()
    result=audit()
    print(json.dumps(result,ensure_ascii=False))
    if args.strict and (result["errors"] or result["candidate_missing"] or result["exact_pairs"] or result["similar_pairs"]):
        raise SystemExit(1)
