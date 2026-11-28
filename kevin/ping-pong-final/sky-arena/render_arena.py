"""Render source-driven articulated block avatars inside a generated sky arena.

The avatars are projected cuboids driven by measured 2D body landmarks. Hidden
limbs and missing poses are inferred/interpolated, not reconstructed ground truth.
"""
from pathlib import Path
import argparse
import json
import subprocess
import cv2
import numpy as np
from PIL import Image,ImageDraw,ImageFont

ROOT=Path(__file__).resolve().parent
SOURCE=ROOT.parent/'clips/01-long-exchange-original.mp4'
W,H,FPS,SCALE=1280,720,30,1.5
OUTLINE=(29,23,35)
MAP_SCALE=.74
MAP_OFFSET=np.array([166,150])


def rgb(c):return tuple(int(np.clip(x,0,255)) for x in c[::-1])

def poly(im,p,color,edge=None,width=1):
    p=np.round(np.asarray(p)*SCALE).astype(np.int32)
    cv2.fillConvexPoly(im,p,rgb(color),cv2.LINE_AA)
    if edge is not None:cv2.polylines(im,[p],True,rgb(edge),max(1,round(width*SCALE)),cv2.LINE_AA)


def line(im,a,b,color,width=1):
    cv2.line(im,tuple(np.round(np.asarray(a)*SCALE).astype(int)),tuple(np.round(np.asarray(b)*SCALE).astype(int)),rgb(color),max(1,round(width*SCALE)),cv2.LINE_AA)


def rect(im,x,y,w,h,c,edge=None):poly(im,[(x,y),(x+w,y),(x+w,y+h),(x,y+h)],c,edge)


def mix(c,factor,tint=(0,0,0)):
    return tuple(np.clip(np.asarray(c)*factor+np.asarray(tint),0,255))


def prism(im,quad,color,depth=(13,-10),texture=False,seed=0):
    q=np.asarray(quad,dtype=np.float32);d=np.asarray(depth,dtype=np.float32)
    # Back faces give each limb actual block thickness in projected geometry.
    poly(im,[q[0]+d,q[1]+d,q[1],q[0]],mix(color,1.20,(5,5,12)),OUTLINE,.8)
    poly(im,[q[1]+d,q[2]+d,q[2],q[1]],mix(color,.62,(8,8,18)),OUTLINE,.8)
    poly(im,[q[2]+d,q[3]+d,q[3],q[2]],mix(color,.70,(3,8,15)),OUTLINE,.8)
    poly(im,q,color,OUTLINE,1)
    if texture:
        rng=np.random.default_rng(seed)
        rows,cols=5,3
        def point(u,v):return (1-v)*((1-u)*q[0]+u*q[1])+v*((1-u)*q[3]+u*q[2])
        for r in range(rows):
            for c in range(cols):
                f=float(rng.uniform(.91,1.10))
                p=[point(c/cols,r/rows),point((c+1)/cols,r/rows),point((c+1)/cols,(r+1)/rows),point(c/cols,(r+1)/rows)]
                poly(im,p,mix(color,f))
        cv2.polylines(im,[np.round(q*SCALE).astype(np.int32)],True,rgb(OUTLINE),max(1,round(SCALE)),cv2.LINE_AA)
    line(im,q[0]+d,q[1]+d,mix(color,1.25,(20,30,36)),1)


def bone(im,a,b,width,color,depth=(12,-9),seed=0):
    a=np.asarray(a);b=np.asarray(b);v=b-a;n=np.array([-v[1],v[0]])/max(1,np.linalg.norm(v))*width/2
    prism(im,[a-n,a+n,b+n,b-n],color,depth,True,seed)


def ellipse(im,center,axes,c,thickness=-1):
    cv2.ellipse(im,tuple(np.round(np.asarray(center)*SCALE).astype(int)),tuple(np.round(np.asarray(axes)*SCALE).astype(int)),0,0,360,rgb(c),-1 if thickness<0 else max(1,round(thickness*SCALE)),cv2.LINE_AA)


def map_points(points):
    return points[:,:2]*MAP_SCALE+MAP_OFFSET


