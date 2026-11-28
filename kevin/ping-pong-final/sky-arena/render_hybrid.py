"""Half real, half fantasy, joined by a synthesized faceted material bridge.

The bridge changes color statistics, surface tessellation, and lighting before
resolving into the fantasy world. It is a procedural approximation of an
intermediate style, not interpolation in a learned neural style latent space.
"""
from pathlib import Path
import argparse,json,subprocess
import cv2,numpy as np
from PIL import Image,ImageDraw,ImageFont
import render_arena as ra

ROOT=Path(__file__).resolve().parent
W,H=1280,720


def smooth(x):
    x=np.clip(x,0,1);return x*x*(3-2*x)


class AlignedArena(ra.Arena):
    def table(self,im,t):
        # These anchors match the recorded table, keeping equipment connected.
        for a,b,w in [((958,382),(975,612),16),((872,379),(886,544),10),
                      ((631,539),(962,448),8),((640,541),(876,436),6),
                      ((752,380),(686,549),9),((624,380),(651,517),7)]:
            ra.bone(im,a,b,w,(35,57,80),(7,-5),12)
            ra.line(im,a,b,(74,199,219),1)
        q=np.array([[75,341],[1068,363],[1068,385],[75,364]],np.float32)
        ra.prism(im,q,(29,62,84),(0,7),False)
        ra.line(im,q[0],q[1],(130,248,255),2)
        ra.line(im,q[2],q[3],(89,205,228),1.5)
        # Physical source net is retained on the real side of the material seam.
        for k in range(6):ra.line(im,(601+k*3,319+k*4),(601+k*3,349+k*4),(133,218,237),.7)

    def frame(self,index,title=False):return super().frame(index,title)


