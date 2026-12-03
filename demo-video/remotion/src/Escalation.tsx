import React from 'react';
import { AbsoluteFill, Sequence, Freeze, staticFile, useCurrentFrame, interpolate, Easing, registerRoot, Composition, Img } from 'remotion';
import { Video, Audio } from '@remotion/media';
import { C, fontFamily } from './theme';
import planA from './escalation_a.json';
import planC from './escalation_c.json';

// One take, escalating. Every "version" is the same 32 s take exported from the editor with a different
// mask and world setup, so switching between versions never changes the footage, only the worlds.
// A plan (src/escalation_*.json) holds versions, segments (which version shows when, and how it enters),
// the fast section, the mosaic, the editor section and the end card.
//   Cut A: the take plays untouched, then the editor rebuilds it live.
//   Cut C: before each change the take freezes and steps out to the editor to show the tool that makes it.

const ease = Easing.bezier(0.33, 0, 0.15, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

type Enter = { type: 'cut' } | { type: 'wipe'; from: 'left' | 'right'; to?: number; frames: number; line?: boolean; linear?: boolean }
  | { type: 'iris'; x: number; y: number; frames: number } | { type: 'fade'; frames: number };
type Seg = { at: number; version: string; enter?: Enter };          // at: seconds into the take
type Strip = { x0: number; x1: number; version: string };           // 0..1 of frame width
type Rect = { x: number; y: number; w: number; h: number };         // the editor's canvas, 0..1 of the recording
type Click = { t: number; x: number; y: number };                   // t: seconds into the recording; x, y: 0..1 of it
type UiClip = { src: string; from?: number; to: number; speed?: number; clicks?: Click[] };
type Cutaway = { at: number; rect: Rect; ui: UiClip; label?: string };
type Plan = {
  fps: number; take: number;                                         // take length in seconds
  standin?: boolean; source: string;
  versions: Record<string, { src?: string; filter?: string }>;
  segments: Seg[];
  flicker?: { from: number; to: number; versions: string[]; every: number; everyEnd?: number };
  mosaic?: { at: number; strips: Strip[]; stagger: number };
  snap: number;                                                      // seconds: back to plain
  push: { from: number; to: number };
  reveal?: { rect: Rect; seconds: number; shot?: string; clips?: UiClip[] };
  cutaways?: Cutaway[];
  end: { seconds: number; title: string; url: string; team: string };
  music?: { src: string; at: number; from?: number; volume?: number };
  ambience?: { src: string; volume?: number };
  sfx?: { src: string; at: number; volume?: number }[];
};
let P = planA as unknown as Plan;
const F = (s: number) => Math.round(s * P.fps);

function Take({ version, from }: { version: string; from: number }) {
  const v = P.versions[version] ?? {};
  const src = P.standin || !v.src ? P.source : v.src;
  return (
    <AbsoluteFill style={{ filter: P.standin ? v.filter : undefined }}>
      <Video src={staticFile(src)} trimBefore={from} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    </AbsoluteFill>
  );
}

function Entering({ enter, children }: { enter?: Enter; children: React.ReactNode }) {
  const f = useCurrentFrame();
  if (!enter || enter.type === 'cut') return <AbsoluteFill>{children}</AbsoluteFill>;
  if (enter.type === 'fade') return <AbsoluteFill style={{ opacity: interpolate(f, [0, enter.frames], [0, 1], clamp) }}>{children}</AbsoluteFill>;
  if (enter.type === 'iris') {
    const r = interpolate(f, [0, enter.frames], [0, 130], { ...clamp, easing: ease });
    return <AbsoluteFill style={{ clipPath: `circle(${r}% at ${enter.x * 100}% ${enter.y * 100}%)` }}>{children}</AbsoluteFill>;
  }
  // wipe: a hairline travels from one edge to `to` (default: the far edge), revealing the new version behind it
  const end = (enter.to ?? (enter.from === 'right' ? 0 : 1)) * 100;
  const start = enter.from === 'right' ? 100 : 0;
  const x = interpolate(f, [0, enter.frames], [start, end], enter.linear ? clamp : { ...clamp, easing: ease });
  // once the hairline arrives the whole version shows: an export already holds the untouched side of its own line
  const clip = f >= enter.frames ? undefined : enter.from === 'right' ? `inset(0 0 0 ${x}%)` : `inset(0 ${100 - x}% 0 0)`;
  const glow = interpolate(f, [0, enter.frames, enter.frames + 8], [1, 1, 0], clamp);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ clipPath: clip }}>{children}</AbsoluteFill>
      {enter.line !== false && glow > 0 && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${x}%`, width: 2, marginLeft: -1,
        background: C.line, opacity: glow, boxShadow: '0 0 16px 1px rgba(255,255,255,.8)' }} />}
    </AbsoluteFill>
  );
}

// The fast section: full-frame versions switching on a shrinking interval.
function flickerCuts() {
  const fl = P.flicker; if (!fl) return [] as { at: number; version: string }[];
  const out: { at: number; version: string }[] = []; let t = fl.from, i = 0;
  while (t < fl.to - 1e-6) {
    out.push({ at: t, version: fl.versions[i % fl.versions.length] });
    const k = (t - fl.from) / (fl.to - fl.from);
    t += fl.every + ((fl.everyEnd ?? fl.every) - fl.every) * k; i++;
  }
  return out;
}

function Mosaic() {
  const f = useCurrentFrame();
  const m = P.mosaic!;
  return (
    <AbsoluteFill>
      {m.strips.map((s, i) => {
        const o = interpolate(f, [i * m.stagger, i * m.stagger + 1], [0, 1], clamp);
        return (
          <AbsoluteFill key={i} style={{ clipPath: `inset(0 ${(1 - s.x1) * 100}% 0 ${s.x0 * 100}%)`, opacity: o }}>
            <Take version={s.version} from={F(m.at)} />
          </AbsoluteFill>
        );
      })}
      {m.strips.slice(1).map((s, i) => (
        <div key={`l${i}`} style={{ position: 'absolute', top: 0, bottom: 0, left: `${s.x0 * 100}%`, width: 1, background: 'rgba(255,255,255,.85)',
          opacity: interpolate(f, [(i + 1) * m.stagger, (i + 1) * m.stagger + 1], [0, 1], clamp) }} />
      ))}
    </AbsoluteFill>
  );
}

// Everything that happens inside the take. Frame 0 here is the take's frame 0.
function TakeLayers() {
  const f = useCurrentFrame();
  const takeF = F(P.take);
  const cuts = [...P.segments.map((s) => ({ ...s })), ...flickerCuts().map((c) => ({ ...c, enter: { type: 'cut' } as Enter }))]
    .sort((a, b) => a.at - b.at);
  const snapF = F(P.snap);
  const scale = interpolate(f, [0, snapF - 1, snapF], [P.push.from, P.push.to, 1], clamp);
  return (
    <AbsoluteFill style={{ transform: `scale(${scale})`, transformOrigin: '50% 46%' }}>
      {cuts.map((c, i) => {
        const a = F(c.at);
        const next = cuts[i + 1];
        const nextEnter = next?.enter && next.enter.type !== 'cut' ? (next.enter as any).frames + 10 : 0;
        const b = Math.min(snapF, (next ? F(next.at) : snapF) + nextEnter);
        if (b <= a) return null;
        return (
          <Sequence key={i} from={a} durationInFrames={b - a}>
            <Entering enter={c.enter}><Take version={c.version} from={a} /></Entering>
          </Sequence>
        );
      })}
      {P.mosaic && <Sequence from={F(P.mosaic.at)} durationInFrames={snapF - F(P.mosaic.at)}><Mosaic /></Sequence>}
      <Sequence from={snapF} durationInFrames={takeF - snapF}><Take version="plain" from={snapF} /></Sequence>
    </AbsoluteFill>
  );
}

// One look over the whole take: a soft vignette and fine grain. The grade itself stays light so the
// plain opening still reads as ordinary footage.
function Finish() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,.38) 100%)' }} />
      <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, opacity: 0.07, mixBlendMode: 'overlay' }}>
        <filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={f % 97} /><feColorMatrix type="saturate" values="0" /></filter>
        <rect width="100%" height="100%" filter="url(#g)" />
      </svg>
    </AbsoluteFill>
  );
}

// A synthetic cursor following the recording's click log (the recordings hide the real one).
function Cursor({ clicks, at }: { clicks: Click[]; at: number }) {
  if (!clicks.length) return null;
  const ts = clicks.map((c) => c.t);
  const pick = (k: 'x' | 'y') => clicks.length === 1 ? clicks[0][k]
    : interpolate(at, ts, clicks.map((c) => c[k]), { ...clamp, easing: ease });
  const near = ts.map((t) => at - t).filter((d) => d >= 0 && d < 0.35)[0];
  const ring = near == null ? 0 : 1 - near / 0.35;
  return (
    <div style={{ position: 'absolute', left: `${pick('x') * 100}%`, top: `${pick('y') * 100}%`, pointerEvents: 'none' }}>
      {ring > 0 && <div style={{ position: 'absolute', left: -24, top: -24, width: 48, height: 48, borderRadius: 24,
        border: `2px solid rgba(255,255,255,${0.75 * ring})`, transform: `scale(${1.5 - 0.5 * ring})` }} />}
      <svg width="30" height="30" viewBox="0 0 24 24" style={{ position: 'absolute', left: -3, top: -2, filter: 'drop-shadow(0 2px 5px rgba(0,0,0,.55))' }}>
        <path d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.3 20.3 L11.3 13.8 L17.5 13.8 Z" fill="#fff" stroke="#111" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function EditorStandin({ rect }: { rect: Rect }) {
  return (
    <AbsoluteFill style={{ background: C.app, fontFamily }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 56, background: C.panel, borderBottom: '1px solid #222' }} />
      <div style={{ position: 'absolute', right: 0, top: 56, bottom: 0, width: 300, background: C.panel, borderLeft: '1px solid #222' }} />
      <div style={{ position: 'absolute', left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%`, background: '#111' }} />
      <div style={{ position: 'absolute', left: 24, top: 16, color: C.dim, fontSize: 20 }}>Editor recording goes here</div>
    </AbsoluteFill>
  );
}

