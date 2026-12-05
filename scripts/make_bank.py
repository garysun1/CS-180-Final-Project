"""Build the style bank (portal/hosted/bank/): one picture per style, and bank.json listing them.

    python scripts/make_bank.py TEXTURE_DIR

The textures are flat artworks and materials from SDXL text-to-image (no scene in them), made with
court-collage/textures.py."""
import json
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'portal/hosted/bank'
SRC = Path(sys.argv[1])

STYLES = [  # id, file in TEXTURE_DIR, name
    ('bauhaus', 'bauhaus_0', 'Bauhaus'), ('cutout', 'cutout_0', 'Paper cut-outs'), ('memphis', 'memphis_0', 'Memphis'),
    ('opart', 'opart_0', 'Op art'), ('kandinsky', 'kandinsky_0', 'Kandinsky'), ('riso', 'riso_0', 'Risograph'),
    ('marbled', 'marbled_1', 'Marbled paper'), ('terrazzo', 'terrazzo_0', 'Terrazzo'),
    ('stainedglass', 'stainedglass_1', 'Stained glass'), ('mosaic', 'mosaic_0', 'Mosaic'), ('lego', 'lego_1', 'LEGO'),
    ('knit', 'knit_0', 'Knit'), ('embroidery', 'embroidery_0', 'Embroidery'), ('ukiyoe', 'ukiyoe_1', 'Ukiyo-e'),
    ('vangogh', 'vangogh_0', 'Van Gogh'), ('pointillism', 'pointillism_1', 'Pointillism'), ('chalk', 'chalk_0', 'Chalkboard'),
    ('blueprint', 'blueprint_0', 'Blueprint'), ('pixel', 'pixel_1', 'Pixel art'), ('lowpoly', 'lowpoly_1', 'Low poly'),
    ('woodcut', 'woodcut_0', 'Woodcut'), ('cyanotype', 'cyanotype_1', 'Cyanotype'), ('mondrian', 'mondrian_0', 'Mondrian'),
    ('klimt', 'klimt_0', 'Klimt gold'),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    for sid, src, name in STYLES:
        bgr = cv2.resize(cv2.imread(str(SRC / f'{src}.png')), (1024, 585), interpolation=cv2.INTER_AREA)
        cv2.imwrite(str(OUT / f'{sid}.jpg'), bgr, [cv2.IMWRITE_JPEG_QUALITY, 86])
        entries.append({'id': sid, 'name': name, 'file': f'{sid}.jpg'})
    (OUT / 'bank.json').write_text(json.dumps({'styles': entries}, indent=1))
    print('wrote', len(entries), 'styles,', sum(p.stat().st_size for p in OUT.iterdir()) // 1024, 'KB')


main()
