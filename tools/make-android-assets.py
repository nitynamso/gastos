"""Genera los recursos de Android: iconos por densidad y el del splash.

Mismo lenguaje visual que los iconos de la PWA: moneda celeste con "Bs".

Se ejecuta desde la raíz:  python tools/make-android-assets.py
"""

from PIL import Image, ImageDraw, ImageFont
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "native", "resources")
FONT_PATH = r"C:\Windows\Fonts\arialbd.ttf"

BG = (10, 12, 16)
ACCENT_TOP = (125, 235, 250)
ACCENT_BOTTOM = (34, 211, 238)
INK = (4, 33, 42)

# densidad -> lado en px (icono de lanzador)
DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def gradient(size, top, bottom):
    g = Image.new("RGB", (1, size))
    for y in range(size):
        t = y / max(1, size - 1)
        g.putpixel((0, y), tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return g.resize((size, size))


def coin(size, radius_ratio=0.235, transparent=True):
    """Moneda celeste con 'Bs'. Fondo transparente si transparent=True."""
    S = size * 4
    base = Image.new("RGBA", (S, S), (0, 0, 0, 0) if transparent else BG + (255,))
    radius = int(S * radius_ratio)

    coin_img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    coin_img.paste(gradient(S, ACCENT_TOP, ACCENT_BOTTOM), (0, 0))
    coin_img.putalpha(rounded_mask(S, radius))

    # brillo superior suave
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    for y in range(int(S * 0.52)):
        a = int(58 * (1 - y / (S * 0.52)) ** 1.6)
        gd.line([(0, y), (S, y)], fill=(255, 255, 255, a))
    gloss.putalpha(Image.composite(gloss.getchannel("A"), Image.new("L", (S, S), 0), rounded_mask(S, radius)))
    coin_img = Image.alpha_composite(coin_img, gloss)

    d = ImageDraw.Draw(coin_img)
    text = "Bs"
    fsize = int(S * 0.46)
    font = ImageFont.truetype(FONT_PATH, fsize)
    box = d.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(((S - tw) / 2 - box[0], (S - th) / 2 - box[1] - S * 0.015), text, font=font, fill=INK)

    base.alpha_composite(coin_img)
    return base.resize((size, size), Image.LANCZOS)


def main():
    icons_dir = os.path.join(OUT, "android")
    os.makedirs(icons_dir, exist_ok=True)

    for name, px in DENSITIES.items():
        img = coin(px)
        path = os.path.join(icons_dir, f"icon-{px}.png")
        img.save(path, "PNG", optimize=True)
        print(f"  {name:8} {px:4}px  {os.path.getsize(path) // 1024} KB")

    # Splash de Android 12+: se recorta a círculo, así que la moneda llena el marco.
    splash = coin(1024, radius_ratio=0.5)
    splash_path = os.path.join(OUT, "icon.png")
    splash.save(splash_path, "PNG", optimize=True)
    print(f"  splash  1024px  {os.path.getsize(splash_path) // 1024} KB")


print("Generando recursos de Android…")
main()
print("Listo.")
