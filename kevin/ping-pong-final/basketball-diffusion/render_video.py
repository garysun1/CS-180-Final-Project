"""Render diffusion anchor frames, then source-flow-guided in-between frames.

Only anchor frames run the diffusion sampler. Dense optical flow from the real
clip transports their generated textures to intermediate source poses. This is
not a native video diffusion model, and occlusion artifacts remain possible.
"""
from pathlib import Path
import argparse,hashlib,json,time,subprocess
import cv2,numpy as np
from PIL import Image,ImageDraw,ImageFont
from sampler import StyleSampler,ROOT,spatial_weight


def smooth(x):
    x=np.clip(x,0,1);return x*x*(3-2*x)


def finish_bridge(source,ink,generated,weight):
    """Join generated interior to identical real/ink outer regions."""
    m=weight[:,:,None]
    baseline=source.astype(np.float32)*(1-m)+ink.astype(np.float32)*m
    feather=(smooth(weight/.12)*smooth((1-weight)/.12))[:,:,None]
    hybrid=baseline*(1-feather)+generated.astype(np.float32)*feather
    hybrid=np.round(np.clip(hybrid,0,255)).astype(np.uint8)
    baseline=np.round(np.clip(baseline,0,255)).astype(np.uint8)
    real=weight==0;paint=weight==1
    hybrid[real]=source[real];hybrid[paint]=ink[paint]
    baseline[real]=source[real];baseline[paint]=ink[paint]
    return hybrid,baseline


class Motion:
    def __init__(self,width,height):
        self.flow=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        self.xx,self.yy=np.meshgrid(np.arange(width,dtype=np.float32),np.arange(height,dtype=np.float32))

    def mapping(self,current,reference):
        a=cv2.cvtColor(current,cv2.COLOR_RGB2GRAY);b=cv2.cvtColor(reference,cv2.COLOR_RGB2GRAY)
        backward=self.flow.calc(a,b,None)
        forward=self.flow.calc(b,a,None)
        mx=self.xx+backward[:,:,0];my=self.yy+backward[:,:,1]
        forward_at=cv2.remap(forward,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
        fb=np.linalg.norm(backward+forward_at,axis=2)
        reference_at=cv2.remap(reference,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT_101)
        photo=np.mean(np.abs(current.astype(np.float32)-reference_at.astype(np.float32)),axis=2)
        valid=(mx>=0)&(mx<current.shape[1]-1)&(my>=0)&(my<current.shape[0]-1)
        confidence=np.exp(-np.maximum(fb-1,0)/3)*np.exp(-photo/40)*valid
        return mx,my,confidence.astype(np.float32)

    @staticmethod
    def warp(image,mapping):
        mx,my,_=mapping
        return cv2.remap(image,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT_101)


def load_frames(config):
    cap=cv2.VideoCapture(str(ROOT/'assets/source-clip.mp4'));frames=[]
    while True:
        ok,bgr=cap.read()
        if not ok:break
        frames.append(cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB))
    cap.release()
    if not frames:raise RuntimeError('No source frames')
    native=[cv2.resize(f,(config['width'],config['height']),interpolation=cv2.INTER_AREA) for f in frames]
    return frames,native


def anchors(config,total):
    stride=max(1,round(config['output_fps']/config['keyframe_fps']))
    return sorted(set(range(0,total,stride))|{total-1})


