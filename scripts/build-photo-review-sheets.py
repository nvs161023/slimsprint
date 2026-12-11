"""Build review sheets, with the original images intact, for the flagged pairs."""
import json
import hashlib
import sys
from pathlib import Path
from PIL import Image, ImageOps, ImageDraw, ImageFont

root=Path(__file__).resolve().parents[1]
report=json.loads((root/"nutrition/recipe-photo-similarity-review.json").read_text(encoding="utf-8"))
out=Path(sys.argv[1])
out.mkdir(parents=True,exist_ok=True)
font=ImageFont.truetype("DejaVuSans.ttf",16)
small=ImageFont.truetype("DejaVuSans.ttf",13)
rows=[]
for i,pair in enumerate(report["similarPairs"],1):
    canvas=Image.new("RGB",(1080,620),"white")
    draw=ImageDraw.Draw(canvas)
    draw.text((20,12),f'Pair {i}: pHash {pair["phash"]} / dHash {pair["dhash"]}',font=font,fill="#202020")
    item={"a":pair["a"],"b":pair["b"]}
    for col,key in enumerate(("a","b")):
        id=pair[key]
        path=root/"docs/dev/menu/images"/f"recipe-{id}.webp"
        raw=path.read_bytes()
        item[key+"_sha256"]=hashlib.sha256(raw).hexdigest()
        with Image.open(path) as im:
            thumb=ImageOps.contain(im.convert("RGB"),(520,520),Image.Resampling.LANCZOS)
            x=col*540+(540-thumb.width)//2
            canvas.paste(thumb,(x,40+(520-thumb.height)//2))
        draw.text((col*540+20,570),f'{id}: {pair["nameA" if key=="a" else "nameB"]}',font=small,fill="#202020")
    canvas.save(out/f"pair-{i:02d}-{pair['a']}-{pair['b']}.jpg",quality=92)
    rows.append(item)
(out/"review-hashes.json").write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding="utf-8")
print("Prepared",len(rows),"independent side-by-side review sheets.")