const clipFrames = (c: UiClip) => Math.max(1, Math.round(((c.to - (c.from ?? 0)) / (c.speed ?? 1)) * P.fps));

// One editor recording, sped up, with its cursor. `hold` shows only its first frame.
function Ui({ clip, hold }: { clip: UiClip; hold?: boolean }) {
  const f = useCurrentFrame();
  const speed = clip.speed ?? 1;
  const at = (clip.from ?? 0) + (hold ? 0 : (f / P.fps) * speed);
  const video = <Video src={staticFile(clip.src)} trimBefore={Math.round((clip.from ?? 0) * P.fps)} playbackRate={speed} muted
    style={{ width: '100%', height: '100%', objectFit: 'cover' }} />;
  return (
    <AbsoluteFill style={{ background: C.app }}>
      {P.standin ? <EditorStandin rect={P.reveal?.rect ?? P.cutaways?.[0]?.rect ?? { x: 0.06, y: 0.11, w: 0.72, h: 0.72 }} />
        : hold ? <Freeze frame={0}>{video}</Freeze> : video}
      {clip.clicks && <Cursor clicks={clip.clicks} at={at} />}
    </AbsoluteFill>
  );
}

// Cut A, after the snap back: the plain frame shrinks into the editor's canvas, and the editor rebuilds the film.
const REVEAL_IN = 30, REVEAL_OUT = 14;
const revealFrames = () => !P.reveal ? 0
  : P.reveal.clips?.length ? REVEAL_IN + P.reveal.clips.reduce((a, c) => a + clipFrames(c), 0) + REVEAL_OUT : F(P.reveal.seconds);
