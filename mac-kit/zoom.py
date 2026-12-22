import shutil, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

out, scale = Path(sys.argv[1]), float(sys.argv[2])
FPS, LEAD, LENGTH = 30, 30, 150
work = Path(tempfile.mkdtemp())
part = round(340 * scale * (1.5 if scale == 1 else 1)) // 2 * 2


def icon_box(picture):
    box = None
    data = picture.load()
    hits = [(x, y) for y in range(picture.height) for x in range(picture.width) if data[x, y][0] > 200 and 70 < data[x, y][1] < 130 and data[x, y][2] < 70]
    if len(hits) > 20:
        xs, ys = [h[0] for h in hits], [h[1] for h in hits]
        box = (min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1, len(hits))
    return box


sides, missing = [], False
cutting = []
for label in ("before", "after"):
    film = out / f"raw-{label}.mp4"
    (work / label).mkdir()
    if film.exists():
        cutting.append(subprocess.Popen(["ffmpeg", "-v", "error", "-i", film, "-vf", f"fps={FPS},crop=min(iw\\,{part}):min(ih\\,{round(400 * scale)}):0:0", work / label / "%05d.png"]))
for job in cutting:
    job.wait()
for label in ("before", "after"):
    folder = work / label
    names = sorted(folder.glob("*.png"))
    if not names:
        print(f"ICON {label}: no film")
        missing = True
        continue
    last = Image.open(names[-1]).convert("RGB")
    last.save(out / f"last-{label}.png")
    box = icon_box(last)
    print(f"ICON {label}: {box and f'{box[2]}x{box[3]} pixels at {box[0]},{box[1]}'} after {len(names) / FPS:.1f} s")
    if not box:
        missing = True
        continue
    low, high = 0, len(names) - 1
    while low < high:
        middle = (low + high) // 2
        if icon_box(Image.open(names[middle]).convert("RGB")):
            high = middle
        else:
            low = middle + 1
    print(f"  first seen at {low / FPS:.1f} s")
    sides.append((names, low, box))
if missing:
    shutil.rmtree(work)
    raise SystemExit("an icon is missing: see last-before.png, last-after.png and the raw films")
pad = round(10 * scale)
wide, high = round(150 * scale), sides[0][2][2] + 2 * pad
zoom = max(2, round(1100 / wide))
font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 34)
made = work / "made"
made.mkdir()
for n in range(LENGTH):
    sheet = Image.new("RGB", (wide * zoom + 40, 2 * (high * zoom + 70)), (245, 245, 247))
    draw = ImageDraw.Draw(sheet)
    for row, (label, (names, first, (x, y, _, _, _))) in enumerate(zip(("Before", "After"), sides)):
        top = row * (high * zoom + 70)
        draw.text((20, top + 14), label, fill=(30, 30, 34), font=font)
        frame = Image.open(names[min(len(names) - 1, max(0, first - LEAD + n))]).convert("RGB")
        tab = frame.crop((x - pad, y - pad, x - pad + wide, y - pad + high))
        sheet.paste(tab.resize((wide * zoom, high * zoom), Image.NEAREST), (20, top + 60))
    sheet = sheet.crop((0, 0, sheet.width // 2 * 2, sheet.height // 2 * 2))
    sheet.save(made / f"{n:04d}.png")
sheet.save(out / "zoomed-last.png")
subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", made / "%04d.png", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "14", "-movflags", "+faststart", out / "webkit-tab-icon-zoomed.mp4"], check=True)
shutil.rmtree(work)
