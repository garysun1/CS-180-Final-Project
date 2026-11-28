"""Lay out generated material references without synthesizing or retouching them."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont

ROOT=Path(__file__).resolve().parent
FILES=[('style-000-real.jpg','REAL WATER','Recorded source'),
       ('style-025-quarter.png','EARLY PIGMENT','Midpoint of real + hybrid'),
       ('style-050-middle.png','HYBRID WATER / PAINT','Midpoint of real + painted'),
       ('style-075-quarter.png','LATE PIGMENT','Midpoint of hybrid + painted'),
       ('style-100-paint.png','LIVING PAINT OCEAN','Generated endpoint')]


def main():
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    board=Image.new('RGB',(2560,760),(17,23,31));d=ImageDraw.Draw(board)
    title=ImageFont.truetype(font,32);label=ImageFont.truetype(font,20);small=ImageFont.truetype(font,15)
    d.text((22,18),'PIGMENT TIDE  /  RECURSIVE MATERIAL SYNTHESIS',font=title,fill=(237,242,249))
    d.text((22,63),'Same surfing frame; each intermediate is generated as a whole material. Midpoints are perceptual targets, not measured percentages.',font=small,fill=(171,192,208))
    for i,(name,heading,caption) in enumerate(FILES):
        image=Image.open(ROOT/'assets'/name).convert('RGB');x=i*512
        d.text((x+15,105),heading,font=label,fill=(180,227,243))
        board.paste(image.resize((508,286)),(x+2,140))
        d.text((x+15,438),caption,font=small,fill=(226,231,237))
        w,h=image.size
        crop=image.crop((int(w*.025),int(h*.30),int(w*.34),int(h*.72)))
        board.paste(crop.resize((508,250)),(x+2,477))
    d.text((21,738),'Bottom row: water-surface detail. Source footage: ROMAN ODINTSOV / Pexels. Generated references: built-in image_gen.',font=small,fill=(171,192,208))
    board.save(ROOT/'recursive-style-board.jpg',quality=95)
    print('Saved recursive-style-board.jpg')


if __name__=='__main__':main()