function Reveal() {
  const f = useCurrentFrame();
  const r = P.reveal!;
  const n = revealFrames();
  const k = interpolate(f, [4, REVEAL_IN], [0, 1], { ...clamp, easing: ease });
  const x = r.rect.x * k, y = r.rect.y * k, w = 1 + (r.rect.w - 1) * k, h = 1 + (r.rect.h - 1) * k;
  const ui = interpolate(f, [4, 22], [0, 1], clamp);
  const hand = interpolate(f, [REVEAL_IN - 2, REVEAL_IN + 6], [1, 0], clamp);
  const out = interpolate(f, [n - REVEAL_OUT, n], [1, 0], clamp);
  const clips = r.clips ?? [];
  let t = REVEAL_IN;
  return (
    <AbsoluteFill style={{ background: C.app, opacity: out }}>
      <AbsoluteFill style={{ opacity: ui }}>
        {r.shot && !P.standin ? <Img src={staticFile(r.shot)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <EditorStandin rect={r.rect} />}
        {clips.map((c, i) => {
          const from = t; t += clipFrames(c);
          return <Sequence key={i} from={from} durationInFrames={clipFrames(c) + (i === clips.length - 1 ? REVEAL_OUT : 0)}><Ui clip={c} /></Sequence>;
        })}
      </AbsoluteFill>
      {hand > 0 && <div style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, opacity: hand, overflow: 'hidden' }}>
        <Freeze frame={0}><Take version="plain" from={F(P.take) - 1} /></Freeze>
      </div>}
    </AbsoluteFill>
  );
}

