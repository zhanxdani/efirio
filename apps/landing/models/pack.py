"""Переводит картинки из build.py в WebP для сайта и рисует лучи солнца (rays.webp).
Запуск: python models/pack.py <папка с PNG> [имя …]

Тем, что лежит поверх карточек (SHADOW), мягкая тень дорисовывается прямо в картинку: фильтр drop-shadow на странице
заставлял бы телефон считать размытие при прокрутке.
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

SRC, ONLY = sys.argv[1], set(sys.argv[2:])
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models")
SHADOW = {"cloud_rose_a", "cloud_rose_b", "cloud_blue_a", "cloud_gold", "cloud_dusk_a", "alarm", "apple", "play", "bubble"}

SIZES = os.path.join(OUT, "..", "..", "src", "efi-sizes.json")  # ширина и высота каждой позы: по ним страница заранее держит место
EFI = 560  # на странице Эфи не крупнее 260 px, на чётком экране это 520

os.makedirs(OUT, exist_ok=True)


def rays(size=720, step=22.0, half=5.2):
    """Лучи утреннего солнца на полнеба: мягкая белая картинка. Градиент с маской в CSS телефон рисовал бы заново при прокрутке."""
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    r, a = np.hypot(x, y), np.degrees(np.arctan2(x, -y)) % 360
    near = 0.5 - 0.5 * np.cos(np.clip((half - np.abs((a + step / 2) % step - step / 2)) / half, 0, 1) * np.pi)
    fade = np.interp(r, [0, 0.23, 0.48, 0.77, 1], [1, 0.62, 0.24, 0, 0])
    out = np.full((size, size, 4), 255, np.uint8)
    out[..., 3] = np.round(near * fade * 0.34 * 255)
    Image.fromarray(out, "RGBA").save(os.path.join(OUT, "rays.webp"), "WEBP", quality=80, alpha_quality=90, method=6)


if not ONLY:
    rays()
total = 0
poses = json.load(open(SIZES, encoding="utf-8")) if os.path.exists(SIZES) else {}
for f in sorted(os.listdir(SRC)):
    name, ext = os.path.splitext(f)
    if ext != ".png" or (ONLY and name not in ONLY):
        continue
    im = Image.open(os.path.join(SRC, f)).convert("RGBA")
    if name in SHADOW:
        w = im.width
        a = Image.new("L", im.size, 0)
        a.paste(im.getchannel("A"), (0, round(w * 0.05)))
        a = a.filter(ImageFilter.GaussianBlur(w * 0.035)).point(lambda v: round(v * 0.3))
        sh = Image.new("RGBA", im.size, (90, 20, 60, 0))
        sh.putalpha(a)
        im = Image.alpha_composite(sh, im)
    if name.startswith("efi_") and name != "efi_icon":  # Эфи стоит на цифрах: пустых полей вокруг быть не должно
        im = im.crop(im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox())
        im.thumbnail((EFI, EFI), Image.LANCZOS)
        poses[name] = im.size
    out = os.path.join(OUT, name + ".webp")
    if name == "efi_icon":  # голова для значка сайта: на странице её нет, берёт scripts/pictures.mjs
        out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "efi_icon.webp")
    im.save(out, "WEBP", quality=88, alpha_quality=92, method=6)
    total += os.path.getsize(out)
    print(f"{name:16} {im.width}×{im.height} {os.path.getsize(out) / 1024:6.1f} KB")
print(f"total {total / 1024:.0f} KB")
with open(SIZES, "w", encoding="utf-8") as f:
    json.dump(dict(sorted(poses.items())), f, indent=2)
    f.write("\n")