def generate(config,frames,native,cache):
    sampler=StyleSampler(config);motion=Motion(config['width'],config['height'])
    weight=spatial_weight(config['width'],config['height'],config['seam_start'],config['seam_end'])
    indices=anchors(config,len(frames));records=[];previous=None
    for count,index in enumerate(indices):
        directory=cache/f'{index:04d}';directory.mkdir(exist_ok=True)
        source=Image.fromarray(native[index])
        ink_path=directory/'ink.png';hybrid_path=directory/'hybrid.png'
        print(f'ANCHOR {count+1}/{len(indices)}: source frame {index}',flush=True)
        if ink_path.exists() and hybrid_path.exists():
            ink=np.asarray(Image.open(ink_path).convert('RGB'));hybrid=np.asarray(Image.open(hybrid_path).convert('RGB'))
            records.append({'frame':index,'cached':True})
        else:
            started=time.perf_counter();source.save(directory/'source.png')
            ink_raw=sampler.sample(source,weight=1,strength=config['endpoint_strength'],label=f'frame {index} illustrated')
            ink_raw.save(directory/'ink-raw.png')
            bridge_raw=sampler.sample(source,ink_raw,weight=weight,anchor_real=True,anchor_target=True,
                audit_path=directory/'mixed-state.pt' if count in [0,len(indices)//2] else None,
                label=f'frame {index} generated bridge')
            bridge_raw.save(directory/'bridge-raw.png')
            ink=np.asarray(ink_raw).copy();hybrid=np.asarray(bridge_raw).copy()
            if previous is not None and config['temporal_post_weight']>0:
                prev_index,prev_ink,prev_hybrid=previous
                mapping=motion.mapping(native[index],native[prev_index])
                alpha=(mapping[2]*config['temporal_post_weight'])[:,:,None]
                ink=np.round(ink*(1-alpha)+motion.warp(prev_ink,mapping)*alpha).astype(np.uint8)
                hybrid=np.round(hybrid*(1-alpha)+motion.warp(prev_hybrid,mapping)*alpha).astype(np.uint8)
            hybrid,_=finish_bridge(native[index],ink,hybrid,weight)
            Image.fromarray(ink).save(ink_path);Image.fromarray(hybrid).save(hybrid_path)
            record={'frame':index,'seconds':time.perf_counter()-started,'cached':False}
            records.append(record)
            (directory/'metadata.json').write_text(json.dumps(record,indent=2)+'\n')
        previous=(index,ink,hybrid)
        (cache/'generation-progress.json').write_text(json.dumps({'anchors':indices,'finished':records,'sampler_timings':sampler.timings},indent=2)+'\n')
    return indices


def encoder(path,width=1280,height=720,fps=30):
    return subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
        '-s',f'{width}x{height}','-r',str(fps),'-i','-','-an','-c:v','libx264','-preset','fast','-crf','18',
        '-pix_fmt','yuv420p','-movflags','+faststart',str(path)],stdin=subprocess.PIPE)


