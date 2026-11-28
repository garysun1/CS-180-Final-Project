"""Reproducible rally cuts and frame-coherent, half-frame artistic animation.

These are source-driven non-photorealistic renderers, not neural style transfer
or reconstructed 3D Minecraft characters. Run with the repository's .venv.
"""
from pathlib import Path
import argparse
import json
import subprocess

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parent / 'IMG_8757.MOV'
W, H, FPS, SPLIT = 1280, 720, 30, 640
CUTS = [
    dict(name='01-long-exchange', start=254.6, end=265.0, style='voxel', description='Serve, sustained exchange, final reach.'),
    dict(name='02-fast-returns', start=116.6, end=123.8, style='oil', description='Quick exchanges and wide forehand reach.'),
    dict(name='03-closing-rally', start=340.8, end=348.5, style='comic', description='Compact rally, ending before foreground passerby.'),
]
LABELS = {'voxel': 'MINECRAFT-INSPIRED / PIXEL ART', 'oil': 'OIL PAINTING', 'comic': 'COMIC / CEL SHADING'}


def run(args):
    subprocess.run(args, check=True)


def cut_sources():
    for cut in CUTS:
        path = ROOT / 'clips' / f"{cut['name']}-original.mp4"
        if not path.exists():
            run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(cut['start']),
                 '-i', str(SOURCE), '-t', str(cut['end']-cut['start']), '-map', '0:v:0', '-map', '0:a:0?',
                 '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
                 '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(path)])


