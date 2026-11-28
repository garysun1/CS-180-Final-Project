"""Check the actual interpolation/noise arithmetic without downloading models."""
import numpy as np
import torch
from diffusers import DDIMScheduler
from sampler import shared_noise_mix,guided_prediction,spatial_weight


def test_shared_noise_preserves_noise_scale():
    scheduler=DDIMScheduler(num_train_timesteps=1000)
    gen=torch.Generator().manual_seed(180)
    a=torch.randn((1,4,8,8),generator=gen);b=torch.randn(a.shape,generator=gen);noise=torch.randn(a.shape,generator=gen)
    mixed,_,_=shared_noise_mix(a,b,noise,torch.tensor([450]),scheduler,.5)
    expected=scheduler.add_noise((a+b)/2,noise,torch.tensor([450]))
    torch.testing.assert_close(mixed,expected,atol=1e-6,rtol=1e-6)
    for weight,reference in [(0,a),(1,b)]:
        out,_,_=shared_noise_mix(a,b,noise,torch.tensor([450]),scheduler,weight)
        torch.testing.assert_close(out,scheduler.add_noise(reference,noise,torch.tensor([450])))


def test_cfg_mixes_predictions_on_one_state():
    u=torch.tensor([2.,3.]);a=torch.tensor([4.,7.]);b=torch.tensor([8.,9.])
    midpoint=guided_prediction(u,a,b,.5,6.)
    expected=(guided_prediction(u,a,a,0,6.)+guided_prediction(u,b,b,1,6.))/2
    torch.testing.assert_close(midpoint,expected)


def test_spatial_ramp_has_exact_endpoints_and_smooth_monotonic_transition():
    m=spatial_weight(768,432)
    assert np.all(m[:,:260]==0) and np.all(m[:,510:]==1)
    assert np.all(np.diff(m[0])>=0)
    assert np.array_equal(m[0],m[-1])
    assert .49<m[0,384]<.51
