import numpy as np

from crossover.objects import clean_name, tidy


def test_tidy_drops_islands_fills_gaps_and_keeps_kinds():
    cls = np.zeros((60, 80), np.int32)
    cls[:30] = 1                       # sky
    cls[30:] = 2                       # road
    cls[40:42, 10:12] = 1              # a speck of "sky" on the road
    cls[5:7, 70:72] = 0                # unlabelled pixels in the sky
    out = tidy(cls, min_area=0.002, radius=2)
    assert set(np.unique(out)) == {1, 2}
    assert (out[40:42, 10:12] == 2).all() and (out[5:7, 70:72] == 1).all()
    assert (out[:28] == 1).all() and (out[32:] == 2).all()


def test_clean_name():
    assert clean_name("sky-other-merged") == "sky"
    assert clean_name("windowpane, window") == "window"
    assert clean_name("trade name") == "shop sign"
