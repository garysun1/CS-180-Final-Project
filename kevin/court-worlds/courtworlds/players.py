"""Pick the home and away players from the person tracks, using where their feet are."""
import json

import numpy as np

from .geometry import side_of


def load_tracks(jd):
    raw = json.loads((jd / 'tracks.json').read_text())
    return {int(k): np.array(v, np.float64) for k, v in raw.items()}


def pick_players(tracks, p1, p2, home_sign, n_frames):
    """Return (home_label, away_label, table).

    A player is a track present in much of the clip. Its side is the side its feet (bottom centre of
    its box) are on for most frames. On each side the player is the track with the largest
    size x (0.05 + how much its feet move), so a still line judge loses to the moving player.
    """
    table = []
    for lab, rows in tracks.items():
        feet = np.stack([(rows[:, 1] + rows[:, 3]) / 2, rows[:, 4]], 1)
        s = np.sign(side_of(feet, p1, p2))
        frac_home = float(np.mean(s == home_sign))
        h = max(1.0, float(np.median(rows[:, 4] - rows[:, 2])))
        spread = float(feet.std(0).sum() / h)  # players move around; judges and ball kids stay put
        table.append({'label': lab, 'presence': len(rows) / max(1, n_frames), 'mass': float(rows[:, 5].sum()),
                      'frac_home': round(frac_home, 3), 'spread': round(spread, 3),
                      'score': float(rows[:, 5].sum()) * (0.05 + spread)})
    def best(cond):
        c = [r for r in table if r['presence'] > 0.3 and cond(r['frac_home'])]
        return max(c, key=lambda r: r['score'])['label'] if c else None
    return best(lambda f: f > 0.6), best(lambda f: f < 0.4), table


def boxes_by_frame(rows, n_frames):
    """(T, 4) array of x1, y1, x2, y2 per frame, NaN where the track is missing."""
    out = np.full((n_frames, 4), np.nan)
    for r in rows:
        out[int(r[0])] = r[1:5]
    return out
