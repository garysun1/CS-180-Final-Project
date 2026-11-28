"""Warp illustrated costume keyframes into the rally player's current pose."""
from pathlib import Path
import cv2
import numpy as np

ROOT=Path(__file__).parent
CW,CH=256,512


def actor_box(mask):
    binary=(mask>.5).astype(np.uint8)
    binary[:,:800]=0
    count,labels,stats,centers=cv2.connectedComponentsWithStats(binary,8)
    candidates=[i for i in range(1,count) if stats[i,cv2.CC_STAT_AREA]>3000
                and stats[i,cv2.CC_STAT_HEIGHT]>250 and centers[i,0]>950]
    if not candidates:
        return None
    chosen=max(candidates,key=lambda i:stats[i,cv2.CC_STAT_AREA])
    x,y,w,h=stats[chosen,:4]
    pad=8
    return max(0,x-pad),max(0,y-pad),min(mask.shape[1],x+w+pad),min(mask.shape[0],y+h+pad)


class CharacterPainter:
    def __init__(self):
        self.net=cv2.dnn.readNet(str(ROOT/'person-segmentation.onnx'))
        self.flow=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        self.flow.setUseSpatialPropagation(True)
        self.grid_x,self.grid_y=np.meshgrid(np.arange(CW,dtype=np.float32),np.arange(CH,dtype=np.float32))
        self.references=[]
        sources=['character-source-exact.png','character-source-exact.png','character-source-cosmic-exact.png']
        for name,source in zip(['cyber','woodblock','cosmic'],sources):
            original=cv2.imread(str(ROOT/source))
            # Segment the same foreground player in each reference.
            crop=original[:,540:]
            blob=cv2.cvtColor(cv2.resize(crop,(192,192)),cv2.COLOR_BGR2RGB).astype(np.float32)/127.5-1
            self.net.setInput(cv2.dnn.blobFromImage(blob))
            mask=np.zeros(original.shape[:2],np.float32)
            mask[:,540:]=cv2.resize(self.net.forward()[0,1],(original.shape[1]-540,original.shape[0]))
            mask=(mask>.12).astype(np.float32)
            mask=cv2.dilate(mask,np.ones((5,5),np.uint8))
            mask=cv2.GaussianBlur(mask,(5,5),.8)
            box=actor_box(mask)
            if box is None:
                raise ValueError('No reference actor')
            x0,y0,x1,y1=box
            photo=cv2.resize(original[y0:y1,x0:x1],(CW,CH))
            reference_mask=cv2.resize((mask[y0:y1,x0:x1]>.12).astype(np.float32),(CW,CH))
            gray=cv2.cvtColor(photo,cv2.COLOR_BGR2GRAY)
            gray=(gray*reference_mask).astype(np.uint8)
            art=cv2.imread(str(ROOT/f'character-{name}.png'),cv2.IMREAD_UNCHANGED)
            if art.shape[2]!=4:
                raise ValueError('Character needs alpha')
            alpha=art[:,:,3]
            ys,xs=np.where(alpha>100)
            art=art[max(0,ys.min()-4):ys.max()+5,max(0,xs.min()-4):xs.max()+5]
            art=cv2.resize(art,(CW,CH),interpolation=cv2.INTER_AREA)
            self.references.append((gray,art))

    def paint(self,frame,person,styled,stage):
        box=actor_box(person)
        if box is None:
            return np.zeros_like(frame),np.zeros(frame.shape[:2],np.float32),np.zeros(frame.shape[:2],np.float32)
        x0,y0,x1,y1=box
        patch=frame[y0:y1,x0:x1]
        normalized=cv2.resize(patch,(CW,CH))
        pm=cv2.resize(person[y0:y1,x0:x1],(CW,CH))
        gray=(cv2.cvtColor(normalized,cv2.COLOR_BGR2GRAY)*pm).astype(np.uint8)
        reference,art=self.references[stage]
        flow=self.flow.calc(gray,reference,None)
        flow=cv2.GaussianBlur(flow,(0,0),1)
        # Restrained flow prevents individual texture pixels from folding over.
        flow=np.clip(flow,-60,60)*.45
        warped=cv2.remap(art,self.grid_x+flow[:,:,0],self.grid_y+flow[:,:,1],
                         cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
        color=cv2.resize(warped[:,:,:3],(x1-x0,y1-y0))
        alpha=cv2.resize(warped[:,:,3].astype(np.float32)/255,(x1-x0,y1-y0))
        alpha=cv2.GaussianBlur(alpha,(3,3),.6)
        result=np.zeros_like(frame)
        result[y0:y1,x0:x1]=color
        coverage=np.zeros(frame.shape[:2],np.float32)
        coverage[y0:y1,x0:x1]=alpha
        removed=np.zeros_like(coverage)
        removed[y0:y1,x0:x1]=cv2.dilate(person[y0:y1,x0:x1],np.ones((9,9),np.uint8))
        return result,coverage,removed
