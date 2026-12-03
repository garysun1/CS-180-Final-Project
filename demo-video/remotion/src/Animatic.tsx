import React from 'react';
import { AbsoluteFill, Sequence, Img, staticFile, useCurrentFrame, interpolate, Easing, registerRoot, Composition } from 'remotion';
import { C, fontFamily } from './theme';

// A still-based animatic of the launch film's opening and transitions. Worlds are CSS stand-ins:
// the real film uses the app's generated worlds on Veo footage.
const ease = Easing.bezier(0.33, 0, 0.15, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const S = 30; // fps
const SHOT = 105; // 3.5 s per shot
const T = 18; // transition overlap

const WORLD: Record<string, string> = {
  Winter: 'saturate(0.2) brightness(1.9) contrast(0.8)',
  Ink: 'grayscale(1) contrast(2.2) brightness(1.15)',
  Blueprint: 'grayscale(1) invert(1) sepia(1) hue-rotate(170deg) saturate(3) brightness(0.8)',
  Moss: 'sepia(0.6) hue-rotate(55deg) saturate(2.2) brightness(0.95)',
  Night: 'brightness(0.42) saturate(1.3) contrast(1.15)',
  Paper: 'sepia(0.8) saturate(0.5) brightness(1.2) contrast(0.85)',
  Thermal: 'grayscale(1) contrast(1.6) sepia(1) hue-rotate(-50deg) saturate(6)',
};

// clip: the world region, as a CSS polygon over the frame, revealed by a line sweep
type Shot = { img: string; name: string; world: string; split: 'v' | 'h' | 'd' | 'depth' | 'sky' | 'lens' };
const SHOTS: Shot[] = [
  { img: 'k0', name: 'First Light', world: 'Winter', split: 'v' },
  { img: 'k1', name: 'Birch Boardwalk', world: 'Ink', split: 'depth' },
  { img: 'k2', name: 'Colonnade Plaza', world: 'Blueprint', split: 'd' },
  { img: 'k3', name: 'Courtyard Pool', world: 'Moss', split: 'd' },
  { img: 'k4', name: 'Long Wall', world: 'Night', split: 'sky' },
  { img: 'k5', name: 'Viaduct', world: 'Paper', split: 'v' },
  { img: 'k6', name: 'Lit Window', world: 'Thermal', split: 'lens' },
];

const src = (k: string) => staticFile(`keyframes/${k}.png`);

function Still({ k, push = 0.04, from = 1, origin = '50% 50%' }: { k: string; push?: number; from?: number; origin?: string }) {
  const f = useCurrentFrame();
  const s = from + push * (f / SHOT);
  return <Img src={src(k)} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${s})`, transformOrigin: origin }} />;
}

// One shot: the still, then its world revealed on one side of the shot's line.
function ShotView({ s, i }: { s: Shot; i: number }) {
  const f = useCurrentFrame();
  const p = interpolate(f, [24, 54], [0, 1], { ...clamp, easing: ease });
  let clip = '', line: React.CSSProperties | null = null, diag: number | null = null, mask = '';
  if (s.split === 'v') { // world on the right of a vertical line at centre, revealed from the right edge
    const x = 100 - 50 * p; clip = `inset(0 0 0 ${x}%)`;
    line = { left: `${x}%`, top: 0, bottom: 0, width: 2 };
  } else if (s.split === 'd') { // diagonal: world below a line from upper left to lower right, ending through the centre
    const c = 100 - 100 * p; clip = `polygon(0% ${c}%, 100% ${c + 100}%, 100% 300%, 0% 300%)`;
    diag = c;
  } else if (s.split === 'h') {
    const y = 100 - 60 * p; clip = `inset(${y}% 0 0 0)`; line = { top: `${y}%`, left: 0, right: 0, height: 2 };
  } else if (s.split === 'sky') { // the sky above the wall's top edge; the line descends to it
    const y = 50 * p; clip = `inset(0 0 ${100 - y}% 0)`; line = { top: `${y}%`, left: 0, right: 0, height: 2 };
  } else if (s.split === 'lens') { // a lens on the shop window, opening from its centre
    const w = 9 * p, h = 28 * p; clip = `inset(${48 - h}% ${50 - w}% ${52 - h}% ${50 - w}%)`;
  } else { // depth: the far zone, feathered
    mask = `radial-gradient(ellipse ${60 * p}% ${44 * p}% at 50% 42%, #000 55%, transparent 100%)`;
  }
  const lab = interpolate(f, [30, 44, SHOT - 10, SHOT], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: '#000' }}>
      <Still k={s.img} />
      <AbsoluteFill style={clip ? { clipPath: clip } : { WebkitMaskImage: mask, maskImage: mask }}><AbsoluteFill style={{ filter: WORLD[s.world] }}><Still k={s.img} /></AbsoluteFill></AbsoluteFill>
      {line && p > 0 && p < 1.01 && <div style={{ position: 'absolute', background: C.line, boxShadow: '0 0 16px rgba(255,255,255,.8)', ...line }} />}
      {diag != null && p > 0 && p < 1 && <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0 }}>
        <line x1={0} y1={diag} x2={100} y2={diag + 100} stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" /></svg>}
      <div style={{ position: 'absolute', left: 64, bottom: 56, fontFamily, color: C.text, opacity: lab, textShadow: '0 1px 10px rgba(0,0,0,.6)' }}>
        <div style={{ fontSize: 22, fontWeight: 300, color: C.ink }}>{`${i + 1}  ${s.name}`}</div>
        <div style={{ fontSize: 30, fontWeight: 500 }}>{s.world}</div>
      </div>
    </AbsoluteFill>
  );
}

