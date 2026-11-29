"""Run a stage of the deployed Court Worlds app over the sample clips (deploy app.py first).

    python batch.py <stage> [job,job,...]

Stages: analyze, redetect, split, worlds, charref, prep, gen, render, ai_render,
        rprep, rkeys, rprop, styled_render (keyframe restyle), styled (all four),
        designs, tkeys (turn the away player into a new character; then rprop, styled_render).
Per-clip settings (prompt, style image, home side, chosen world, render mode) are in samples/worlds.json.
"""
import json
import sys
from pathlib import Path

import modal

APP = 'court-worlds'
cfg = json.loads((Path(__file__).parent / 'samples' / 'worlds.json').read_text())


def fn(name):
    return modal.Function.from_name(APP, name)


def main():
    stage = sys.argv[1]
    jobs = sys.argv[2].split(',') if len(sys.argv) > 2 else list(cfg)
    calls = []
    for j in jobs:
        c = cfg.get(j, {})
        if stage == 'analyze':
            calls.append(fn('analyze').spawn(j))
        elif stage == 'redetect':
            calls.append(fn('redetect').spawn(j))
        elif stage == 'split':
            calls.append(fn('set_split').spawn(j, c.get('p1'), c.get('p2'), c.get('home_point')))
        elif stage == 'worlds':
            painter = modal.Cls.from_name(APP, 'Painter')()
            calls.append(painter.worlds.spawn(j, c['prompt'], c.get('ref', ''), c.get('n', 3)))
        elif stage == 'charref':
            painter = modal.Cls.from_name(APP, 'Painter')()
            calls.append(painter.character_ref.spawn(j, c.get('char_prompt', c['prompt']), c.get('ref', ''),
                                                     strength=c.get('char_strength', 0.88)))
        elif stage == 'prep':
            calls.append(fn('animate_prep').spawn(j, c['pick']))
        elif stage == 'gen':
            calls.append(fn('animate_gen').spawn(j, relight=c.get('relight', False)))
        elif stage == 'render':
            calls.append(fn('render_job').spawn(j, c['pick'], c.get('mode', 'tint')))
        elif stage == 'rprep':
            calls.append(fn('restyle_prep').spawn(j, c['pick'], chibi=c.get('chibi', False), pixel=c.get('pixel', 0)))
        elif stage == 'rkeys':
            painter = modal.Cls.from_name(APP, 'Painter')()
            calls.append(painter.restyle_keys.spawn(j, c.get('char_prompt', c['prompt']), c.get('ref', ''),
                                                    strength=c.get('restyle_strength', 0.65)))
        elif stage == 'designs':
            painter = modal.Cls.from_name(APP, 'Painter')()
            calls.append(painter.character_designs.spawn(j, c['transform_prompt'], c.get('n_designs', 4),
                                                         item=c.get('item', 'a sports racket')))
        elif stage == 'tkeys':
            painter = modal.Cls.from_name(APP, 'Painter')()
            calls.append(painter.restyle_keys.spawn(j, c['transform_prompt'], strength=c.get('transform_strength', 0.92),
                                                    scales=(0.3, 0.9), design=c['design'],
                                                    item=c.get('item', 'a sports racket')))
        elif stage == 'rprop':
            calls.append(fn('restyle_propagate').spawn(j))
        elif stage == 'styled_render':
            calls.append(fn('render_job').spawn(j, c['pick'], 'styled'))
        elif stage == 'styled':
            calls.append(fn('restyle_pipeline').spawn(j, c['pick'], c.get('char_prompt', '')))
        elif stage == 'ai_render':
            calls.append(fn('render_job').spawn(j, c['pick'], 'ai'))
        else:
            raise SystemExit(f'unknown stage {stage}')
    for j, call in zip(jobs, calls):
        try:
            print(j, json.dumps(call.get(), default=str)[:600], flush=True)
        except Exception as e:
            print(j, 'FAILED', repr(e)[:600], flush=True)


if __name__ == '__main__':
    main()
