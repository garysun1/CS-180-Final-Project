from pathlib import Path
import argparse,json,time
import cv2,numpy as np
from PIL import Image
from sampler import StyleSampler,ROOT,spatial_weight


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--quick',action='store_true');args=parser.parse_args()
    config=json.loads((ROOT/'config.json').read_text())
    if args.quick:config.update(width=512,height=288,steps=24)
    cap=cv2.VideoCapture(str(ROOT/'assets/source-basketball.mp4'));cap.set(cv2.CAP_PROP_POS_MSEC,config['hero_time']*1000)
    ok,frame=cap.read();cap.release()
    if not ok:raise RuntimeError('Could not extract basketball keyframe')
    source=Image.fromarray(cv2.cvtColor(cv2.resize(frame,(config['width'],config['height']),interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2RGB))
    source.save(ROOT/'outputs/hero-real.png')
    load_started=time.perf_counter();sampler=StyleSampler(config)
    print(f'Loaded sampler in {time.perf_counter()-load_started:.1f}s',flush=True)
    endpoint=sampler.sample(source,weight=1,strength=config['endpoint_strength'],label='illustrated endpoint')
    endpoint.save(ROOT/'outputs/hero-illustrated.png')
    pixel=Image.blend(source,endpoint,.5);pixel.save(ROOT/'outputs/hero-pixel-crossfade.png')
    with __import__('torch').inference_mode():
        latent_mean=sampler.decode((sampler.encode(source)+sampler.encode(endpoint))*.5)
        latent_mean.save(ROOT/'outputs/hero-latent-average-no-denoise.png')
    middle=sampler.sample(source,endpoint,weight=.5,audit_path=ROOT/'benchmarks/middle-state-audit.pt',label='50-50 generated middle')
    middle.save(ROOT/'outputs/hero-generated-middle.png')
    weight=spatial_weight(config['width'],config['height'],config['seam_start'],config['seam_end'])
    spatial=sampler.sample(source,endpoint,weight=weight,anchor_real=True,anchor_target=True,audit_path=ROOT/'benchmarks/spatial-state-audit.pt',label='spatial hybrid')
    array=np.asarray(spatial).copy();original=np.asarray(source);stop=int(config['seam_start']*config['width'])
    right=int(np.ceil(config['seam_end']*config['width']))
    array[:,:stop]=original[:,:stop];array[:,right:]=np.asarray(endpoint)[:,right:]
    Image.fromarray(array).save(ROOT/'outputs/hero-spatial-hybrid.png')
    baseline=np.round(original*(1-weight[:,:,None])+np.asarray(endpoint)*weight[:,:,None]).astype(np.uint8)
    Image.fromarray(baseline).save(ROOT/'outputs/hero-spatial-crossfade.png')
    (ROOT/'benchmarks/first-frame.json').write_text(json.dumps({'config':config,'timings':sampler.timings},indent=2)+'\n')
    print('Benchmark complete.',flush=True)


if __name__=='__main__':main()