// Transitions, each spanning the T-frame overlap at the start of the incoming shot.
// Line hold: a centre line stays put while the frame dissolves around it.
function LineHold({ children }: { children: React.ReactNode }) {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, T], [0, 1], { ...clamp, easing: ease });
  const g = interpolate(f, [0, 6, T, T + 10], [0, 1, 1, 0], clamp);
  return <AbsoluteFill><AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>
    <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 3, marginLeft: -1, background: C.line, opacity: g, boxShadow: '0 0 24px 4px rgba(255,255,255,.9)' }} /></AbsoluteFill>;
}
// Push-through: the incoming shot starts enlarged and settles, after the outgoing one has zoomed in.
function PushIn({ children }: { children: React.ReactNode }) {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, T], [0, 1], clamp);
  const s = interpolate(f, [0, T + 12], [1.25, 1], { ...clamp, easing: ease });
  return <AbsoluteFill style={{ opacity: o, transform: `scale(${s})` }}>{children}</AbsoluteFill>;
}
// Diagonal edge wipe along the shared diagonal.
function Diagonal({ children }: { children: React.ReactNode }) {
  const f = useCurrentFrame();
  const p = interpolate(f, [0, T + 6], [-60, 160], { ...clamp, easing: ease });
  return <AbsoluteFill><AbsoluteFill style={{ clipPath: `polygon(0% 0%, ${p}% 0%, ${p - 60}% 100%, 0% 100%)` }}>{children}</AbsoluteFill>
    <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, opacity: f < T + 6 ? 1 : 0 }}>
      <line x1={p} y1={0} x2={p - 60} y2={100} stroke="#fff" strokeWidth={0.25} vectorEffect="non-scaling-stroke" style={{ filter: 'drop-shadow(0 0 6px #fff)' }} /></svg></AbsoluteFill>;
}
// Horizontal edge: a line descends and the new frame follows it.
function Descend({ children }: { children: React.ReactNode }) {
  const f = useCurrentFrame();
  const y = interpolate(f, [0, T + 6], [0, 100], { ...clamp, easing: ease });
  return <AbsoluteFill><AbsoluteFill style={{ clipPath: `inset(0 0 ${100 - y}% 0)` }}>{children}</AbsoluteFill>
    {y < 100 && <div style={{ position: 'absolute', left: 0, right: 0, top: `${y}%`, height: 2, background: C.line, boxShadow: '0 0 18px #fff' }} />}</AbsoluteFill>;
}
// World bleed: the outgoing shot's Night grows from the walker and fills the frame, then the next sky resolves.
function Bleed({ children }: { children: React.ReactNode }) {
  const f = useCurrentFrame();
  const r = interpolate(f, [0, T + 10], [0, 140], { ...clamp, easing: ease });
  return <AbsoluteFill><AbsoluteFill style={{ clipPath: `circle(${r}% at 34% 72%)` }}>{children}</AbsoluteFill></AbsoluteFill>;
}

const TRANS = [LineHold, PushIn, Diagonal, Descend, Bleed, PushIn];

// Outgoing zooms that set up a push-through: the last frames of a shot zoom toward a point.
const OUT_ZOOM: Record<number, string> = { 1: '50% 46%', 5: '56% 46%' };
function OutZoom({ i, children }: { i: number; children: React.ReactNode }) {
  const f = useCurrentFrame();
  const o = OUT_ZOOM[i];
  if (!o) return <>{children}</>;
  const s = interpolate(f, [SHOT - T - 14, SHOT], [1, 2.2], { ...clamp, easing: Easing.in(Easing.cubic) });
  return <AbsoluteFill style={{ transform: `scale(${s})`, transformOrigin: o }}>{children}</AbsoluteFill>;
}

