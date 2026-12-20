#!/usr/bin/env python3
"""
Generates MediDuty's raster brand assets from code (no external design files needed):
  src/assets/icon/*.png, src/favicon.ico, src/assets/og-image.png, resources/{icon,splash,splash-dark}.png

Run from the project root:   python3 scripts/generate-icons.py
Then, for native apps:        npm run cap:assets     (uses resources/ via @capacitor/assets)
Swap in real brand artwork by replacing the files in resources/ and src/assets/ — nothing else depends on this script.
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEAL_LIGHT, TEAL_DARK = (20, 184, 166), (15, 118, 110)
OBSIDIAN = (9, 13, 22)
# (width px, height px, device-pixel-ratio) — portrait launch images for iPhone / iPad
IOS_SPLASH = [(1290, 2796, 3), (1179, 2556, 3), (1284, 2778, 3), (1170, 2532, 3), (1125, 2436, 3), (828, 1792, 2), (1668, 2388, 2), (2048, 2732, 2)]
SS = 4  # supersampling factor for smooth edges

PULSE = [(84, 290), (182, 290), (214, 204), (270, 372), (308, 262), (428, 262)]  # 512-unit design grid


def gradient(size):
    """Diagonal teal gradient."""
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            px[x, y] = tuple(int(TEAL_LIGHT[i] + (TEAL_DARK[i] - TEAL_LIGHT[i]) * t) for i in range(3))
    return img


def mark(size, rounded=True, scale=1.0, bg=None):
    """The MediDuty mark on a size x size canvas. `scale` shrinks the artwork (maskable safe zone)."""
    big = size * SS
    base = gradient(big) if bg is None else Image.new("RGB", (big, big), bg)
    base = base.convert("RGBA")

    art = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(art)
    k = big / 512 * scale
    off = big * (1 - scale) / 2

    def p(pt):
        return (off + pt[0] * k, off + pt[1] * k)

    # faint medical cross
    cross = [(200, 136), (312, 136), (312, 200), (376, 200), (376, 312), (312, 312), (312, 376), (200, 376), (200, 312), (136, 312), (136, 200), (200, 200)]
    d.polygon([p(c) for c in cross], fill=(255, 255, 255, 46))
    # pulse line
    w = int(30 * k)
    pts = [p(c) for c in PULSE]
    d.line(pts, fill=(255, 255, 255, 255), width=w, joint="curve")
    r = w / 2
    for (x, y) in (pts[0], pts[-1]):
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 255))
    base.alpha_composite(art)

    if rounded:
        mask = Image.new("L", (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * 0.22), fill=255)
        base.putalpha(mask)
    return base.resize((size, size), Image.LANCZOS)


def font(size, bold=True):
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size=size)


def save(img, rel):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print("wrote", rel)


def main():
    # PWA / web icons
    save(mark(192), "src/assets/icon/icon-192.png")
    save(mark(512), "src/assets/icon/icon-512.png")
    save(mark(512, rounded=False, scale=0.78), "src/assets/icon/icon-maskable-512.png")  # full-bleed, art inside safe zone
    save(mark(180, rounded=False), "src/assets/icon/apple-touch-icon.png")               # iOS applies its own rounding
    mark(64).save(os.path.join(ROOT, "src/favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    print("wrote src/favicon.ico")

    # Native asset sources for @capacitor/assets
    save(mark(1024, rounded=False), "resources/icon.png")
    for name, bg in (("splash.png", TEAL_DARK), ("splash-dark.png", OBSIDIAN)):
        s = 2732
        canvas = Image.new("RGB", (s, s), bg)
        logo = mark(720)
        canvas.paste(logo, ((s - 720) // 2, (s - 720) // 2 - 80), logo)
        d = ImageDraw.Draw(canvas)
        f = font(150)
        text = "MediDuty"
        w = d.textlength(text, font=f)
        d.text(((s - w) / 2, (s + 720) // 2 - 20), text, font=f, fill=(255, 255, 255))
        save(canvas, f"resources/{name}")

    # iOS "Add to Home Screen" launch images (apple-touch-startup-image), portrait, one per common device size
    for w, h, ratio in IOS_SPLASH:
        for name, bg in (("light", TEAL_DARK), ("dark", OBSIDIAN)):
            c = Image.new("RGB", (w, h), bg)
            lg = mark(int(w * 0.28))
            c.paste(lg, ((w - lg.width) // 2, (h - lg.height) // 2 - int(h * 0.02)), lg)
            save(c, f"src/assets/splash/ios-{w}x{h}-{name}.png")

    # Open Graph / social preview (1200x630)
    og = gradient(1200).crop((0, 0, 1200, 630))
    logo = mark(200)
    og.paste(logo, (90, 90), logo)
    d = ImageDraw.Draw(og)
    d.text((320, 105), "MediDuty", font=font(96), fill=(255, 255, 255))
    d.text((90, 340), "Hire & find locum Doctors,", font=font(54), fill=(255, 255, 255))
    d.text((90, 410), "Nurses, Pharmacists & Ward Boys", font=font(54), fill=(255, 255, 255))
    d.text((90, 520), "Verified staff  •  Same-day payouts  •  Escrow protected", font=font(32, bold=False), fill=(220, 250, 245))
    save(og, "src/assets/og-image.png")


if __name__ == "__main__":
    main()
