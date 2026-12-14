#!/usr/bin/env python3
# После `node scripts/build-og-pages.js [имя]` превращает свежие assets/og/*.png в .jpg (q84, ~100 КБ вместо ~900 КБ — WhatsApp не показывает
# превью тяжелее ~300 КБ) и удаляет png. Нужен Pillow: pip3 install pillow. Запуск: python3 scripts/og-to-jpg.py
import glob, os
from PIL import Image
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "og")
for p in sorted(glob.glob(os.path.join(root, "*.png"))):
    Image.open(p).convert("RGB").save(p[:-4] + ".jpg", "JPEG", quality=84, optimize=True, progressive=True)
    os.remove(p); print("→", os.path.basename(p)[:-4] + ".jpg")