def props(poses):
    """Detect paddles and the orange ball; leave long ball gaps unfilled."""
    cache=ROOT/'assets/prop-tracks-v3.npz'
    if cache.exists():return np.load(cache)
    cap=cv2.VideoCapture(str(SOURCE));balls=[];paddles=[];previous=None
    for i,p in enumerate(poses):
        ok,f=cap.read()
        if not ok:raise RuntimeError('Missing source frame')
        f=cv2.resize(f,(W,H));hsv=cv2.cvtColor(f,cv2.COLOR_BGR2HSV)
        diff=None if previous is None else cv2.cvtColor(cv2.absdiff(f,previous),cv2.COLOR_BGR2GRAY)
        mask=cv2.inRange(hsv,(5,185,145),(16,255,255));mask[:150]=0;mask[350:]=0
        candidates=[]
        for c in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h=cv2.boundingRect(c);area=cv2.contourArea(c)
            if not (5<=area<=850 and 3<=w<=85 and 2<=h<=20):continue
            local=mask[y:y+h,x:x+w]>0
            motion=20 if diff is None else float(diff[y:y+h,x:x+w][local].mean())
            sat=float(hsv[y:y+h,x:x+w,1][local].mean())
            hue=float(hsv[y:y+h,x:x+w,0][local].mean())
            center=np.array([x+w/2,y+h/2])
            if motion<18 or sat<197:continue
            # Reject warm face highlights, a common ball-color false positive.
            if any(np.linalg.norm(center-person[0,:2])<48 for person in p):continue
            score=area*np.clip(motion/40,.5,3)*np.exp(-((hue-10)/5)**2)
            candidates.append((score,center))
        balls.append(max(candidates,key=lambda x:x[0])[1] if candidates else [np.nan,np.nan])
        current=[]
        for side in range(2):
            blue=cv2.inRange(hsv,(90,155,135),(125,255,255))
            red=cv2.bitwise_or(cv2.inRange(hsv,(0,145,110),(4,255,255)),cv2.inRange(hsv,(170,145,110),(179,255,255)))
            mask=cv2.bitwise_or(blue,red)
            if side==0:mask[:,300:]=0
            else:mask[:,:800]=0
            mask[:80]=0;mask[480:]=0
            candidates=[]
            wrists=p[side,[15,16],:2]
            for c in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
                x,y,w,h=cv2.boundingRect(c);area=cv2.contourArea(c)
                if not (60<=area<=2100 and 7<=w<=65 and 7<=h<=65):continue
                center=np.array([x+w/2,y+h/2]);distance=np.linalg.norm(wrists-center,axis=1)
                if distance.min()>110:continue
                local=mask[y:y+h,x:x+w]>0
                if diff is not None and float(diff[y:y+h,x:x+w][local].mean())<8:continue
                if np.linalg.norm(center-p[side,0,:2])<38:continue
                candidates.append((area/(20+distance.min()),center,int(distance.argmin())))
            if candidates:
                _,center,hand=max(candidates,key=lambda x:x[0]);current.append([*center,15+hand])
            else:current.append([np.nan,np.nan,np.nan])
        paddles.append(current);previous=f
    cap.release()
    balls=np.array(balls,np.float32);paddles=np.array(paddles,np.float32)
    observed=np.isfinite(balls[:,0])
    # Bridge only one/two missing frames, never invent a long ball trajectory.
    valid=np.flatnonzero(observed)
    for a,b in zip(valid[:-1],valid[1:]):
        if 1<b-a<=3 and np.linalg.norm(balls[b]-balls[a])<200*(b-a):
            for j in range(a+1,b):balls[j]=balls[a]+(balls[b]-balls[a])*(j-a)/(b-a)
    for side in range(2):
        valid=np.flatnonzero(np.isfinite(paddles[:,side,0]))
        for dim in range(3):paddles[:,side,dim]=np.interp(np.arange(len(poses)),valid,paddles[valid,side,dim])
        paddles[:,side,2]=np.round(paddles[:,side,2])
    np.savez_compressed(cache,ball=balls,paddle=paddles,ball_observed=observed)
    print('Ball observed:',int(observed.sum()),'of',len(poses),'frames',flush=True)
    return np.load(cache)


