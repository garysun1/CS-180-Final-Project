"""A world for the stairwell plate: SD 1.5 + ControlNet canny + LCM-LoRA, on CPU, from the local HF cache
(the same models as the project's crossover/generate.py). python3 -I world.py plate.jpg out.jpg"""
import sys, os
os.environ['HF_HUB_OFFLINE'] = '1'
import numpy as np, cv2, torch
from PIL import Image
from diffusers import StableDiffusionControlNetPipeline, ControlNetModel, LCMScheduler
torch.set_num_threads(4)
plate = Image.open(sys.argv[1]).convert('RGB').resize((512, 912), Image.LANCZOS)
edges = cv2.Canny(np.asarray(plate), 60, 140); edges = Image.fromarray(np.stack([edges] * 3, -1))
cn = ControlNetModel.from_pretrained('lllyasviel/control_v11p_sd15_canny', torch_dtype=torch.float32, variant='fp16')
pipe = StableDiffusionControlNetPipeline.from_pretrained('stable-diffusion-v1-5/stable-diffusion-v1-5', controlnet=cn, torch_dtype=torch.float32, variant='fp16', safety_checker=None)
pipe.scheduler = LCMScheduler.from_config(pipe.scheduler.config)
pipe.load_lora_weights('latent-consistency/lcm-lora-sdv1-5', weight_name='pytorch_lora_weights.safetensors'); pipe.fuse_lora()
g = torch.Generator().manual_seed(int(sys.argv[3]) if len(sys.argv) > 3 else 7)
im = pipe('a Van Gogh painting of a stairwell, swirling thick brushstrokes, starry night blues and bright yellows, oil on canvas, masterpiece',
          negative_prompt='photo, blurry, text', image=edges, num_inference_steps=6, guidance_scale=1.5,
          controlnet_conditioning_scale=0.8, generator=g, height=912, width=512).images[0]
im.save(sys.argv[2], quality=95); print('wrote', sys.argv[2])
