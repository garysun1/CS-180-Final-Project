"""Produce measured sampler audit and a labeled comparison of actual outputs."""
from pathlib import Path
import json,hashlib
import torch,cv2,numpy as np
from PIL import Image,ImageDraw,ImageFont
from diffusers import DDIMScheduler
from sampler import ROOT,spatial_weight
from render_video import finish_bridge


def audit(path):
    data=torch.load(path,map_location='cpu',weights_only=True)
    w=data['weight']
    expected=data['noisy_a']*(1-w)+data['noisy_b']*w
    literal_error=float((expected.float()-data['initial_mixed_state'].float()).abs().max())
    scheduler=DDIMScheduler.from_config(data['scheduler_config'])
    noisy_clean_mix=scheduler.add_noise(data['a']*(1-w)+data['b']*w,data['shared_noise'],data['timestep'].reshape(1))
    equivalence_error=float((noisy_clean_mix.float()-data['initial_mixed_state'].float()).abs().max())
    assert literal_error<.02,literal_error
    assert equivalence_error<.03,equivalence_error
    return {'artifact':str(path.relative_to(ROOT)),'literal_mixed_state_max_error':literal_error,
        'equivalent_shared_noise_formula_max_error':equivalence_error,'arithmetic_dtype':str(data['a'].dtype),
        'actual_start_training_timestep':int(data['timestep']),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}


def edge_overlap(reference,image):
    # Geometry proxy only, restricted away from deliberately edited background.
    gray_a=cv2.cvtColor(reference,cv2.COLOR_RGB2GRAY);gray_b=cv2.cvtColor(image,cv2.COLOR_RGB2GRAY)
    a=cv2.Canny(gray_a,100,190);b=cv2.Canny(gray_b,100,190)
    a[:int(a.shape[0]*.42)]=0;b[:int(b.shape[0]*.42)]=0
    da=cv2.distanceTransform(255-a,cv2.DIST_L2,3);db=cv2.distanceTransform(255-b,cv2.DIST_L2,3)
    precision=float(np.mean(da[b>0]<=3)) if np.any(b) else 0
    recall=float(np.mean(db[a>0]<=3)) if np.any(a) else 0
    return {'generated_edge_precision_within_3px':precision,'source_edge_recall_within_3px':recall,
        'caution':'Edge overlap is not an anatomy or perceptual-quality score.'}


def main():
    out=ROOT/'outputs';record=json.loads((ROOT/'benchmarks/first-frame.json').read_text());cfg=record['config']
    files=['hero-real.png','hero-illustrated.png','hero-pixel-crossfade.png','hero-latent-average-no-denoise.png',
        'hero-generated-middle.png','hero-spatial-hybrid.png']
    images={f:np.asarray(Image.open(out/f).convert('RGB')) for f in files}
    weight=spatial_weight(cfg['width'],cfg['height'],cfg['seam_start'],cfg['seam_end'])
    hybrid,baseline=finish_bridge(images[files[0]],images[files[1]],images[files[5]],weight)
    Image.fromarray(hybrid).save(out/files[5]);Image.fromarray(baseline).save(out/'hero-spatial-crossfade.png')
    images[files[5]]=hybrid
    # Measurements describe differences, not an unsupported win over baseline.
    gen=images[files[4]];pixel=images[files[2]]
    metrics={'generated_vs_pixel_crossfade_rgb_mae':float(np.abs(gen.astype(np.float32)-pixel.astype(np.float32)).mean()),
        'generated_vs_pixel_crossfade_fraction_changed_over_8_levels':float((np.abs(gen.astype(np.float32)-pixel.astype(np.float32)).max(axis=2)>8).mean()),
        'generated_middle_edge_proxy':edge_overlap(images[files[0]],gen),
        'pixel_crossfade_edge_proxy':edge_overlap(images[files[0]],pixel),
        'interpretation':'Differences and edge overlap do not prove that a style is perceptually halfway or visually better.'}
    report={'global_middle_audit':audit(ROOT/'benchmarks/middle-state-audit.pt'),
        'spatial_middle_audit':audit(ROOT/'benchmarks/spatial-state-audit.pt'),'image_measurements':metrics,
        'model_runtime':record['timings'],'method':'Shared-noise VAE latent interpolation + shared-state noise-prediction mixing with common ControlNet geometry residuals.'}
    (ROOT/'benchmarks/sampler-validation.json').write_text(json.dumps(report,indent=2)+'\n')
    labels=['REAL SOURCE','ILLUSTRATED ENDPOINT','PIXEL CROSSFADE: 50/50',
        'LATENT AVERAGE: NO DENOISING','GENERATED MIDDLE: 50/50','SPATIAL GENERATED BRIDGE']
    w,h=cfg['width'],cfg['height'];board=Image.new('RGB',(w*3,(h+62)*2+66),(16,22,31));d=ImageDraw.Draw(board)
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf';title=ImageFont.truetype(font,22);small=ImageFont.truetype(font,15)
    d.text((20,17),'THE WORLD BETWEEN  /  ACTUAL DIFFUSION SAMPLER ABLATION',font=title,fill=(231,239,248))
    for i,(name,label) in enumerate(zip(files,labels)):
        x=i%3*w;y=66+(i//3)*(h+62)
        d.text((x+15,y+14),label,font=title,fill=(170,226,238));board.paste(Image.fromarray(images[name]),(x,y+54))
    board.save(out/'sampler-ablation.jpg',quality=95)
    # Magnified matched crop makes material changes easier to inspect.
    crop=(int(w*.40),int(h*.40),int(w*.70),int(h*.92))
    names=[files[0],files[2],files[4],files[1]];titles=['REAL','PIXEL CROSSFADE','GENERATED MIDDLE','ILLUSTRATED']
    detail=Image.new('RGB',(1600,540),(16,22,31));d=ImageDraw.Draw(detail)
    for i,(name,label) in enumerate(zip(names,titles)):
        d.text((i*400+12,14),label,font=title,fill=(170,226,238))
        im=Image.fromarray(images[name]).crop(crop);im.thumbnail((390,480))
        detail.paste(im,(i*400+5,54))
    detail.save(out/'material-detail-comparison.jpg',quality=95)
    print(json.dumps(report,indent=2))


if __name__=='__main__':main()
