"""Generate quarter-weight references with the same actual sampler and endpoints."""
import json
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
from sampler import StyleSampler,ROOT


def main():
    config=json.loads((ROOT/'config.json').read_text());out=ROOT/'outputs'
    source=Image.open(out/'hero-real.png').convert('RGB');target=Image.open(out/'hero-illustrated.png').convert('RGB')
    sampler=StyleSampler(config)
    for weight in [.25,.75]:
        name=f'hero-generated-{round(weight*100):03d}.png'
        if not (out/name).exists():
            image=sampler.sample(source,target,weight=weight,
                audit_path=ROOT/'benchmarks'/f'quarter-{round(weight*100):03d}-state-audit.pt',label=f'style weight {weight}')
            image.save(out/name)
    names=['hero-real.png','hero-generated-025.png','hero-generated-middle.png','hero-generated-075.png','hero-illustrated.png']
    labels=['REAL SOURCE','WEIGHT 0.25','WEIGHT 0.50','WEIGHT 0.75','ILLUSTRATED ENDPOINT']
    board=Image.new('RGB',(2400,350),(16,22,31));d=ImageDraw.Draw(board)
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    for i,(name,label) in enumerate(zip(names,labels)):
        d.text((i*480+12,13),label,font=ImageFont.truetype(font,20),fill=(178,229,241))
        board.paste(Image.open(out/name).convert('RGB').resize((476,268)),(i*480+2,48))
    d.text((14,328),'Numerical mixing coefficients, not guaranteed perceptual percentages. Every middle image is generated, not an opacity blend.',font=ImageFont.truetype(font,16),fill=(180,196,212))
    board.save(out/'generated-style-progression.jpg',quality=95)
    (out/'style-grid.json').write_text(json.dumps({'weights':[0,.25,.5,.75,1],'files':names,
        'timings':sampler.timings,'method':'Direct shared-noise state and prediction mixing of the same endpoints; not recursive image interpolation.',
        'caution':'These are numerical style weights; perceptual progression can be nonlinear.'},indent=2)+'\n')
    print('Style grid complete.',flush=True)


if __name__=='__main__':main()
