"""Download required inference weights, preferring fp16 where published."""
import json
from pathlib import Path
from huggingface_hub import snapshot_download,HfApi
ROOT=Path(__file__).resolve().parent
MODELS={
 'base':'stable-diffusion-v1-5/stable-diffusion-v1-5',
 'control':'lllyasviel/control_v11p_sd15_canny',
 'tile':'lllyasviel/control_v11f1e_sd15_tile',
}
recorded=json.loads((ROOT/'models.json').read_text()) if (ROOT/'models.json').exists() else {}
manifest=dict(recorded)
for name,repo in MODELS.items():
 revision=recorded.get(name,{}).get('revision') or HfApi(token=False).model_info(repo).sha
 if name=='base':
  patterns=['model_index.json','scheduler/*','tokenizer/*','feature_extractor/*',
   'text_encoder/config.json','text_encoder/model.fp16.safetensors',
   'unet/config.json','unet/diffusion_pytorch_model.fp16.safetensors',
   'vae/config.json','vae/diffusion_pytorch_model.fp16.safetensors']
 elif name=='control':patterns=['config.json','diffusion_pytorch_model.fp16.safetensors']
 else:patterns=['config.json','diffusion_pytorch_model.bin']
 print(f'Downloading {repo} at {revision}',flush=True)
 path=snapshot_download(repo,revision=revision,allow_patterns=patterns,max_workers=3,token=False)
 manifest[name]={'repo':repo,'revision':revision,'path':path}
 (ROOT/'models.json').write_text(json.dumps(manifest,indent=2)+'\n')
 print(f'Ready: {name}',flush=True)
