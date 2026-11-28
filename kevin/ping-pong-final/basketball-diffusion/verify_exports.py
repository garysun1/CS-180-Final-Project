"""Decode final videos and measure consistency, preservation, and sampler audit."""
from pathlib import Path
import json,subprocess,shutil
import cv2,numpy as np
from PIL import Image,ImageDraw,ImageFont
from sampler import ROOT,spatial_weight
from render_video import load_frames,Motion


def probe(path):
    return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries',
        'format=duration:stream=codec_type,width,height,nb_frames,r_frame_rate,duration,start_time','-of','json',str(path)]))


def temporal_measure(config,manifest):
    active=json.loads((ROOT/'outputs/active-run.json').read_text());cache=Path(active['cache'])
    _,native=load_frames(config);motion=Motion(config['width'],config['height']);m=spatial_weight(config['width'],config['height'])
    metrics=[];indices=manifest['anchor_indices']
    for previous,current in zip(indices[:-1],indices[1:]):
        mapping=motion.mapping(native[current],native[previous]);mask=(mapping[2]>.5)&(m>.2)&(m<.8)
        if mask.sum()<50:continue
        def image(i,name):return np.asarray(Image.open(cache/f'{i:04d}'/name).convert('RGB')).astype(np.float32)
        raw=float(np.abs(image(current,'bridge-raw.png')-motion.warp(image(previous,'bridge-raw.png'),mapping))[mask].mean())
        stabilized=float(np.abs(image(current,'hybrid.png')-motion.warp(image(previous,'hybrid.png'),mapping))[mask].mean())
        metrics.append({'previous':previous,'current':current,'valid_pixels':int(mask.sum()),'raw_warp_mae':raw,'stabilized_warp_mae':stabilized})
    return {'pairs':metrics,'mean_raw':float(np.mean([m['raw_warp_mae'] for m in metrics])) if metrics else None,
        'mean_stabilized':float(np.mean([m['stabilized_warp_mae'] for m in metrics])) if metrics else None,
        'interpretation':'Source-flow-warp appearance residual inside transition band; not a complete temporal/perceptual-quality metric.'}


def main():
    cv2.setNumThreads(4);out=ROOT/'outputs';manifest=json.loads((out/'video-manifest.json').read_text())
    config=json.loads((ROOT/'config.json').read_text());expected=manifest['frames'];exports=[]
    for name in ['basketball-generated-bridge.mp4','basketball-crossfade-baseline.mp4','basketball-illustrated.mp4','basketball-method-comparison.mp4']:
        path=out/name;info=probe(path);v=next(s for s in info['streams'] if s['codec_type']=='video')
        assert int(v['nb_frames'])==expected,(name,v)
        assert [v['width'],v['height']]==[1280,720]
        assert v['r_frame_rate']=='30/1'
        assert abs(float(v['duration'])-expected/30)<.001
        decoded=subprocess.run(['ffmpeg','-hide_banner','-v','error','-i',str(path),'-f','null','-'],capture_output=True,text=True)
        assert decoded.returncode==0 and not decoded.stderr,(name,decoded.stderr)
        exports.append({'file':name,'frames':int(v['nb_frames']),'seconds':float(v['duration']),'size':[1280,720],
            'full_decode':'passed','audio':any(s['codec_type']=='audio' for s in info['streams'])})
        print(name,'decoded successfully',flush=True)
    paths=[ROOT/'assets/source-clip.mp4',out/'basketball-generated-bridge.mp4',out/'basketball-crossfade-baseline.mp4',out/'basketball-illustrated.mp4']
    caps=[cv2.VideoCapture(str(p)) for p in paths];m=spatial_weight(1280,720,config['seam_start'],config['seam_end'])
    real_mask=m==0;paint_mask=m==1;middle_mask=(m>.2)&(m<.8);left=[];right=[];middle=[];samples=[]
    for index in range(expected):
        images=[]
        for cap in caps:
            ok,f=cap.read();assert ok,(index,len(images));images.append(f)
        source,generated,baseline,ink=images
        left.append(float(np.abs(source.astype(np.float32)-generated.astype(np.float32))[real_mask].mean()))
        right.append(float(np.abs(generated.astype(np.float32)-baseline.astype(np.float32))[paint_mask].mean()))
        middle.append(float(np.abs(generated.astype(np.float32)-baseline.astype(np.float32))[middle_mask].mean()))
        if index in [0,24,42,72,95]:samples.append((index,images))
    for cap in caps:cap.release()
    # H.264 can introduce differences even when input pixels were identical.
    assert max(left)<12,('Unexpected left-region mismatch',max(left))
    assert max(right)<12,('Unexpected common-endpoint mismatch',max(right))
    assert np.mean(middle)>1,'No material difference from crossfade'
    assert all(c['left_preserved'] and c['right_matches_baseline'] for c in manifest['preservation_checks'])
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf';board=Image.new('RGB',(1920,400*len(samples)),(16,22,31));d=ImageDraw.Draw(board)
    for row,(index,images) in enumerate(samples):
        for col,(name,image) in enumerate(zip(['ORIGINAL','PIXEL CROSSFADE','GENERATED BRIDGE'],[images[0],images[2],images[1]])):
            x=col*640;y=row*400;d.text((x+12,y+10),f'{name}  /  {index/30:.2f}s',font=ImageFont.truetype(font,19),fill=(188,226,241))
            board.paste(Image.fromarray(cv2.cvtColor(cv2.resize(image,(640,360)),cv2.COLOR_BGR2RGB)),(x,y+40))
    board.save(out/'export-contact-sheet.jpg',quality=94)
    from make_report import audit
    active=json.loads((out/'active-run.json').read_text());cache=Path(active['cache'])
    tensor_audits=[]
    for path in sorted(cache.glob('*/mixed-state.pt')):
        destination=ROOT/'benchmarks'/f'video-frame-{path.parent.name}-state-audit.pt'
        shutil.copy2(path,destination);tensor_audits.append(audit(destination))
        for name in ['source.png','ink-raw.png','bridge-raw.png']:
            shutil.copy2(path.parent/name,out/f'audit-frame-{path.parent.name}-{name}')
    report={'exports':exports,'video_tensor_audits':tensor_audits,'all_frames_preserved_before_encoding':True,
        'decoded_real_region_rgb_mae':{'mean':float(np.mean(left)),'max_frame':max(left)},
        'decoded_common_illustrated_region_rgb_mae':{'mean':float(np.mean(right)),'max_frame':max(right)},
        'decoded_generated_vs_crossfade_middle_rgb_mae':float(np.mean(middle)),
        'temporal':temporal_measure(config,manifest),'visual_contact_sheet':'export-contact-sheet.jpg',
        'caution':'Numeric differences and preservation checks do not establish superior visual quality, exact anatomy, or a perceptually equal style midpoint.'}
    (out/'export-validation.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2),flush=True)


if __name__=='__main__':main()
