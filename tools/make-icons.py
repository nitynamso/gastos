"""Genera los iconos PNG de la PWA.

Diseño: canvas oscuro con una moneda dorada en relieve y las letras "Bs".
Se exportan:
  icons/icon-192.png
  icons/icon-512.png
  icons/icon-maskable-512.png  (con zona segura para Android)
  icons/apple-touch-icon.png   (180, ios no le gusta la transparencia)
"""

from PIL import Image, ImageDraw, ImageFont
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT, exist_ok=True)

BG = (10, 12, 16)
ACCENT_TOP = (125, 235, 250)
ACCENT_BOTTOM = (34, 211, 238)
INK = (4, 33, 42)
FONT_PATH = r"C:\Windows\Fonts\arialbd.ttf"


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def vertical_gradient(size, top, bottom):
    g = Image.new("RGB", (1, size))
    for y in range(size):
        t = y / max(1, size - 1)
        g.putpixel((0, y), tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return g.resize((size, size))


def build(size, pad_ratio=0.0, radius_ratio=0.235, bg=BG):
    S = size * 4  # supersampling para bordes suaves
    img = Image.new("RGBA", (S, S), bg + (255,))

    pad = int(S * pad_ratio)
    inner = S - pad * 2
    radius = int(inner * radius_ratio)

    # Sombra suave
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle(
        [pad, pad + int(inner * 0.03), pad + inner, pad + inner + int(inner * 0.03)],
        radius=radius, fill=(0, 0, 0, 140)
    )
    from PIL import ImageFilter
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(inner * 0.045)))
    img = Image.alpha_composite(img, shadow)

    coin = Image.new("RGBA", (inner, inner), (0, 0, 0, 0))
    coin.paste(vertical_gradient(inner, ACCENT_TOP, ACCENT_BOTTOM), (0, 0))
    coin.putalpha(rounded_mask(inner, radius))

    # Brillo: degradado suave que se desvanece hacia la mitad.
    gloss = Image.new("RGBA", (inner, inner), (0, 0, 0, 0))
    for y in range(int(inner * 0.52)):
        a = int(58 * (1 - y / (inner * 0.52)) ** 1.6)
        ImageDraw.Draw(gloss).line([(0, y), (inner, y)], fill=(255, 255, 255, a))
    coin = Image.alpha_composite(coin, Image.composite(
        gloss, Image.new("RGBA", (inner, inner), (0, 0, 0, 0)), rounded_mask(inner, radius)
    ))

    d = ImageDraw.Draw(coin)
    # "Bs" centrado ópticamente
    text = "Bs"
    fsize = int(inner * 0.46)
    font = ImageFont.truetype(FONT_PATH, fsize)
    bbox = d.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(
        ((inner - tw) / 2 - bbox[0], (inner - th) / 2 - bbox[1] - inner * 0.015),
        text, font=font, fill=INK
    )

    img.alpha_composite(coin, (pad, pad))
    return img.resize((size, size), Image.LANCZOS)


def save(img, name, opaque=False):
    path = os.path.join(OUT, name)
    if opaque:
        flat = Image.new("RGB", img.size, BG)
        flat.paste(img, mask=img.split()[3])
        flat.save(path, "PNG", optimize=True)
    else:
        img.save(path, "PNG", optimize=True)
    print(f"  {name}: {img.size[0]}x{img.size[1]} · {os.path.getsize(path) // 1024} KB")


print("Generando iconos…")
save(build(192), "icon-192.png")
save(build(512), "icon-512.png")
# Maskable: el contenido vive dentro del 80% central (zona segura).
save(build(512, pad_ratio=0.13, radius_ratio=0.30), "icon-maskable-512.png")
save(build(180), "apple-touch-icon.png", opaque=True)
save(build(32), "favicon-32.png")
print("Listo.")
