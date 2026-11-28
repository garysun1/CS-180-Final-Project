"""Composite an unchanged rally into three illustrated worlds on one side of the net."""
from pathlib import Path
import argparse
import json
import subprocess
from collections import deque

import cv2
import numpy as np
from character_painter import CharacterPainter

ROOT = Path(__file__).parent
WIDTH, HEIGHT, SPLIT = 1280, 720, 580
START = 540
FPS = 30
COLORS = [(255, 220, 40), (170, 75, 28), (80, 225, 255)]  # BGR


def table_mask(frame):
    mask = np.zeros((HEIGHT, WIDTH), np.uint8)
    cv2.fillConvexPoly(mask, np.array([[75, 341], [600, 343], [1068, 363], [1068, 385], [75, 364]]), 255)
    for a, b, thickness in [((958, 382), (975, 612), 16), ((872, 379), (886, 544), 10),
                             ((631, 539), (962, 448), 8), ((640, 541), (876, 436), 6),
                             ((752, 380), (686, 549), 9), ((624, 380), (651, 517), 7),
                             ((709, 406), (885, 418), 5)]:
        cv2.line(mask, a, b, 255, thickness, cv2.LINE_AA)
    # Preserve the equipment below the net using its dark silhouette.
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    zone = np.zeros_like(mask)
    cv2.fillPoly(zone, [np.array([[565, 350], [655, 351], [715, 468], [716, 625],
                                [646, 625], [635, 568], [572, 572]])], 255)
    dark = ((gray < 90) & (zone > 0)).astype(np.uint8) * 255
    mask = cv2.max(mask, cv2.morphologyEx(dark, cv2.MORPH_CLOSE, np.ones((5,5),np.uint8)))
    return mask


def make_lut(colors):
    anchors = np.linspace(0, 255, len(colors))
    return np.stack([np.interp(np.arange(256), anchors, [c[i] for c in colors])
                     for i in range(3)], axis=-1).astype(np.uint8)

LUTS = [
    make_lut([(24, 8, 24), (81, 32, 60), (143, 79, 112), (196, 168, 215), (255, 236, 236)]),
    make_lut([(52, 32, 21), (103, 64, 33), (160, 143, 104), (190, 205, 226), (213, 230, 244)]),
    make_lut([(39, 9, 25), (100, 40, 65), (170, 89, 111), (205, 182, 179), (238, 239, 242)]),
]