// Cut C: the take freezes, pulls back into the editor to show the tool that makes the next change,
// then pushes into the canvas again and the take resumes with the change applied.
const IN = 16, OUT = 14;
const cutFrames = (c: Cutaway) => IN + clipFrames(c.ui) + OUT;
function CutawayView({ c }: { c: Cutaway }) {
  const f = useCurrentFrame();
  const n = cutFrames(c), mid = clipFrames(c.ui);
  const r = c.rect;
  // pull back: the frozen frame shrinks into the canvas rectangle while the editor fades up around it
  const k = interpolate(f, [0, IN], [0, 1], { ...clamp, easing: ease });
  const x = r.x * k, y = r.y * k, w = 1 + (r.w - 1) * k, h = 1 + (r.h - 1) * k;
  const hand = interpolate(f, [IN - 2, IN + 5], [1, 0], clamp);
  // push in: the whole editor scales about a point chosen so that its canvas ends up filling the frame
  const z = interpolate(f, [IN + mid, n], [0, 1], { ...clamp, easing: ease });
  const s = 1 + (1 / r.w - 1) * z;
  const ox = r.w < 1 ? (r.x / (1 - r.w)) * 100 : 50, oy = r.h < 1 ? (r.y / (1 - r.h)) * 100 : 50;
  const lab = interpolate(f, [IN, IN + 8, IN + mid - 6, IN + mid], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: C.app }}>
      <AbsoluteFill style={{ transform: `scale(${s})`, transformOrigin: `${ox}% ${oy}%`, opacity: interpolate(f, [0, IN - 4], [0, 1], clamp) }}>
        {f < IN ? <Ui clip={c.ui} hold /> : <Sequence from={IN} layout="none"><Ui clip={c.ui} /></Sequence>}
      </AbsoluteFill>
      {hand > 0 && <div style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, opacity: hand, overflow: 'hidden' }}>
        <Freeze frame={Math.max(0, F(c.at) - 1)}><TakeLayers /><Finish /></Freeze>
      </div>}
      {c.label && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 64, textAlign: 'center', fontFamily, fontWeight: 500, fontSize: 34,
        letterSpacing: 0.3, color: C.text, opacity: lab * (1 - z), textShadow: '0 2px 16px rgba(0,0,0,.7)' }}>{c.label}</div>}
    </AbsoluteFill>
  );
}