// Opening: black, the hairline draws down the centre, the title sits on it, the room fades up with the
// line becoming its slit of light.
const OPEN = 150;
function Opening() {
  const f = useCurrentFrame();
  const draw = interpolate(f, [30, 62], [0, 100], { ...clamp, easing: ease });
  const title = interpolate(f, [70, 88, 108, 122], [0, 1, 1, 0], clamp);
  const room = interpolate(f, [104, 150], [0, 1], { ...clamp, easing: ease });
  const lineO = interpolate(f, [130, 150], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <AbsoluteFill style={{ opacity: room }}><Img src={src('k8')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></AbsoluteFill>
      <div style={{ position: 'absolute', left: '50%', top: 0, height: `${draw}%`, width: 2, marginLeft: -1, background: C.line, opacity: lineO, boxShadow: '0 0 14px rgba(255,255,255,.7)' }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: title }}>
        <div style={{ fontFamily, fontWeight: 600, fontSize: 96, letterSpacing: -1.5, color: C.text, background: '#000', padding: '0 36px' }}>Worlds</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

// The handoff to the product section: the window rectangle collapses into a hairline.
const GAP = 120;
function Gap() {
  const f = useCurrentFrame();
  const h = interpolate(f, [0, 26], [34, 0.2], { ...clamp, easing: ease });
  const w = interpolate(f, [0, 26, 50], [24, 24, 80], { ...clamp, easing: ease });
  const t = interpolate(f, [44, 58, GAP - 16, GAP], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <div style={{ position: 'absolute', left: `${50 - w / 2}%`, width: `${w}%`, top: `${50 - h / 2}%`, height: `${h}%`, minHeight: 2,
        border: h > 1 ? '2px solid #fff' : 'none', background: h > 1 ? 'transparent' : '#fff', boxShadow: '0 0 16px rgba(255,255,255,.7)' }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: t }}>
        <div style={{ marginTop: 120, fontFamily, fontWeight: 300, fontSize: 30, color: C.dim }}>Product section (decided later)</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

// Close: the hairline becomes the salt-flat horizon, Night above and dawn below, then the end card.
const CLOSE = 180;
function Close() {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 30], [0, 1], { ...clamp, easing: ease });
  const night = interpolate(f, [20, 60], [0, 1], { ...clamp, easing: ease });
  const card = interpolate(f, [90, 112], [0, 1], clamp);
  const dim = interpolate(f, [80, 110], [0, 0.5], clamp);
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <AbsoluteFill style={{ opacity: o }}><Still k="k7" push={0.02} /></AbsoluteFill>
      <AbsoluteFill style={{ opacity: o * night, clipPath: 'inset(0 0 50% 0)', filter: WORLD.Night }}><Still k="k7" push={0.02} /></AbsoluteFill>
      <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: 2, background: C.line, boxShadow: '0 0 16px #fff' }} />
      <AbsoluteFill style={{ background: `rgba(0,0,0,${dim})` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily, opacity: card }}>
        <div style={{ fontWeight: 600, fontSize: 104, letterSpacing: -2, color: C.text, transform: 'translateY(-70px)' }}>Worlds</div>
        <div style={{ fontWeight: 500, fontSize: 32, color: C.text, transform: 'translateY(40px)' }}>cs-180-final-project.vercel.app</div>
        <div style={{ fontWeight: 300, fontSize: 24, color: C.ink, letterSpacing: 1, transform: 'translateY(64px)' }}>Gary · Jonah · Kevin</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

export const animaticFrames = OPEN + SHOTS.length * SHOT - (SHOTS.length - 1) * T + GAP + CLOSE;

export const Animatic: React.FC = () => {
  let t = OPEN;
  const seq = SHOTS.map((s, i) => { const start = i === 0 ? t : t - T; t = start + SHOT; return { s, i, start }; });
  const gapStart = t;
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <Sequence durationInFrames={OPEN + 10}><Opening /></Sequence>
      {seq.map(({ s, i, start }) => {
        const Tr = i === 0 ? LineHold : TRANS[i - 1];
        return (
          <Sequence key={i} from={start} durationInFrames={SHOT}>
            <Tr><OutZoom i={i}><ShotView s={s} i={i} /></OutZoom></Tr>
          </Sequence>
        );
      })}
      <Sequence from={gapStart} durationInFrames={GAP}><Gap /></Sequence>
      <Sequence from={gapStart + GAP} durationInFrames={CLOSE}><Close /></Sequence>
    </AbsoluteFill>
  );
};

const Root = () => <Composition id="Animatic" component={Animatic} width={1920} height={1080} fps={S} durationInFrames={animaticFrames} />;
registerRoot(Root);