class Hybrid:
    def __init__(self):
        ra.MAP_SCALE=1.;ra.MAP_OFFSET=np.array([0.,0.])
        self.arena=AlignedArena()
        self.xx,self.yy=np.meshgrid(np.arange(W,dtype=np.float32),np.arange(H,dtype=np.float32))
        cap=cv2.VideoCapture(str(ra.SOURCE));cap.set(cv2.CAP_PROP_POS_FRAMES,162);ok,f=cap.read();cap.release()
        if not ok:raise RuntimeError('Cannot read reference')
        source=cv2.resize(f,(W,H));target=cv2.resize(self.arena.background,(W,H))
        src=cv2.cvtColor(source,cv2.COLOR_BGR2LAB).astype(np.float32)
        dst=cv2.cvtColor(target,cv2.COLOR_BGR2LAB).astype(np.float32)
        # Interpolate low-order texture/color statistics in the bridge, rather
        # than relying only on transparency between unrelated images.
        self.src_mean=src[:,480:800].mean(axis=(0,1));self.src_std=src[:,480:800].std(axis=(0,1))+1
        self.dst_mean=dst[:,480:800].mean(axis=(0,1));self.dst_std=dst[:,480:800].std(axis=(0,1))+1
        rng=np.random.default_rng(180);step=25
        points=[]
        for y in range(-step,H+step*2,step):
            for x in range(450,826,step):points.append([x+rng.uniform(-8,8),y+rng.uniform(-8,8)])
        from scipy.spatial import Delaunay
        points=np.asarray(points,np.float32);mesh=Delaunay(points)
        self.faces=[]
        for ids in mesh.simplices:
            q=points[ids];c=q.mean(axis=0)
            if 0<=c[1]<H:
                shade=rng.uniform(.87,1.13)
                self.faces.append((q,np.clip(c,[0,0],[W-1,H-1]).astype(int),shade))
        overlay=Image.new('RGBA',(W,H));d=ImageDraw.Draw(overlay)
        font='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
        d.rounded_rectangle((25,24,214,65),radius=6,fill=(12,18,26,185))
        d.text((40,35),'REAL WORLD',font=ImageFont.truetype(font,17),fill=(243,244,248))
        d.rounded_rectangle((883,24,1255,65),radius=6,fill=(12,18,26,195))
        d.text((900,35),'RIFT RALLY / IMAGINARY WORLD',font=ImageFont.truetype(font,17),fill=(151,240,250))
        self.label=np.asarray(overlay)

    def frame(self,source,index):
        t=index/30;world=self.arena.frame(index)
        # Stable spatial texture with slow motion, not independent frame noise.
        boundary=630+14*np.sin(self.yy*.017+t*.55)+8*np.sin(self.yy*.043-t*.27)
        phase=smooth((self.xx-boundary+125)/250)
        strength=np.sin(np.pi*phase)**2
        lab=cv2.cvtColor(source,cv2.COLOR_BGR2LAB).astype(np.float32)
        matched=(lab-self.src_mean)/self.src_std*self.dst_std+self.dst_mean
        styled_lab=lab*(1-phase[...,None]*.85)+matched*phase[...,None]*.85
        colored=cv2.cvtColor(np.clip(styled_lab,0,255).astype(np.uint8),cv2.COLOR_LAB2BGR)
        # Every triangular surface samples the live frame and imaginary material.
        # Triangles have their own pigment and directional-light variation.
        facets=colored.copy()
        for q,center,shade in self.faces:
            x,y=center;p=float(phase[y,x]);material=float(smooth((p-.32)/.55))
            real_color=colored[y,x].astype(np.float32)
            fantasy_color=world[y,x].astype(np.float32)
            color=(real_color*(1-material)+fantasy_color*material)*shade
            poly=np.round(q).astype(np.int32)
            cv2.fillConvexPoly(facets,poly,tuple(np.clip(color,0,255).astype(float)),cv2.LINE_AA)
            if .15<p<.85:
                edge=tuple(np.clip(color*.63+np.array([52,35,37]),0,255).astype(float))
                cv2.polylines(facets,[poly],True,edge,1,cv2.LINE_AA)
        facet_weight=strength[...,None]*.84
        middle=colored.astype(np.float32)*(1-facet_weight)+facets.astype(np.float32)*facet_weight
        # Three distinct stages: live photograph -> hybrid facets -> voxel scene.
        left_weight=smooth(phase/.27)[...,None]
        right_weight=smooth((phase-.60)/.40)[...,None]
        intermediate=source.astype(np.float32)*(1-left_weight)+middle*left_weight
        out=intermediate*(1-right_weight)+world.astype(np.float32)*right_weight
        # Facet seams catch emissive light; omit hard full-height portal divider.
        seam=np.zeros((H,W,3),np.float32)
        for q,center,shade in self.faces:
            x,y=center;p=float(phase[y,x]);power=(np.sin(np.pi*p)**6)*.30
            if power>.05:
                cv2.polylines(seam,[np.round(q).astype(np.int32)],True,(155*power,110*power,75*power),1,cv2.LINE_AA)
        out+=cv2.GaussianBlur(seam,(0,0),2)*1.7
        # A traveling ball becomes a faceted shard in the intermediate band.
        raw=self.arena.props['ball'][index]
        if np.isfinite(raw).all():
            x,y=raw;xi=int(np.clip(x,0,W-1));yi=int(np.clip(y,0,H-1));p=float(phase[yi,xi])
            if .05<p<.95:
                radius=4+2*np.sin(np.pi*p);angle=t*3
                shape=np.array([[0,-radius],[radius,0],[0,radius],[-radius,0]])
                rotation=np.array([[np.cos(angle),-np.sin(angle)],[np.sin(angle),np.cos(angle)]])
                cv2.fillConvexPoly(out,np.round(shape@rotation.T+[x,y]).astype(np.int32),(130,235,255),cv2.LINE_AA)
        # Keep the guaranteed real region pixel-identical before H.264 encoding.
        out=np.clip(out,0,255).astype(np.uint8)
        out[:,:480]=source[:,:480]
        return out

    def labeled(self,frame):
        color=self.label[:,:,:3][:,:,::-1].astype(np.float32);alpha=self.label[:,:,3:4].astype(np.float32)/255
        return np.clip(frame*(1-alpha)+color*alpha,0,255).astype(np.uint8)


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--preview',action='store_true');args=parser.parse_args()
    cv2.setNumThreads(4);hybrid=Hybrid();cap=cv2.VideoCapture(str(ra.SOURCE))
    if args.preview:
        for i in [30,120,162,220]:
            cap.set(cv2.CAP_PROP_POS_FRAMES,i);ok,f=cap.read();f=cv2.resize(f,(W,H))
            out=hybrid.frame(f,i)
            assert np.array_equal(out[:,:480],f[:,:480])
            cv2.imwrite(str(ROOT/f'hybrid-preview-{i:03d}.jpg'),out)
        cap.release();return
    silent=ROOT/'.hybrid-silent.mp4'
    writer=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s',f'{W}x{H}',
        '-r','30','-i','-','-an','-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',str(silent)],stdin=subprocess.PIPE)
    index=0
    try:
        while True:
            ok,f=cap.read()
            if not ok:break
            f=cv2.resize(f,(W,H));out=hybrid.frame(f,index)
            if not np.array_equal(out[:,:480],f[:,:480]):raise RuntimeError('Real-region preservation failed')
            writer.stdin.write(out.tobytes());index+=1
            if index%60==0:print(f'Hybrid: {index}/312 frames',flush=True)
    finally:cap.release();writer.stdin.close()
    if writer.wait():raise RuntimeError('Hybrid encoding failed')
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(silent),'-i',str(ra.SOURCE),'-map','0:v:0','-map','1:a:0',
        '-c:v','copy','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',str(ROOT/'rift-rally-half-real-hybrid.mp4')],check=True)
    silent.unlink()
    (ROOT/'hybrid-manifest.json').write_text(json.dumps({'frames':index,'fps':30,'size':[W,H],'real_region':[0,480],
        'transition_band':'Approx. x=505–755 with slowly varying boundary','imaginary_region':'Right of transition band',
        'intermediate_method':'Live source structure, interpolated Lab color statistics, stable triangular facets, voxel-material samples and emissive edges.',
        'style_model':'Procedural material synthesis; not interpolation in a neural style latent.',
        'real_region_check':'Pixel-identical to resized original before video encoding for all frames.',
        'limitations':'2.5D avatar; inferred/cropped limbs; heuristic ball tracking. Transition geometry is a screen-space approximation.'},indent=2)+'\n')
    print('Finished half-real hybrid.',flush=True)


if __name__=='__main__':main()