function End() {
  const f = useCurrentFrame();
  const n = F(P.end.seconds);
  const line = interpolate(f, [4, 30], [0, 100], { ...clamp, easing: ease });
  const o = interpolate(f, [22, 40], [0, 1], clamp);
  const out = interpolate(f, [n - 14, n], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: '#000', alignItems: 'center', justifyContent: 'center', fontFamily, opacity: out }}>
      <div style={{ position: 'absolute', left: '50%', top: 0, width: 2, marginLeft: -1, height: `${line}%`, background: C.line, opacity: 0.9 }} />
      <div style={{ opacity: o, textAlign: 'center' }}>
        <div style={{ fontWeight: 600, fontSize: 108, letterSpacing: -2, color: C.text, background: '#000', padding: '4px 40px' }}>{P.end.title}</div>
        <div style={{ fontWeight: 500, fontSize: 32, color: C.text, background: '#000', padding: '10px 24px', display: 'inline-block', marginTop: 8 }}>{P.end.url}</div>
        <div />
        <div style={{ fontWeight: 300, fontSize: 24, letterSpacing: 1, color: C.ink, background: '#000', padding: '8px 24px', display: 'inline-block', marginTop: 18 }}>{P.end.team}</div>
      </div>
    </AbsoluteFill>
  );
}

// The film's timeline: the take in pieces, with cut C's cutaways between them.
type Part = { kind: 'take'; film: number; from: number; len: number } | { kind: 'cut'; film: number; len: number; c: Cutaway };
function timeline() {
  const takeF = F(P.take);
  const cuts = [...(P.cutaways ?? [])].sort((a, b) => a.at - b.at);
  const parts: Part[] = [];
  let film = 0, t = 0;
  for (const c of cuts) {
    const a = F(c.at);
    if (a > t) { parts.push({ kind: 'take', film, from: t, len: a - t }); film += a - t; t = a; }
    parts.push({ kind: 'cut', film, len: cutFrames(c), c }); film += cutFrames(c);
  }
  parts.push({ kind: 'take', film, from: t, len: takeF - t }); film += takeF - t;
  return { parts, takeEnd: film };
}
const totalFor = (plan: Plan) => { P = plan; return timeline().takeEnd + revealFrames() + F(P.end.seconds); };
// seconds into the take -> frame in the film (audio cues are written in take time)
function filmAt(sec: number) {
  const f = F(sec); let out = f;
  for (const p of timeline().parts) if (p.kind === 'take' && f >= p.from && f <= p.from + p.len) out = p.film + (f - p.from);
  return out;
}

const Escalation: React.FC<{ plan: Plan }> = ({ plan }) => {
  P = plan;
  const { parts, takeEnd } = timeline();
  const revealF = revealFrames(), endF = F(P.end.seconds);
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      {parts.map((p, i) => p.kind === 'take'
        ? <Sequence key={i} from={p.film} durationInFrames={p.len}><Sequence from={-p.from}><TakeLayers /><Finish /></Sequence></Sequence>
        : <Sequence key={i} from={p.film} durationInFrames={p.len}><CutawayView c={p.c} /></Sequence>)}
      {P.reveal && <Sequence from={takeEnd} durationInFrames={revealF}><Reveal /></Sequence>}
      <Sequence from={takeEnd + revealF} durationInFrames={endF}><End /></Sequence>
      {P.ambience && <Sequence durationInFrames={takeEnd}><Audio src={staticFile(P.ambience.src)} volume={P.ambience.volume ?? 0.5} /></Sequence>}
      {P.music && <Sequence from={filmAt(P.music.at)}><Audio src={staticFile(P.music.src)} trimBefore={F(P.music.from ?? 0)} volume={P.music.volume ?? 0.9} /></Sequence>}
      {(P.sfx ?? []).map((s, i) => <Sequence key={i} from={filmAt(s.at)}><Audio src={staticFile(s.src)} volume={s.volume ?? 0.6} /></Sequence>)}
    </AbsoluteFill>
  );
};

const A = planA as unknown as Plan, Cc = planC as unknown as Plan;
registerRoot(() => (
  <>
    <Composition id="CutA" component={Escalation as any} width={1920} height={1080} fps={A.fps} durationInFrames={totalFor(A)} defaultProps={{ plan: A }} />
    <Composition id="CutC" component={Escalation as any} width={1920} height={1080} fps={Cc.fps} durationInFrames={totalFor(Cc)} defaultProps={{ plan: Cc }} />
  </>
));