class Arena:
    def __init__(self):
        self.background=cv2.resize(cv2.imread(str(ROOT/'assets/sky-world.png')),(round(W*SCALE),round(H*SCALE)),interpolation=cv2.INTER_AREA)
        self.poses=np.load(ROOT/'assets/motion-tracks.npz')['poses']
        self.props=props(self.poses)
        self.rng=np.random.default_rng(180)
        self.particles=self.rng.uniform(0,1,(90,5))
        fontpath='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
        im=Image.new('RGBA',(W,H));d=ImageDraw.Draw(im)
        d.text((42,31),'R I F T   R A L L Y',font=ImageFont.truetype(fontpath,31),fill=(244,241,255,255),stroke_width=1,stroke_fill=(20,20,35,100))
        d.text((44,74),'SKYBOUND ARENA  /  CAPTURED MOTION',font=ImageFont.truetype(fontpath,11),fill=(164,235,241,240))
        self.title=np.asarray(im)

    def atmosphere(self,im,t):
        glow=np.zeros_like(im)
        for x,y,v,size,phase in self.particles:
            px=x*W+8*np.sin(t*.4+phase*9)
            py=90+(y*500-t*(8+20*v))%500
            color=(80+70*v,205+45*v,240)
            r=1.2+size*1.8
            rect(im,px,py,r,r,color)
            if size>.85:ellipse(glow,(px,py),(r*3,r*3),(20,100,120))
        # Waterfall spray follows the generated environment's two large falls.
        for bank,(x0,y0,y1) in enumerate([(182,174,401),(1144,263,428)]):
            for k in range(24):
                x=x0+11*np.sin(k*12.3);y=y0+(k*17+t*(52+bank*12))%(y1-y0)
                rect(im,x,y,1.3,3.4,(92,225,236))
        im[:]=cv2.addWeighted(im,1,cv2.GaussianBlur(glow,(0,0),5*SCALE),.5,0)

    def portal(self,im,t):
        glow=np.zeros_like(im)
        for thickness,c in [(10,(40,140,170)),(3,(100,245,255)),(1,(227,250,255))]:
            ellipse(glow,(640,325),(54,140),c,thickness)
        im[:]=cv2.addWeighted(im,1,cv2.GaussianBlur(glow,(0,0),6*SCALE),.75,0)
        ellipse(im,(640,325),(54,140),(81,222,239),1.5)
        # Cubic runes orbit an energy loop behind the table.
        for k in range(12):
            angle=k*np.pi/6+t*.25
            x=640+54*np.cos(angle);y=325+140*np.sin(angle)
            quad=np.array([[-4,-4],[4,-4],[4,4],[-4,4]])
            rotation=np.array([[np.cos(angle),-np.sin(angle)],[np.sin(angle),np.cos(angle)]])
            poly(im,quad@rotation.T+[x,y],(210,145,251),(109,230,247),.5)

    def table(self,im,t):
        glow=np.zeros_like(im)
        # Ground contact shadow and four block legs.
        ellipse(im,(637,569),(382,24),(13,34,49))
        for x,y in [(280,424),(941,434),(329,393),(899,402)]:
            prism(im,[(x-10,y),(x+11,y),(x+17,558),(x-7,558)],(32,51,68),(16,-8),True,11)
            rect(im,x-13,550,38,12,(28,91,108))
            line(im,(x-6,y+15),(x-3,545),(87,240,245),2)
        q=np.array([[267,384],[1003,395],[1024,444],[244,432]],np.float32)
        prism(im,q,(30,63,85),(0,12),False)
        # Geometric inlays on the playing surface.
        for u in np.linspace(0,1,13):
            a=(1-u)*q[0]+u*q[1];b=(1-u)*q[3]+u*q[2]
            line(im,a,b,(40,85,103),.6)
        for v in [.25,.5,.75]:line(im,(1-v)*q[0]+v*q[3],(1-v)*q[1]+v*q[2],(44,91,108),.6)
        for a,b in zip(q,np.roll(q,-1,axis=0)):
            line(glow,a,b,(70,190,220),6);line(im,a,b,(130,249,255),2)
        line(im,(255,408),(1013,419),(141,215,222),1)
        # Portal energy replaces the conventional net, still centered on table.
        for u in np.linspace(0,1,9):
            line(im,(622+u*31,344+u*36),(622+u*31,390+u*47),(84,204,220),.6)
        for v in np.linspace(0,1,7):
            line(im,(622,344+v*46),(653,380+v*57),(84,204,220),.6)
        line(im,(622,344),(653,380),(218,249,255),2)
        line(im,(622,344),(622,390),(213,153,250),3)
        line(im,(653,380),(653,437),(213,153,250),3)
        im[:]=cv2.addWeighted(im,1,cv2.GaussianBlur(glow,(0,0),7*SCALE),.5,0)

    def head(self,im,points,side,shirt):
        p=map_points(points);face=p[[0,7,8],:].mean(axis=0)
        shoulder=p[[11,12]].mean(axis=0)
        # Keep a cubic head proportional to shoulder-to-hip scale.
        torso=np.linalg.norm(p[[23,24]].mean(axis=0)-shoulder)
        size=float(np.clip(torso*.46,45,60));w=size;h=size*1.05
        center=face+np.array([0,-2]);x,y=center-[w/2,h/2]
        depth=(12 if side==0 else -12,-10)
        skin=(184,132,102)
        corners=np.array([(x,y),(x+w,y),(x+w,y+h),(x,y+h)],np.float32)
        prism(im,corners,skin,depth,True,3+side)
        delta=np.array(depth)
        poly(im,[corners[0]+delta,corners[1]+delta,corners[1],corners[0]],(46,34,45),OUTLINE,.8)
        line(im,corners[0]+delta,corners[1]+delta,(98,73,98),1)
        # Thick dark block hair, stepped fringe, sideburn.
        rect(im,x,y,w,h*.24,(31,27,37))
        rect(im,x,y+h*.19,w*.19,h*.24,(31,27,37))
        rect(im,x+w*.62,y+h*.18,w*.38,h*.14,(38,29,38))
        if side==0:
            rect(im,x+w*.13,y+h*.44,w*.31,h*.20,(20,28,37))
            rect(im,x+w*.53,y+h*.44,w*.31,h*.20,(20,28,37))
            line(im,(x+w*.42,y+h*.49),(x+w*.57,y+h*.49),(24,25,32),3)
            rect(im,x+w*.22,y+h*.49,w*.10,h*.08,(156,213,224))
            rect(im,x+w*.62,y+h*.49,w*.10,h*.08,(156,213,224))
        else:
            for u in [.25,.64]:
                rect(im,x+w*u,y+h*.46,w*.16,h*.10,(232,225,210))
                rect(im,x+w*(u+.07),y+h*.46,w*.08,h*.10,(30,28,40))
        rect(im,x+w*.47,y+h*.61,w*.10,h*.12,(154,101,83))
        rect(im,x+w*.36,y+h*.81,w*.29,h*.055,(91,60,64))
        line(im,(x,y+h*.26),(x,y+h),(78,197,213),1)

    def avatar(self,im,index,side):
        raw=self.poses[index,side];p=map_points(raw)
        shirt=(30,43,62) if side==0 else (103,143,153)
        pants=(100,116,138) if side==0 else (68,74,84)
        skin=(189,135,105);depth=(11 if side==0 else -11,-8)
        prop=self.props['paddle'][index,side];joint=int(prop[2])
        paddle_center=prop[:2]*MAP_SCALE+MAP_OFFSET
        old_wrist=p[joint].copy()
        if np.linalg.norm(paddle_center-old_wrist)<135:
            direction=old_wrist-paddle_center
            if np.linalg.norm(direction)<3:direction=np.array([0.,1.])
            new_wrist=paddle_center+direction/max(1,np.linalg.norm(direction))*20
            p[joint]=new_wrist
            p[joint-2]+=(new_wrist-old_wrist)*.45
        hip=p[[23,24]].mean(axis=0);shoulder=p[[11,12]].mean(axis=0)
        # Contact shadows follow the feet, separate from the arena matte.
        for foot in [27,28]:ellipse(im,(p[foot,0]+7,p[foot,1]+10),(29,7),(15,39,53))
        far=0 if side==0 else 1;near=1-far
        for leg in [far,near]:
            a,b,c=23+leg,25+leg,27+leg
            bone(im,p[a],p[b],25,pants,depth,20+leg)
            bone(im,p[b],p[c],23,mix(pants,.88),depth,23+leg)
            x,y=p[c];prism(im,[(x-17,y-5),(x+23,y-5),(x+23,y+12),(x-17,y+12)],(25,32,46),depth,True,25)
            line(im,(x-17,y+10),(x+23,y+10),(104,200,211),1)
        # Far arm behind torso.
        def arm(which):
            a,b,c=11+which,13+which,15+which
            bone(im,p[a],p[b],23,shirt,depth,30+which)
            bone(im,p[b],p[c],21,mix(shirt,1.07),depth,34+which)
            x,y=p[c];prism(im,[(x-9,y-7),(x+10,y-7),(x+10,y+11),(x-9,y+11)],skin,depth,False)
        arm(far)
        body_width=float(np.clip(abs(p[11,0]-p[12,0])+24,57,94))
        v=hip-shoulder;n=np.array([v[1],-v[0]])/max(1,np.linalg.norm(v))*body_width/2
        q=np.array([shoulder-n,shoulder+n,hip+n,hip-n])
        prism(im,q,shirt,depth,True,40+side)
        # Hoodie collar and strings follow the torso's local coordinates.
        mid=shoulder+v*.12
        bone(im,shoulder,mid,body_width*.63,mix(shirt,.65),depth,45)
        for shift in [-8,8]:line(im,mid+[shift,0],mid+v*.20+[shift,0],mix(shirt,1.4,(12,17,19)),1)
        arm(near)
        neck=shoulder+[0,-18]
        bone(im,neck,shoulder,20,skin,depth,50)
        self.head(im,raw,side,shirt)
        # A detected paddle also chooses which anatomical wrist holds it.
        wrist=p[joint]
        center=paddle_center
        # Avoid disembodied paddles if color detection briefly follows a distractor.
        if np.linalg.norm(center-wrist)>70:
            elbow=p[joint-2];direction=wrist-elbow;center=wrist+direction/max(np.linalg.norm(direction),1)*22
        hand_to=center-wrist
        if np.linalg.norm(hand_to)>10:bone(im,wrist,center,7,(134,91,71),depth)
        x,y=center;palette=(59,169,245) if side==0 else (242,68,102)
        q=np.array([[x-11,y-19],[x+12,y-19],[x+15,y+13],[x-12,y+14]])
        prism(im,q,palette,(5,-4),True,60+side)
        line(im,q[0],q[1],(231,241,244),1)

    def ball(self,im,index):
        raw=self.props['ball'][index]
        if not np.isfinite(raw).all():return
        center=raw*MAP_SCALE+MAP_OFFSET
        glow=np.zeros_like(im)
        # Trail uses only nearby actual detections, not a fabricated arc.
        for back in range(1,5):
            if index-back<0:break
            old=self.props['ball'][index-back]
            if not np.isfinite(old).all() or np.linalg.norm(raw-old)>210:break
            pos=old*MAP_SCALE+MAP_OFFSET
            ellipse(glow,pos,(6-back,6-back),(160-20*back,60-8*back,15))
        ellipse(glow,center,(10,10),(245,103,35))
        im[:]=cv2.addWeighted(im,1,cv2.GaussianBlur(glow,(0,0),6*SCALE),1.4,0)
        x,y=center
        prism(im,[(x-4,y-4),(x+4,y-4),(x+4,y+4),(x-4,y+4)],(255,174,74),(3,-3),False)
        rect(im,x-2,y-3,3,3,(255,249,212))

    def frame(self,index,title=True):
        t=index/FPS;im=self.background.copy()
        self.atmosphere(im,t);self.portal(im,t);self.table(im,t)
        for side in range(2):self.avatar(im,index,side)
        self.ball(im,index)
        out=cv2.resize(im,(W,H),interpolation=cv2.INTER_AREA)
        if title:
            alpha=self.title[:,:,3:4].astype(np.float32)/255*.92
            color=self.title[:,:,:3][:,:,::-1].astype(np.float32)
            out=np.clip(out*(1-alpha)+color*alpha,0,255).astype(np.uint8)
        return out


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--preview',action='store_true');args=parser.parse_args()
    cv2.setNumThreads(4);arena=Arena()
    for index in [60,120,162,220]:cv2.imwrite(str(ROOT/f'preview-{index:03d}.jpg'),arena.frame(index))
    if args.preview:return
    silent=ROOT/'.sky-arena-silent.mp4'
    writer=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24',
        '-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','fast','-crf','17',
        '-pix_fmt','yuv420p','-movflags','+faststart',str(silent)],stdin=subprocess.PIPE)
    try:
        for i in range(len(arena.poses)):
            writer.stdin.write(arena.frame(i).tobytes())
            if i%60==0:print(f'Rendered {i}/312 frames',flush=True)
    finally:writer.stdin.close()
    if writer.wait():raise RuntimeError('Video encoder failed')
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(silent),'-i',str(SOURCE),
        '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',
        str(ROOT/'rift-rally-sky-arena.mp4')],check=True)
    silent.unlink()
    stats={'frames':len(arena.poses),'fps':FPS,'size':[W,H],'source_clip':str(SOURCE),
        'source_time':[254.6,265.0],'ball_observed_frames':int(arena.props['ball_observed'].sum()),
        'world_art':'Built-in image_gen; assets/world-prompt.txt',
        'animation':'MediaPipe pose tracks driving projected cuboid avatars; procedural atmosphere and table.',
        'limitations':'2.5D projected avatars, not full 3D reconstruction. Hidden limbs inferred. Missing poses interpolated. Ball detector heuristic; gaps longer than 2 frames unfilled.'}
    (ROOT/'render-manifest.json').write_text(json.dumps(stats,indent=2)+'\n')
    print('Finished sky arena.',flush=True)


if __name__=='__main__':main()
