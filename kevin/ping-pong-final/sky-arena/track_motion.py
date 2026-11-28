"""Extract the recorded players' pose tracks and observed orange-ball centers."""
from pathlib import Path
import json
import cv2
import numpy as np
import mediapipe as mp
from scipy.ndimage import gaussian_filter1d

ROOT=Path(__file__).resolve().parent
SOURCE=ROOT.parent/'clips/01-long-exchange-original.mp4'
W,H=1280,720


def options():
    return mp.tasks.vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(ROOT/'assets/pose_landmarker_full.task')),
        running_mode=mp.tasks.vision.RunningMode.VIDEO, num_poses=2,
        min_pose_detection_confidence=.3,min_pose_presence_confidence=.3,min_tracking_confidence=.35)


def main():
    cv2.setNumThreads(4)
    trackers=[mp.tasks.vision.PoseLandmarker.create_from_options(options()) for _ in range(2)]
    cap=cv2.VideoCapture(str(SOURCE)); all_poses=[]; all_balls=[];previous=None
    index=0
    while True:
        ok,frame=cap.read()
        if not ok:break
        frame=cv2.resize(frame,(W,H),interpolation=cv2.INTER_AREA)
        people=[]
        for side,(x0,x1,pad) in enumerate([(0,290,160),(800,1280,100)]):
            crop=cv2.copyMakeBorder(frame[:,x0:x1],0,0,pad,pad,cv2.BORDER_CONSTANT,value=(20,20,20))
            result=trackers[side].detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB,
                data=np.ascontiguousarray(cv2.cvtColor(crop,cv2.COLOR_BGR2RGB))),round(index*1000/30))
            candidates=[]
            for landmarks in result.pose_landmarks:
                p=np.array([[l.x*crop.shape[1]-pad+x0,l.y*H,l.z*crop.shape[1],l.visibility] for l in landmarks])
                hip=p[[23,24],:2].mean(axis=0); body_h=np.max(p[:,1])-np.min(p[:,1])
                torso=np.linalg.norm(p[[11,12],:2].mean(axis=0)-hip)
                feet_y=float(p[[27,28],1].mean())
                if body_h<330 or torso<110 or feet_y<430 or p[0,1]>235:continue
                if (side==0 and hip[0]>220) or (side==1 and hip[0]<940):continue
                quality=float(np.mean(p[[0,11,12,23,24,25,26,27,28],3]))
                candidates.append((body_h*quality,p))
            people.append(max(candidates,key=lambda c:c[0])[1].tolist() if candidates else None)
        hsv=cv2.cvtColor(frame,cv2.COLOR_BGR2HSV)
        orange=cv2.inRange(hsv,(3,140,135),(29,255,255));orange[:110]=0;orange[350:]=0
        diff=None if previous is None else cv2.cvtColor(cv2.absdiff(frame,previous),cv2.COLOR_BGR2GRAY)
        balls=[]
        for contour in cv2.findContours(orange,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h=cv2.boundingRect(contour);area=cv2.contourArea(contour)
            if 3<=area<=220 and 2<=w<=38 and 2<=h<=20:
                local=orange[y:y+h,x:x+w]>0
                motion=30 if diff is None else float(diff[y:y+h,x:x+w][local].mean())
                if motion>12:
                    balls.append([x+w/2,y+h/2,area,motion])
        all_poses.append(people);all_balls.append(balls)
        previous=frame;index+=1
        if index%60==0:print(f'Tracked {index}/312 frames',flush=True)
    cap.release()
    for tracker in trackers:tracker.close()
    poses=np.full((index,2,33,4),np.nan,np.float32)
    for i,people in enumerate(all_poses):
        for side,p in enumerate(people):
            if p is not None:poses[i,side]=p
    detected=np.isfinite(poses[:,:,:,0]).all(axis=-1)
    for side in range(2):
        valid=np.flatnonzero(detected[:,side])
        if len(valid)<10:raise RuntimeError(f'Insufficient poses on side {side}: {len(valid)}')
        for joint in range(33):
            for dim in range(3):
                poses[:,side,joint,dim]=gaussian_filter1d(np.interp(np.arange(index),valid,poses[valid,side,joint,dim]),1.1)
    np.savez_compressed(ROOT/'assets/motion-tracks.npz',poses=poses,detected=detected)
    (ROOT/'assets/ball-candidates.json').write_text(json.dumps(all_balls))
    stats={'frames':index,'detected_frames_per_player':detected.sum(axis=0).tolist(),
        'ball_candidate_frames':sum(bool(b) for b in all_balls),'pose_model':'MediaPipe Pose Landmarker full',
        'gap_handling':'Interpolate missing poses; Gaussian smoothing sigma=1.1 frames. Out-of-frame limbs are inferred by pose model.'}
    (ROOT/'assets/tracking-summary.json').write_text(json.dumps(stats,indent=2)+'\n')
    print(stats,flush=True)


if __name__=='__main__':main()
