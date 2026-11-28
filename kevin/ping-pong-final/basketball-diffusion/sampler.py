"""Shared-noise latent interpolation and shared-state prediction mixing.

This is an experimental sampler, not a claim of perceptually exact style ratios.
ControlNet geometry residuals use one common content condition, shared across
style branches to keep the content-control input identical in the ablation.
"""
from pathlib import Path
import json,time
import numpy as np
import torch
import cv2
from PIL import Image

ROOT=Path(__file__).resolve().parent


def shared_noise_mix(a,b,noise,timestep,scheduler,weight):
    """Mix two states at the same timestep with exactly the same noise sample."""
    noisy_a=scheduler.add_noise(a,noise,timestep)
    noisy_b=scheduler.add_noise(b,noise,timestep)
    mixed=(1-weight)*noisy_a+weight*noisy_b
    return mixed,noisy_a,noisy_b


def guided_prediction(uncond,real,ink,weight,guidance):
    return uncond+guidance*((1-weight)*(real-uncond)+weight*(ink-uncond))


def spatial_weight(width,height,start=.35,end=.65):
    x=np.linspace(0,1,width,dtype=np.float32)
    p=np.clip((x-start)/(end-start),0,1);p=p*p*(3-2*p)
    return np.broadcast_to(p[None,:],(height,width)).copy()