class Renderer:
    def __init__(self):
        self.net = cv2.dnn.readNet(str(ROOT.parent / 'ping-pong-worlds/person-segmentation.onnx'))
        yy, xx = np.mgrid[:H, :W-SPLIT].astype(np.float32)
        rng = np.random.default_rng(180)
        noise = rng.normal(0, 1, (H, W-SPLIT)).astype(np.float32)
        self.canvas = (0.8*np.sin(xx*1.6)+0.8*np.sin(yy*1.8)+
                       cv2.GaussianBlur(noise, (15, 3), 2)*2)[..., None]
        self.previous = None
        self.labels = {}
        font_path = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
        font = ImageFont.truetype(font_path, 17)
        small = ImageFont.truetype(font_path, 13)
        for style in LABELS:
            overlay = Image.new('RGBA', (W, H))
            d = ImageDraw.Draw(overlay)
            d.rounded_rectangle((26, 26, 196, 65), radius=6, fill=(12, 18, 25, 205))
            d.text((41, 36), 'ORIGINAL', font=font, fill=(255,255,255))
            d.rounded_rectangle((SPLIT+24, 26, W-26, 88), radius=6, fill=(12,18,25,215))
            d.text((SPLIT+40, 36), LABELS[style], font=font, fill=(255,225,159))
            d.text((SPLIT+40, 62), 'SAME PLAYER / SAME MOTION', font=small, fill=(225,231,235))
            rgba = np.asarray(overlay)
            self.labels[style] = (rgba[:,:,:3][:,:,::-1].astype(np.float32), rgba[:,:,3:4].astype(np.float32)/255)

    def person_mask(self, frame):
        crop = frame[:, SPLIT:]
        inp = cv2.cvtColor(cv2.resize(crop, (192,192)), cv2.COLOR_BGR2RGB).astype(np.float32)/127.5-1
        self.net.setInput(cv2.dnn.blobFromImage(inp))
        prob = cv2.resize(self.net.forward()[0,1], (W-SPLIT,H))
        mask = (prob > .25).astype(np.uint8)
        # Restrict relief to foreground player, excluding distant spectators.
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
        selected = np.zeros_like(mask)
        for i in range(1,count):
            x,y,w,h,area = stats[i]
            if h > 220 and area > 4000:
                selected[labels == i] = 1
        return selected

    def voxel(self, frame):
        crop = frame[:, SPLIT:]
        block = 10
        small = cv2.resize(crop, (64,72), interpolation=cv2.INTER_AREA)
        hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[:,:,1] = np.clip(hsv[:,:,1]*1.35,0,255)
        hsv[:,:,2] = np.clip(hsv[:,:,2]*1.12,0,255)
        color = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
        color = np.clip(np.round(color.astype(np.float32)/32)*32, 0,255)
        output = cv2.resize(color, (640,720), interpolation=cv2.INTER_NEAREST)
        mask = cv2.resize(self.person_mask(frame).astype(np.float32), (64,72), interpolation=cv2.INTER_AREA) > .3
        mask = cv2.resize(mask.astype(np.float32), (640,720), interpolation=cv2.INTER_NEAREST)
        yy,xx=np.mgrid[:720,:640]
        relief = np.ones((720,640),np.float32)
        relief[yy%block == 0] = 1.13
        relief[xx%block == 0] = 1.06
        relief[yy%block == block-1] = .82
        relief[xx%block == block-1] = .87
        # Clear cube-face highlights on animated actor; subtle ones on room.
        strength = .3 + .7*mask
        output *= (1+(relief-1)*strength)[...,None]
        return np.clip(output,0,255).astype(np.uint8)

    def oil(self, frame):
        crop = cv2.resize(frame[:, SPLIT:], (320,360), interpolation=cv2.INTER_AREA).astype(np.float32)
        # Kuwahara filter: choose lowest-variance of four overlapping quadrants.
        k = 7
        means=[]; variances=[]
        for anchor in [(0,0),(k-1,0),(0,k-1),(k-1,k-1)]:
            mean = cv2.boxFilter(crop, -1, (k,k), anchor=anchor, borderType=cv2.BORDER_REFLECT)
            square = cv2.boxFilter(crop*crop, -1, (k,k), anchor=anchor, borderType=cv2.BORDER_REFLECT)
            means.append(mean)
            variances.append(np.maximum(square-mean*mean,0).sum(axis=2))
        choice = np.argmin(np.stack(variances),axis=0)
        stack=np.stack(means)
        output=np.take_along_axis(stack,choice[None,:,:,None],axis=0)[0]
        output=cv2.resize(output,(640,720),interpolation=cv2.INTER_CUBIC)
        # Warm pigment palette and stationary fine canvas weave.
        output *= np.array([.94,1.025,1.10],np.float32)
        output = (output-110)*1.08+116+self.canvas
        return np.clip(output,0,255).astype(np.uint8)

    def comic(self, frame):
        crop = frame[:,SPLIT:]
        smooth=cv2.bilateralFilter(crop,7,55,45)
        hsv=cv2.cvtColor(smooth,cv2.COLOR_BGR2HSV)
        hsv[:,:,1]=np.clip(hsv[:,:,1].astype(np.float32)*1.35,0,255).astype(np.uint8)
        output=cv2.cvtColor(hsv,cv2.COLOR_HSV2BGR)
        output=np.clip((output.astype(np.int16)//40)*40+20,0,255).astype(np.uint8)
        gray=cv2.cvtColor(smooth,cv2.COLOR_BGR2GRAY)
        edges=cv2.Canny(gray,65,130)
        output[edges>0]=(27,23,29)
        yy,xx=np.mgrid[:H,:W-SPLIT]
        dots=((xx%7-3)**2+(yy%7-3)**2<2)&(gray<100)
        output[dots]=(output[dots].astype(np.float32)*.72).astype(np.uint8)
        return output

    def frame(self, frame, style, label=True):
        output=frame.copy()
        styled=getattr(self,style)(frame)
        # Only the right half changes. Blend first eight pixels to soften split.
        mix=np.clip(np.arange(W-SPLIT)/8,0,1).astype(np.float32)[None,:,None]
        output[:,SPLIT:]=np.clip(frame[:,SPLIT:]*(1-mix)+styled*mix,0,255).astype(np.uint8)
        # Preserve the tiny moving orange ball, which coarse blocks can erase.
        # This uses measured source pixels, never an invented trajectory.
        if self.previous is not None:
            hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
            orange = cv2.inRange(hsv, (3,130,130), (29,255,255))
            orange[:100] = 0; orange[353:] = 0; orange[:,:SPLIT] = 0
            moving = cv2.cvtColor(cv2.absdiff(frame,self.previous),cv2.COLOR_BGR2GRAY)
            for contour in cv2.findContours(orange,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
                x,y,w,h = cv2.boundingRect(contour)
                if not (2 <= cv2.contourArea(contour) <= 120 and 2 <= w <= 25 and 2 <= h <= 15):
                    continue
                if moving[y:y+h,x:x+w].mean() < 18:
                    continue
                x0=max(SPLIT,x-2); x1=min(W,x+w+2); y0=max(0,y-2); y1=min(H,y+h+2)
                output[y0:y1,x0:x1] = frame[y0:y1,x0:x1]
        self.previous = frame.copy()
        if label:
            color,alpha=self.labels[style]
            # Keep left footage untouched: label the styled side only.
            alpha[:,:SPLIT]=0
            output=np.clip(output*(1-alpha)+color*alpha,0,255).astype(np.uint8)
        return output


def render_clip(renderer, cut, style, target):
    source=ROOT/'clips'/f"{cut['name']}-original.mp4"
    cap=cv2.VideoCapture(str(source))
    temp=ROOT/f'.{target.stem}-silent.mp4'
    writer=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24',
        '-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','fast','-crf','18',
        '-pix_fmt','yuv420p','-movflags','+faststart',str(temp)],stdin=subprocess.PIPE)
    index=0
    renderer.previous = None
    try:
        while True:
            ok,frame=cap.read()
            if not ok:break
            frame=cv2.resize(frame,(W,H),interpolation=cv2.INTER_AREA)
            out=renderer.frame(frame,style)
            writer.stdin.write(out.tobytes())
            if index==60:cv2.imwrite(str(ROOT/'review'/f'{target.stem}-preview.jpg'),out)
            index+=1
            if index%90==0:print(f'{target.name}: {index} frames',flush=True)
    finally:
        cap.release();writer.stdin.close()
    if writer.wait()!=0:raise RuntimeError('Encoding failed')
    run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(temp),'-i',str(source),'-map','0:v:0',
         '-map','1:a:0?','-c:v','copy','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',str(target)])
    temp.unlink()
    print(f'Finished {target.name}: {index} frames',flush=True)