def artistic(frame, style):
    smooth = cv2.bilateralFilter(frame, 5, 28, 28)
    quantized = ((smooth.astype(np.uint16) // 32) * 32 + 16).clip(0,255).astype(np.uint8)
    gray = cv2.cvtColor(quantized, cv2.COLOR_BGR2GRAY)
    mapped = LUTS[style][gray]
    if style == 1:
        output = cv2.addWeighted(quantized, .25, mapped, .75, 0)
    else:
        output = cv2.addWeighted(quantized, .42, mapped, .58, 0)
    edge = cv2.Canny(cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY), 65, 135)
    output[edge > 0] = (32, 19, 18) if style == 1 else (49, 25, 33)
    return output


def ball_candidates(frame, previous):
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    orange = cv2.inRange(hsv, (3, 105, 115), (29, 255, 255))
    orange[:110] = 0
    orange[353:] = 0
    orange[:, :110] = 0
    orange[:, 1190:] = 0
    motion = None if previous is None else cv2.cvtColor(cv2.absdiff(frame, previous), cv2.COLOR_BGR2GRAY)
    candidates = []
    for contour in cv2.findContours(orange, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h = cv2.boundingRect(contour)
        area = cv2.contourArea(contour)
        if 5 <= area <= 240 and 2 <= w <= 36 and 2 <= h <= 21 and max(w,h)/min(w,h) < 10:
            local=orange[y:y+h,x:x+w]>0
            saturation=float(hsv[y:y+h,x:x+w,1][local].mean())
            moving=motion is None or float(motion[y:y+h,x:x+w][local].mean()) > 15
            if moving and saturation>145:
                candidates.append((area, x+w/2, y+h/2, max(3,min(7,(w+h)/4))))
    return candidates


def render(preview=False):
    cv2.setNumThreads(4)
    painter=CharacterPainter()
    net = cv2.dnn.readNet(str(ROOT / 'person-segmentation.onnx'))
    cap = cv2.VideoCapture(str(ROOT / 'test-source.mp4'))
    frames = []
    for index in range(0,600,15):
        cap.set(cv2.CAP_PROP_POS_FRAMES,index)
        ok,frame=cap.read()
        if ok: frames.append(frame)
    background = np.median(np.stack(frames),axis=0).astype(np.uint8)
    cap.set(cv2.CAP_PROP_POS_FRAMES,0)
    sheet = cv2.imread(str(ROOT/'world-plates.png'))
    plate_width = sheet.shape[1]//3
    plates=[cv2.resize(sheet[:,i*plate_width:(i+1)*plate_width],(WIDTH-SPLIT,HEIGHT)) for i in range(3)]
    # A soft spatial wipe makes the same physical ball change appearance at the net.
    xx=np.arange(WIDTH)[None,:]
    world_mix=np.clip((xx-SPLIT+7)/14,0,1).astype(np.float32)[...,None]
    world_mix=np.broadcast_to(world_mix,(HEIGHT,WIDTH,1))
    previous=None
    previous_person=None
    trail=deque(maxlen=5)
    tracked=[]
    writer=None
    if not preview:
        writer=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo',
            '-pix_fmt','bgr24','-s',f'{WIDTH}x{HEIGHT}','-r',str(FPS),'-i','-',
            '-an','-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p',
            '-movflags','+faststart',str(ROOT/'worlds-characters-silent.mp4')],stdin=subprocess.PIPE)
    sample_indices={30,260,470}
    for index in range(600):
        ok,frame=cap.read()
        if not ok: break
        if preview and index not in sample_indices:
            previous=frame
            continue
        t=index/FPS
        stage=min(2,int(t/6.67))
        phase=t-stage*6.67
        if stage>0 and phase<.65:
            blend=phase/.65
            blend=blend*blend*(3-2*blend)
            scene=cv2.addWeighted(plates[stage-1],1-blend,plates[stage],blend,0)
        else:
            blend=1.0
            scene=plates[stage]
        crop=frame[:,START:]
        inp=cv2.cvtColor(cv2.resize(crop,(192,192)),cv2.COLOR_BGR2RGB).astype(np.float32)/127.5-1
        net.setInput(cv2.dnn.blobFromImage(inp))
        probability=cv2.resize(net.forward()[0,1],(WIDTH-START,HEIGHT))
        mask=(probability > .12).astype(np.float32)
        mask=cv2.dilate(mask,np.ones((5,5),np.uint8))
        # Give the smaller spectators their own close crop for a complete silhouette.
        spectator=frame[180:490,590:1020]
        sp=cv2.cvtColor(cv2.resize(spectator,(192,192)),cv2.COLOR_BGR2RGB).astype(np.float32)/127.5-1
        net.setInput(cv2.dnn.blobFromImage(sp))
        sp_prob=cv2.resize(net.forward()[0,1],(430,310))
        mask[180:490,50:480]=np.maximum(mask[180:490,50:480],(sp_prob>.20).astype(np.float32))
        mask=cv2.GaussianBlur(mask,(5,5),.8)
        keep=table_mask(frame).astype(np.float32)/255
        person=np.zeros((HEIGHT,WIDTH),np.float32)
        person[:,START:]=mask
        keep=np.maximum(keep,person)
        # Preserve moving ball-sized objects against the room background.
        candidates=ball_candidates(frame,previous)
        selected=None
        if candidates:
            if trail:
                last=trail[-1]
                nearby=[c for c in candidates if np.hypot(c[1]-last[0],c[2]-last[1])<170]
                selected=max(nearby or candidates,key=lambda c:c[0])
            else:
                selected=max(candidates,key=lambda c:c[0])
            _,bx,by,br=selected
            cv2.circle(keep,(round(bx),round(by)),int(br+7),1,-1,cv2.LINE_AA)
            trail.append((bx,by))
            tracked.append([index,round(bx,1),round(by,1)])
        else:
            trail.clear()
        styled=artistic(frame,stage)
        character,character_alpha,removed=painter.paint(frame,person,styled,stage)
        if stage>0 and phase<.65:
            older,older_alpha,older_removed=painter.paint(frame,person,styled,stage-1)
            character=cv2.addWeighted(older,1-blend,character,blend,0)
            character_alpha=(1-blend)*older_alpha+blend*character_alpha
            removed=np.maximum(removed,older_removed)
            styled=cv2.addWeighted(artistic(frame,stage-1),1-blend,styled,blend,0)
        keep=keep*(1-removed)
        layer=styled.astype(np.float32)
        back=np.zeros_like(layer)
        back[:,SPLIT:]=scene
        # Extend a few pixels across the net for the soft edge.
        back[:,:SPLIT]=back[:,SPLIT:SPLIT+1]
        alpha=keep[...,None]
        world=layer*alpha+back*(1-alpha)
        char_alpha=character_alpha[...,None]
        world=world*(1-char_alpha)+character.astype(np.float32)*char_alpha
        # Preserve the real paddle's motion in front of the new character.
        hsv=cv2.cvtColor(frame,cv2.COLOR_BGR2HSV)
        paddle=(((hsv[:,:,0]<3)|(hsv[:,:,0]>173))&(hsv[:,:,1]>150)&(hsv[:,:,2]>110)&(removed>.3)).astype(np.float32)
        world=world*(1-paddle[...,None])+styled.astype(np.float32)*paddle[...,None]
        # The rally itself provides the ball position. No synthetic trajectory.
        glow=np.zeros_like(frame)
        if selected is not None:
            _,bx,by,br=selected
            strength=float(np.clip((bx-SPLIT+7)/14,0,1))
            color=COLORS[stage]
            for n,(ax,ay) in enumerate(trail):
                if ax>SPLIT:
                    cv2.circle(glow,(round(ax),round(ay)),int(br+2),(int(color[0]*(n+1)/5),int(color[1]*(n+1)/5),int(color[2]*(n+1)/5)),-1,cv2.LINE_AA)
            world+=cv2.GaussianBlur(glow,(0,0),8).astype(np.float32)*1.8
            if strength>0:
                orb=np.zeros_like(frame)
                cv2.circle(orb,(round(bx),round(by)),int(br+1),color,-1,cv2.LINE_AA)
                cv2.circle(orb,(round(bx),round(by)),max(1,int(br/2)),(245,250,255),-1,cv2.LINE_AA)
                om=(cv2.cvtColor(orb,cv2.COLOR_BGR2GRAY)>0)[...,None].astype(np.float32)*strength
                world=world*(1-om)+orb*om
        composite=frame.astype(np.float32)*(1-world_mix)+world*world_mix
        # Narrow portal seam, anchored at the net instead of following the ball.
        pulse=.65+.15*np.sin(t*3)
        seam=np.exp(-((np.arange(WIDTH)-SPLIT)/2.0)**2)[None,:,None]
        composite+=seam*np.array(COLORS[stage],np.float32)[None,None,:]*pulse
        output=np.clip(composite,0,255).astype(np.uint8)
        if index in sample_indices:
            cv2.imwrite(str(ROOT/f'preview-character-world-{stage+1}.jpg'),output)
        if writer:
            writer.stdin.write(output.tobytes())
        previous=frame
        if not preview and index%100==0:
            print(f'Rendered {index}/600 frames',flush=True)
    cap.release()
    if writer:
        writer.stdin.close()
        if writer.wait()!=0: raise RuntimeError('Video encoder failed')
    (ROOT/'ball-tracking.json').write_text(json.dumps(tracked))
    print(f'Tracked ball on {len(tracked)} frames',flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--preview',action='store_true')
    render(parser.parse_args().preview)
