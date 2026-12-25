"""Recreate Keyboard Hub's four-tile logo as a transparent, multi-size Windows icon.

Colors reproduce the visible CSS tiles on the app's dark background. Rendering
at 8x before downsampling keeps the rotated, rounded corners clean at small sizes.
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SCALE = 8
SIDE = 256
WORK = SIDE * SCALE
# The on-screen logo uses a 30 px square, a 3 px gap and 3 px corner radius.
# Its 10° rotation expands its bounds; 70.3% unrotated gives ~81% coverage.
size = 180 * SCALE
gap = size // 10
cell = (size - gap) // 2
radius = size // 10
colors = ((196, 247, 113, 255), (147, 185, 90, 255),
          (104, 132, 71, 255), (196, 247, 113, 255))


def generate(root=ROOT):
    tiles = Image.new('RGBA', (WORK, WORK), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tiles)
    left = (WORK - size) // 2
    top = (WORK - size) // 2
    for i, color in enumerate(colors):
        x = left + (i % 2) * (cell + gap)
        y = top + (i // 2) * (cell + gap)
        draw.rounded_rectangle((x, y, x + cell - 1, y + cell - 1), radius=radius, fill=color)
    # Positive PIL angles rotate counterclockwise, as CSS rotate(-10deg) does on screen.
    tiles = tiles.rotate(10, resample=Image.Resampling.BICUBIC)
    icon = tiles.resize((SIDE, SIDE), Image.Resampling.LANCZOS)
    icon.save(root / 'tools' / 'keystudio-icon-preview.png')
    icon.save(root / 'src-tauri' / 'icons' / 'icon.ico', format='ICO',
              sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
    print('Generated transparent icon with sizes 16, 24, 32, 48, 64, 128, 256.')


if __name__ == '__main__':
    generate()