def concat(paths,target):
    listing=ROOT/f'.{target.stem}-concat.txt'
    listing.write_text(''.join(f"file '{p.as_posix()}'\n" for p in paths))
    run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(listing),
         '-c','copy','-movflags','+faststart',str(target)])
    listing.unlink()


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--preview',action='store_true');args=parser.parse_args()
    cv2.setNumThreads(4)
    (ROOT/'clips').mkdir(exist_ok=True);(ROOT/'review').mkdir(exist_ok=True)
    renderer=Renderer()
    if args.preview:
        cap=cv2.VideoCapture(str(SOURCE));cap.set(cv2.CAP_PROP_POS_MSEC,260000);ok,frame=cap.read();cap.release()
        if not ok:raise RuntimeError('Could not read preview frame')
        frame=cv2.resize(frame,(W,H),interpolation=cv2.INTER_AREA)
        for style in LABELS:cv2.imwrite(str(ROOT/'review'/f'style-{style}.jpg'),renderer.frame(frame,style))
        return
    cut_sources()
    paths=[]
    for cut in CUTS:
        target=ROOT/'clips'/f"{cut['name']}-{cut['style']}.mp4"
        if not target.exists():render_clip(renderer,cut,cut['style'],target)
        paths.append(target)
    concat(paths,ROOT/'ping-pong-style-reel.mp4')
    concat([ROOT/'clips'/f"{c['name']}-original.mp4" for c in CUTS],ROOT/'ping-pong-clean-highlights.mp4')
    # Same-rally variants make direct style comparison possible.
    for style in ['oil','comic']:
        target=ROOT/'clips'/f'01-long-exchange-{style}.mp4'
        if not target.exists():render_clip(renderer,CUTS[0],style,target)
    (ROOT/'edit-manifest.json').write_text(json.dumps({'source':str(SOURCE),'fps':FPS,'styled_size':[W,H],
       'split_x':SPLIT,'cuts':CUTS,'styles':LABELS,'method':'Source-driven non-photorealistic rendering; not neural style transfer or 3D reconstruction.'},indent=2)+'\n')


if __name__=='__main__':main()
