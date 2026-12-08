"""Dominant colour tags from a small RGB preview frame. NumPy only."""
import numpy as np

NAMES = ("black", "grey", "white", "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "brown")
# Upper hue bound in degrees for each chromatic name, in order round the wheel.
HUES = ((15, "red"), (45, "orange"), (70, "yellow"), (165, "green"), (195, "cyan"),
        (255, "blue"), (290, "purple"), (345, "pink"), (360, "red"))
DEFAULT_SKY = (0, 0, 1, 1/3)


def yuv420_to_rgb(planes, width, height):
    """Convert a planar YUV420 (Rec. 709, limited range) buffer of shape (height*3/2, stride) to RGB."""
    planes = np.asarray(planes)
    half = planes.shape[1] // 2
    y = planes[:height, :width].astype(np.float32) - 16
    u = planes[height:height + height//4].reshape(height//2, half)[:, :width//2].astype(np.float32) - 128
    v = planes[height + height//4:height + height//2].reshape(height//2, half)[:, :width//2].astype(np.float32) - 128
    u, v = (np.repeat(np.repeat(c, 2, 0), 2, 1) for c in (u, v))
    rgb = np.stack((1.164*y + 1.793*v, 1.164*y - 0.213*u - 0.533*v, 1.164*y + 2.112*u), -1)
    return np.clip(rgb, 0, 255).astype(np.uint8)


def classify(rgb):
    """Index into NAMES for every pixel of an (..., 3) uint8 array."""
    pixels = np.asarray(rgb).astype(np.float32) / 255
    r, g, b = pixels[..., 0], pixels[..., 1], pixels[..., 2]
    high, low = pixels.max(-1), pixels.min(-1)
    spread = high - low
    safe = np.where(spread == 0, 1, spread)
    hue = np.where(high == r, (g - b)/safe % 6, np.where(high == g, (b - r)/safe + 2, (r - g)/safe + 4)) * 60
    saturation = spread / np.where(high == 0, 1, high)
    result = np.empty(hue.shape, np.uint8)
    lower = 0
    for upper, name in HUES:
        result[(hue >= lower) & (hue < upper)] = NAMES.index(name)
        lower = upper
    result[(hue >= 10) & (hue < 45) & (high < 0.6)] = NAMES.index("brown")
    achromatic = (saturation < 0.15) | (spread < 0.10)
    result[achromatic] = NAMES.index("grey")
    result[achromatic & (high > 0.85)] = NAMES.index("white")
    result[high < 0.15] = NAMES.index("black")
    return result


def palette(rgb, limit=3, minimum=0.05):
    """The most common named colours, each with the mean hex of its pixels and its share of the frame."""
    pixels = np.asarray(rgb).reshape(-1, 3)
    if not len(pixels):
        return []
    names = classify(pixels)
    counts = np.bincount(names, minlength=len(NAMES))
    found = []
    for index in np.argsort(-counts, kind="stable")[:limit]:
        share = counts[index] / len(pixels)
        if share < minimum:
            break
        mean = pixels[names == index].mean(0).round().astype(int)
        found.append({"name": NAMES[index], "hex": "#%02x%02x%02x" % tuple(int(c) for c in mean), "share": round(float(share), 2)})
    return found


def region(config):
    box = config.get("sky_region", DEFAULT_SKY)
    if box is None:
        return None
    x0, y0, x1, y1 = (float(v) for v in box)
    if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
        raise ValueError("sky_region must be [x0, y0, x1, y1] fractions of the frame")
    return x0, y0, x1, y1


def tags(rgb, box=DEFAULT_SKY):
    """(colors, sky_color) for an RGB frame; sky_color is the main colour inside the sky box, or None."""
    rgb = np.asarray(rgb)
    sky = None
    if box is not None:
        height, width = rgb.shape[:2]
        x0, y0, x1, y1 = box
        top = palette(rgb[int(y0*height):max(int(y1*height), int(y0*height) + 1),
                          int(x0*width):max(int(x1*width), int(x0*width) + 1)], 1, 0)
        sky = {"name": top[0]["name"], "hex": top[0]["hex"]} if top else None
    return palette(rgb), sky
