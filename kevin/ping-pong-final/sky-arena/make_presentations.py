"""Make a synchronized comparison and an original-to-arena portal reveal."""
from pathlib import Path
import subprocess
import cv2
import numpy as np
from PIL import Image,ImageDraw,ImageFont

ROOT=Path(__file__).resolve().parent
W,H,FPS=1280,720,30
SOURCE=ROOT.parent/'clips/01-long-exchange-original.mp4'


def writer(path):
    return subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24',
        '-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','fast','-crf','18',
        '-pix_fmt','yuv420p','-movflags','+faststart',str(path)],stdin=subprocess.PIPE)


def mux(silent,target):
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(silent),'-i',str(SOURCE),
        '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',str(target)],check=True)
    silent.unlink()


def main():
    cv2.setNumThreads(4)
    original=cv2.VideoCapture(str(SOURCE));arena=cv2.VideoCapture(str(ROOT/'rift-rally-sky-arena.mp4'))
    background=cv2.resize(cv2.imread(str(ROOT/'assets/sky-world.png')),(W,H))
    background=(cv2.GaussianBlur(background,(0,0),25).astype(np.float32)*.16).astype(np.uint8)
    canvas=Image.fromarray(cv2.cvtColor(background,cv2.COLOR_BGR2RGB));draw=ImageDraw.Draw(canvas)
    font='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    draw.text((42,52),'ONE RALLY. ANOTHER UNIVERSE.',font=ImageFont.truetype(font,32),fill=(244,239,255))
    draw.text((43,132),'ORIGINAL',font=ImageFont.truetype(font,19),fill=(208,219,228))
    draw.text((681,132),'RIFT RALLY / SKYBOUND ARENA',font=ImageFont.truetype(font,19),fill=(131,235,245))
    draw.text((42,596),'Captured motion  /  Articulated block avatars  /  Original sound',font=ImageFont.truetype(font,18),fill=(204,217,226))
    draw.text((42,633),'CS180  •  World replacement study',font=ImageFont.truetype(font,14),fill=(142,159,183))
    comparison_base=cv2.cvtColor(np.asarray(canvas),cv2.COLOR_RGB2BGR)
    comp_temp=ROOT/'.comparison-silent.mp4';reveal_temp=ROOT/'.reveal-silent.mp4'
    comp_writer=writer(comp_temp);reveal_writer=writer(reveal_temp)
    yy,xx=np.mgrid[:H,:W].astype(np.float32);dist=np.sqrt((xx-W/2)**2+(yy-H/2)**2)
    frames=0
    try:
        while True:
            ok,a=original.read();ok_b,b=arena.read()
            if not ok or not ok_b:break
            a=cv2.resize(a,(W,H),interpolation=cv2.INTER_AREA)
            comp=comparison_base.copy();comp[190:550,:640]=cv2.resize(a,(640,360),interpolation=cv2.INTER_AREA)
            comp[190:550,640:]=cv2.resize(b,(640,360),interpolation=cv2.INTER_AREA)
            comp[:,638:642]=(89,72,42)
            comp_writer.stdin.write(comp.tobytes())
            t=frames/FPS
            progress=float(np.clip((t-.65)/1.3,0,1));ease=progress*progress*(3-2*progress)
            if progress<=0:reveal=a
            elif progress>=1:reveal=b
            else:
                radius=ease*780
                alpha=np.clip((radius-dist+5)/10,0,1)[...,None]
                reveal=a.astype(np.float32)*(1-alpha)+b.astype(np.float32)*alpha
                edge=np.exp(-((dist-radius)/9)**2)[...,None]
                reveal=np.clip(reveal+edge*np.array([220,175,100],np.float32)[None,None,:]*.8,0,255).astype(np.uint8)
            reveal_writer.stdin.write(reveal.tobytes())
            if frames==162:cv2.imwrite(str(ROOT/'before-after-preview.jpg'),comp)
            frames+=1
    finally:
        original.release();arena.release();comp_writer.stdin.close();reveal_writer.stdin.close()
    if comp_writer.wait() or reveal_writer.wait():raise RuntimeError('Presentation video encoding failed')
    if frames!=312:raise RuntimeError(f'Unexpected paired frame count: {frames}')
    mux(comp_temp,ROOT/'rift-rally-before-after.mp4');mux(reveal_temp,ROOT/'rift-rally-transformation.mp4')
    print(f'Finished comparison and transformation: {frames} frames each.',flush=True)


if __name__=='__main__':main()
