import numpy as np
from render_video import finish_bridge,Motion,anchors
from sampler import spatial_weight


def test_bridge_preserves_source_and_common_target():
    rng=np.random.default_rng(180)
    source=rng.integers(0,255,(48,80,3),dtype=np.uint8);ink=255-source;generated=np.full_like(source,60)
    m=spatial_weight(80,48,.35,.65)
    hybrid,baseline=finish_bridge(source,ink,generated,m)
    assert np.array_equal(hybrid[m==0],source[m==0])
    assert np.array_equal(hybrid[m==1],ink[m==1])
    assert np.array_equal(hybrid[m==1],baseline[m==1])
    assert np.any(hybrid[:,36:44]!=baseline[:,36:44])


def test_backward_warp_has_correct_direction():
    source=np.arange(48*80,dtype=np.float32).reshape(48,80)
    yy,xx=np.mgrid[:48,:80].astype(np.float32)
    warped=Motion.warp(source,(xx+3,yy,np.ones_like(xx)))
    np.testing.assert_array_equal(warped[:,:-3],source[:,3:])


def test_anchor_schedule_covers_last_frame():
    indices=anchors({'output_fps':30,'keyframe_fps':5},96)
    assert indices[0]==0 and indices[-1]==95
    assert max(np.diff(indices))<=6