def interpolate(config,frames,native,cache,indices):
    out=ROOT/'outputs';motion=Motion(config['width'],config['height'])
    weight=spatial_weight(1280,720,config['seam_start'],config['seam_end'])
    ink_keys={i:np.asarray(Image.open(cache/f'{i:04d}/ink.png').convert('RGB')) for i in indices}
    hybrid_keys={i:np.asarray(Image.open(cache/f'{i:04d}/hybrid.png').convert('RGB')) for i in indices}
    paths={'hybrid':out/'basketball-generated-bridge.mp4','baseline':out/'basketball-crossfade-baseline.mp4',
        'ink':out/'basketball-illustrated.mp4','comparison':out/'basketball-method-comparison.mp4'}
    writers={k:encoder(p,fps=config['output_fps']) for k,p in paths.items()}
    # Labels belong only in diagnostic comparison; the main clip has no divider.
    canvas=Image.new('RGB',(1280,720),(16,23,32));d=ImageDraw.Draw(canvas)
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    d.text((34,48),'GENERATING THE WORLD BETWEEN',font=ImageFont.truetype(font,29),fill=(237,243,248))
    d.text((34,133),'PIXEL CROSSFADE',font=ImageFont.truetype(font,19),fill=(198,211,223))
    d.text((673,133),'GENERATED MATERIAL BRIDGE',font=ImageFont.truetype(font,19),fill=(164,232,237))
    d.text((34,590),'Same source motion and same outer worlds. Different middle material.',font=ImageFont.truetype(font,19),fill=(215,224,233))
    d.text((34,633),'Shared-noise latent mixing + model prediction mixing / flow-guided video',font=ImageFont.truetype(font,15),fill=(151,175,196))
    comparison_base=np.asarray(canvas).copy();checks=[];pointer=0
    try:
        for index,source in enumerate(frames):
            while pointer+1<len(indices) and indices[pointer+1]<index:pointer+=1
            if index in ink_keys:
                ink=ink_keys[index];generated=hybrid_keys[index]
            else:
                left=indices[pointer];right=indices[min(pointer+1,len(indices)-1)]
                u=(index-left)/max(1,right-left)
                ml=motion.mapping(native[index],native[left]);mr=motion.mapping(native[index],native[right])
                wl=((1-u)*(.15+.85*ml[2]))[:,:,None];wr=(u*(.15+.85*mr[2]))[:,:,None]
                denom=wl+wr+1e-6
                ink=np.round((motion.warp(ink_keys[left],ml)*wl+motion.warp(ink_keys[right],mr)*wr)/denom).clip(0,255).astype(np.uint8)
                generated=np.round((motion.warp(hybrid_keys[left],ml)*wl+motion.warp(hybrid_keys[right],mr)*wr)/denom).clip(0,255).astype(np.uint8)
            ink=cv2.resize(ink,(1280,720),interpolation=cv2.INTER_CUBIC)
            generated=cv2.resize(generated,(1280,720),interpolation=cv2.INTER_CUBIC)
            hybrid,baseline=finish_bridge(source,ink,generated,weight)
            real_mask=weight==0;ink_mask=weight==1
            assert np.array_equal(hybrid[real_mask],source[real_mask])
            assert np.array_equal(hybrid[ink_mask],baseline[ink_mask])
            checks.append({'frame':index,'left_preserved':True,'right_matches_baseline':True})
            comp=comparison_base.copy();comp[190:550,:640]=cv2.resize(baseline,(640,360),interpolation=cv2.INTER_AREA)
            comp[190:550,640:]=cv2.resize(hybrid,(640,360),interpolation=cv2.INTER_AREA)
            for key,frame in [('hybrid',hybrid),('baseline',baseline),('ink',ink),('comparison',comp)]:writers[key].stdin.write(np.ascontiguousarray(frame).tobytes())
            if index in [0,24,42,60,90]:
                Image.fromarray(hybrid).save(out/f'video-preview-{index:03d}.jpg',quality=95)
                if index==42:Image.fromarray(comp).save(out/'method-comparison-preview.jpg',quality=95)
            if index%15==0:print(f'Assembled frame {index}/{len(frames)}',flush=True)
    finally:
        for writer in writers.values():writer.stdin.close()
    for key,writer in writers.items():
        if writer.wait():raise RuntimeError(f'Encoder failed: {key}')
    report={'frames':len(frames),'fps':config['output_fps'],'diffusion_anchor_count':len(indices),'anchor_indices':indices,
        'model_native_size':[config['width'],config['height']],'export_size':[1280,720],
        'in_between_frames':'Source-guided bidirectional dense optical-flow warping; not individually diffused.',
        'temporal_post_weight':config['temporal_post_weight'],'preservation_checks':checks,
        'source_audio':'Source has no audio; exports silent.',
        'limits':'Not native video diffusion. Anatomy, tiny ball detail, fast motion, and occlusions can drift. Style weights are numerical controls, not guaranteed perceptual percentages.'}
    (out/'video-manifest.json').write_text(json.dumps(report,indent=2)+'\n')


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--assemble-only',action='store_true');args=parser.parse_args()
    cv2.setNumThreads(4);config=json.loads((ROOT/'config.json').read_text())
    frames,native=load_frames(config)
    model_revisions={k:v['revision'] for k,v in json.loads((ROOT/'models.json').read_text()).items()}
    source_sha=hashlib.sha256((ROOT/'assets/source-clip.mp4').read_bytes()).hexdigest()
    signature=hashlib.sha256((json.dumps(config,sort_keys=True)+(ROOT/'sampler.py').read_text()+
        json.dumps(model_revisions,sort_keys=True)+source_sha).encode()).hexdigest()[:12]
    cache=ROOT/'outputs'/'keyframes'/signature;cache.mkdir(parents=True,exist_ok=True)
    (cache/'config.json').write_text(json.dumps(config,indent=2)+'\n')
    (ROOT/'outputs/active-run.json').write_text(json.dumps({'cache':str(cache),'signature':signature},indent=2)+'\n')
    indices=anchors(config,len(frames)) if args.assemble_only else generate(config,frames,native,cache)
    if not all((cache/f'{i:04d}/hybrid.png').exists() for i in indices):raise RuntimeError('Missing diffusion anchors')
    interpolate(config,frames,native,cache,indices)
    print('Video render complete.',flush=True)


if __name__=='__main__':main()