class StyleSampler:
    def __init__(self,config=None):
        from diffusers import ControlNetModel,StableDiffusionControlNetPipeline,DDIMScheduler
        self.config=config or json.loads((ROOT/'config.json').read_text())
        self.device='mps' if torch.backends.mps.is_available() else 'cpu'
        self.dtype=torch.float16 if self.device=='mps' else torch.float32
        models=json.loads((ROOT/'models.json').read_text())
        control=ControlNetModel.from_pretrained(models['control']['path'],variant='fp16',
            torch_dtype=self.dtype,use_safetensors=True,local_files_only=True)
        controls=control
        if self.config.get('tile_control_scale',0)>0:
            tile=ControlNetModel.from_pretrained(models['tile']['path'],torch_dtype=self.dtype,
                use_safetensors=False,local_files_only=True)
            controls=[control,tile]
        self.pipe=StableDiffusionControlNetPipeline.from_pretrained(models['base']['path'],
            controlnet=controls,variant='fp16',torch_dtype=self.dtype,use_safetensors=True,
            safety_checker=None,requires_safety_checker=False,local_files_only=True)
        self.pipe.scheduler=DDIMScheduler.from_config(self.pipe.scheduler.config)
        self.pipe.to(self.device)
        self.pipe.enable_attention_slicing('auto')
        # Float32 VAE avoids half-precision encode/decode overflow on Apple GPU.
        self.pipe.vae.to(dtype=torch.float32)
        self.pipe.set_progress_bar_config(disable=True)
        self.embeddings={}
        prompts={'negative':self.config['negative_prompt'],'content':self.config['content_prompt'],
            'real':self.config['content_prompt']+', '+self.config['real_prompt'],
            'ink':self.config['content_prompt']+', '+self.config['ink_prompt']}
        with torch.inference_mode():
            for name,prompt in prompts.items():
                embedding,_=self.pipe.encode_prompt(prompt,device=self.device,num_images_per_prompt=1,
                    do_classifier_free_guidance=False)
                self.embeddings[name]=embedding.to(dtype=self.dtype)
        self.timings=[]

    def sync(self):
        if self.device=='mps':torch.mps.synchronize()

    def image_tensor(self,image):
        array=np.asarray(image.convert('RGB').resize((self.config['width'],self.config['height'])),np.float32)
        return torch.from_numpy(array/127.5-1).permute(2,0,1)[None].to(self.device)

    @torch.inference_mode()
    def encode(self,image):
        latent=self.pipe.vae.encode(self.image_tensor(image)).latent_dist.mode()
        return (latent*self.pipe.vae.config.scaling_factor).to(dtype=self.dtype)

    @torch.inference_mode()
    def decode(self,latent):
        value=self.pipe.vae.decode(latent.to(torch.float32)/self.pipe.vae.config.scaling_factor,return_dict=False)[0]
        array=(value/2+.5).clamp(0,1)[0].permute(1,2,0).float().cpu().numpy()
        return Image.fromarray(np.round(array*255).astype(np.uint8))

    def edges(self,image):
        array=np.asarray(image.convert('RGB').resize((self.config['width'],self.config['height'])))
        gray=cv2.cvtColor(array,cv2.COLOR_RGB2GRAY);gray=cv2.GaussianBlur(gray,(3,3),.6)
        edge=cv2.Canny(gray,100,190)
        cutoff=int(self.config.get('background_control_cutoff',0)*edge.shape[0])
        if cutoff:
            # Release the distant background while retaining the actual hoop.
            original=edge.copy();edge[:cutoff]=0
            x0=int(edge.shape[1]*.68);x1=int(edge.shape[1]*.96)
            edge[:cutoff,x0:x1]=original[:cutoff,x0:x1]
        return torch.from_numpy(np.repeat(edge[:,:,None],3,axis=2).astype(np.float32)/255).permute(2,0,1)[None].to(self.device,dtype=self.dtype)

    @torch.inference_mode()
    def sample(self,source,target=None,weight=.5,strength=None,seed=None,anchor_real=False,anchor_target=False,audit_path=None,label='sample'):
        started=time.perf_counter();cfg=self.config
        self.pipe.scheduler.set_timesteps(cfg['steps'],device=self.device)
        strength=cfg['middle_strength'] if strength is None else strength
        start_step=cfg['steps']-min(int(cfg['steps']*strength),cfg['steps'])
        times=self.pipe.scheduler.timesteps[start_step:]
        if not len(times):raise ValueError('Strength results in zero denoising steps')
        a=self.encode(source);b=a if target is None else self.encode(target)
        if np.isscalar(weight):
            w=float(weight)
        else:
            array=cv2.resize(np.asarray(weight,dtype=np.float32),(a.shape[-1],a.shape[-2]),interpolation=cv2.INTER_AREA)
            w=torch.from_numpy(array)[None,None].to(self.device,dtype=self.dtype)
        generator=torch.Generator(device='cpu').manual_seed(cfg['seed'] if seed is None else seed)
        noise=torch.randn(a.shape,generator=generator,dtype=torch.float32).to(self.device,dtype=self.dtype)
        state,noisy_a,noisy_b=shared_noise_mix(a,b,noise,times[0].reshape(1),self.pipe.scheduler,w)
        if audit_path:
            audit_path=Path(audit_path);audit_path.parent.mkdir(parents=True,exist_ok=True)
            torch.save({'a':a.cpu(),'b':b.cpu(),'shared_noise':noise.cpu(),'noisy_a':noisy_a.cpu(),
                'noisy_b':noisy_b.cpu(),'initial_mixed_state':state.cpu(),'weight':w.cpu() if torch.is_tensor(w) else w,
                'timestep':times[0].cpu(),'scheduler_config':dict(self.pipe.scheduler.config)},audit_path)
        control=self.edges(source)
        control_scale=cfg['control_scale']
        if cfg.get('tile_control_scale',0)>0:
            tile_array=np.asarray(source.convert('RGB').resize((cfg['width'],cfg['height'])))
            tile_array=cv2.GaussianBlur(tile_array,(5,5),1.1)
            tile_tensor=torch.from_numpy(tile_array.astype(np.float32)/255).permute(2,0,1)[None].to(self.device,dtype=self.dtype)
            control=[control,tile_tensor]
            control_scale=[cfg['control_scale'],cfg['tile_control_scale']]
        for index,t in enumerate(times):
            model_input=self.pipe.scheduler.scale_model_input(state,t)
            down,mid=self.pipe.controlnet(model_input,t,encoder_hidden_states=self.embeddings['content'],
                controlnet_cond=control,conditioning_scale=control_scale,return_dict=False)
            def predict(name):
                return self.pipe.unet(model_input,t,encoder_hidden_states=self.embeddings[name],
                    down_block_additional_residuals=down,mid_block_additional_residual=mid,return_dict=False)[0]
            uncond=predict('negative')
            if np.isscalar(weight) and float(weight)==1:
                ink=predict('ink');real=ink
            elif np.isscalar(weight) and float(weight)==0:
                real=predict('real');ink=real
            else:real=predict('real');ink=predict('ink')
            prediction=guided_prediction(uncond,real,ink,w,cfg['guidance'])
            state=self.pipe.scheduler.step(prediction,t,state,eta=0,return_dict=False)[0]
            if torch.is_tensor(w):
                next_t=None if index+1==len(times) else times[index+1].reshape(1)
                if anchor_real:
                    anchor=(w==0).to(dtype=self.dtype)
                    real_state=a if next_t is None else self.pipe.scheduler.add_noise(a,noise,next_t)
                    state=state*(1-anchor)+real_state*anchor
                if anchor_target:
                    anchor=(w==1).to(dtype=self.dtype)
                    target_state=b if next_t is None else self.pipe.scheduler.add_noise(b,noise,next_t)
                    state=state*(1-anchor)+target_state*anchor
            if not torch.isfinite(state).all():raise RuntimeError(f'Nonfinite sampler state at step {index}')
            if index%4==0:
                self.sync();elapsed=time.perf_counter()-started
                print(f'{label}: denoise {index+1}/{len(times)}, {elapsed:.1f}s',flush=True)
        result=self.decode(state)
        self.sync();elapsed=time.perf_counter()-started
        timing={'label':label,'seconds':elapsed,'denoise_steps':len(times),'resolution':[cfg['width'],cfg['height']],
            'strength':strength,'weight':'spatial' if torch.is_tensor(w) else w,'device':self.device}
        self.timings.append(timing)
        print(f'{label}: finished in {elapsed:.1f}s',flush=True)
        if self.device=='mps':torch.mps.empty_cache()
        return result
