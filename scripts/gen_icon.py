"""Generate the img23d app icon (1024x1024 PNG) with Pillow."""

from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 1024
CX, CY = SIZE // 2, SIZE // 2 + 10


def rounded_gradient_background() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    grad = Image.new("RGBA", (SIZE, SIZE))
    px = grad.load()
    top = np.array([26, 18, 46])
    bottom = np.array([7, 7, 12])
    for y in range(SIZE):
        t = y / (SIZE - 1)
        # ease-in-out for a softer falloff
        t = t * t * (3 - 2 * t)
        c = (top * (1 - t) + bottom * t).astype(int)
        for x in range(SIZE):
            px[x, y] = (int(c[0]), int(c[1]), int(c[2]), 255)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [24, 24, SIZE - 24, SIZE - 24], radius=224, fill=255
    )
    img.paste(grad, (0, 0), mask)
    return img


def radial_glow(size: int, color: tuple[int, int, int], radius: float) -> Image.Image:
    yy, xx = np.mgrid[0:size, 0:size]
    cx = cy = size / 2
    d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (size / 2)
    a = np.clip(1 - d, 0, 1) ** 2.2
    alpha = (a * 255).astype(np.uint8)
    layer = np.zeros((size, size, 4), dtype=np.uint8)
    layer[..., 0] = color[0]
    layer[..., 1] = color[1]
    layer[..., 2] = color[2]
    layer[..., 3] = alpha
    return Image.fromarray(layer, "RGBA")


def draw_cube(base: Image.Image) -> None:
    s = 210.0
    h = s * 0.52
    w = s * 0.90
    d = s * 1.02

    top = [(CX, CY - h), (CX + w, CY), (CX, CY + h), (CX - w, CY)]
    right = [(CX, CY + h), (CX + w, CY), (CX + w, CY + d), (CX, CY + h + d)]
    left = [(CX, CY + h), (CX - w, CY), (CX - w, CY + d), (CX, CY + h + d)]

    glow = radial_glow(760, (124, 58, 237), 1.0)
    base.alpha_composite(glow, (CX - 380, CY - 330))

    faces = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    fd = ImageDraw.Draw(faces)
    fd.polygon(top, fill=(167, 139, 250, 120))
    fd.polygon(right, fill=(34, 211, 238, 92))
    fd.polygon(left, fill=(109, 40, 217, 150))
    base.alpha_composite(faces)

    edges = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ed = ImageDraw.Draw(edges)
    line = (245, 243, 255, 235)
    for poly in (top, right, left):
        ed.line(list(poly) + [poly[0]], fill=line, width=15, joint="curve")
    base.alpha_composite(edges)

    joints = ImageDraw.Draw(base)
    for poly in (top, right, left):
        for x, y in poly:
            joints.ellipse([x - 11, y - 11, x + 11, y + 11], fill=(255, 255, 255, 245))


def draw_orbit(base: Image.Image) -> None:
    layer = Image.new("RGBA", (1400, 1400), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    box = [180, 560, 1220, 840]
    d.arc(box, start=200, end=340, fill=(255, 255, 255, 90), width=10)
    layer = layer.rotate(-16, resample=Image.BICUBIC, center=(700, 700))
    base.alpha_composite(layer, (CX - 700, CY - 700))

    ang = math.radians(-58)
    rx, ry = 520, 140
    x = CX + math.cos(ang) * rx
    y = CY - 40 + math.sin(ang) * ry
    dot = Image.new("RGBA", (120, 120), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dot)
    dd.ellipse([30, 30, 90, 90], fill=(34, 211, 238, 255))
    dot = dot.filter(ImageFilter.GaussianBlur(2))
    base.alpha_composite(dot, (int(x - 60), int(y - 60)))


def main() -> None:
    img = rounded_gradient_background()
    draw_cube(img)
    draw_orbit(img)
    img.save("resources/icon.png")
    print("wrote resources/icon.png")


if __name__ == "__main__":
    main()
