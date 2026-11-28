from pathlib import Path
import cv2
import numpy as np
root=Path(__file__).parent
net=cv2.dnn.readNet(str(root/'person-segmentation.onnx'))
frame=cv2.imread(str(root/'test-frame.png'))
x=frame[:,540:]
a=cv2.cvtColor(cv2.resize(x,(192,192)),cv2.COLOR_BGR2RGB).astype(np.float32)/127.5-1
net.setInput(cv2.dnn.blobFromImage(a))
out=net.forward()
print(out.shape,out.min(),out.max())
mask=cv2.resize(out[0,1],(x.shape[1],x.shape[0]))
cv2.imwrite(str(root/'person-mask.png'),(mask*255).astype(np.uint8))
