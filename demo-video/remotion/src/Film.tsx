import React from 'react';
import { AbsoluteFill, Sequence, staticFile, useCurrentFrame, interpolate, Easing, Img } from 'remotion';
import { Video, Audio } from '@remotion/media';
import { C, fontFamily } from './theme';

// The film is data: src/edl.json lists items in order. Each item after the first may enter with a line
// wipe (overlapping the previous one by WIPE frames) or a hard cut.
export const WIPE = 14;

type Click = { t: number; x: number; y: number };          // t: seconds into the item; x, y: 0..1 of frame
type Zoom = { t: number; x: number; y: number; s: number }; // camera keyframes: centre and scale
type Base = { frames: number; enter?: 'line' | 'cut' | 'fade'; label?: string; caption?: string };
export type Item =
  | (Base & { type: 'title'; text: string; sub?: string })
  | (Base & { type: 'shot'; src: string; from?: number; zoom?: Zoom[] })
  | (Base & { type: 'ui'; src: string; from?: number; clicks?: Click[]; zoom?: Zoom[] })
  | (Base & { type: 'end'; real: string; painted: string; title: string; url: string; team: string });
export type Edl = { fps?: number; music?: string; musicVolume?: number; sfx?: { src: string; at: number; volume?: number }[]; items: Item[] };

const ease = Easing.bezier(0.33, 0, 0.15, 1);

export function layout(edl: Edl) {
  let t = 0;
  return edl.items.map((it, i) => {
    const overlap = i > 0 && (it.enter ?? 'line') !== 'cut' ? WIPE : 0;
    const start = Math.max(0, t - overlap);
    t = start + it.frames;
    return { it, start, overlap };
  });
}
export const filmFrames = (edl: Edl) => { const l = layout(edl); const e = l[l.length - 1]; return e.start + e.it.frames; };

// The camera: eased between zoom keyframes (scale about a point of the frame).
function useCamera(zoom: Zoom[] | undefined, fps: number) {
  const f = useCurrentFrame();
  if (!zoom || !zoom.length) return {};
  const ts = zoom.map((z) => z.t * fps);
  const pick = (k: 'x' | 'y' | 's') => zoom.length === 1 ? zoom[0][k]
    : interpolate(f, ts, zoom.map((z) => z[k]), { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const s = pick('s'), x = pick('x'), y = pick('y');
  return { transform: `scale(${s})`, transformOrigin: `${x * 100}% ${y * 100}%` };
}

function Cursor({ clicks, fps }: { clicks: Click[]; fps: number }) {
  const f = useCurrentFrame();
  if (!clicks.length) return null;
  const ts = clicks.map((c) => c.t * fps);
  const x = clicks.length === 1 ? clicks[0].x : interpolate(f, ts, clicks.map((c) => c.x), { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const y = clicks.length === 1 ? clicks[0].y : interpolate(f, ts, clicks.map((c) => c.y), { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  // a soft press ring at each click
  const near = ts.map((t) => f - t).filter((d) => d >= 0 && d < 12)[0];
  const ring = near == null ? 0 : 1 - near / 12;
  const appear = interpolate(f, [0, 8], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, opacity: appear, pointerEvents: 'none' }}>
      {ring > 0 && <div style={{ position: 'absolute', left: -22, top: -22, width: 44, height: 44, borderRadius: 22,
        border: `2px solid rgba(255,255,255,${0.7 * ring})`, transform: `scale(${1.4 - 0.4 * ring})` }} />}
      <svg width="28" height="28" viewBox="0 0 24 24" style={{ position: 'absolute', left: -3, top: -2, filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.5))' }}>
        <path d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.3 20.3 L11.3 13.8 L17.5 13.8 Z" fill="#fff" stroke="#111" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Label({ text, frames }: { text: string; frames: number }) {
  const f = useCurrentFrame();
  const o = interpolate(f, [10, 22, frames - 18, frames - 6], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 72, bottom: 64, fontFamily, fontWeight: 500, fontSize: 26, letterSpacing: 0.4,
      color: C.text, opacity: o, textShadow: '0 1px 12px rgba(0,0,0,.6)' }}>{text}</div>
  );
}

function Caption({ text, frames }: { text: string; frames: number }) {
  const f = useCurrentFrame();
  const o = interpolate(f, [6, 20, frames - 16, frames - 4], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const y = interpolate(f, [6, 26], [10, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 120, textAlign: 'center', fontFamily, fontWeight: 600,
      fontSize: 56, letterSpacing: -0.5, color: C.text, opacity: o, transform: `translateY(${y}px)`, textShadow: '0 2px 24px rgba(0,0,0,.55)' }}>{text}</div>
  );
}

function Title({ text, sub, frames }: { text: string; sub?: string; frames: number }) {
  const f = useCurrentFrame();
  const o = interpolate(f, [8, 26, frames - 14, frames], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const o2 = interpolate(f, [22, 40, frames - 14, frames], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const track = interpolate(f, [0, frames], [2, 0]);
  return (
    <AbsoluteFill style={{ background: C.bg, alignItems: 'center', justifyContent: 'center', fontFamily }}>
      <div style={{ fontWeight: 600, fontSize: 92, color: C.text, letterSpacing: track - 1.5, opacity: o }}>{text}</div>
      {sub && <div style={{ marginTop: 22, fontWeight: 300, fontSize: 36, color: C.dim, opacity: o2 }}>{sub}</div>}
    </AbsoluteFill>
  );
}

// The end card is split by the line itself: real on the left, painted on the right.
function End({ real, painted, title, url, team, frames }: { real: string; painted: string; title: string; url: string; team: string; frames: number }) {
  const f = useCurrentFrame();
  const split = interpolate(f, [0, 40], [100, 50], { easing: ease, extrapolateRight: 'clamp' });
  const dim = interpolate(f, [30, 60], [0, 0.55], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const o = interpolate(f, [36, 56], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const out = interpolate(f, [frames - 20, frames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ background: C.bg, opacity: out }}>
      <Img src={staticFile(real)} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover' }} />
      <Img src={staticFile(painted)} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', clipPath: `inset(0 0 0 ${split}%)` }} />
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${split}%`, width: 2, background: C.line, boxShadow: '0 0 18px rgba(255,255,255,.8)' }} />
      <AbsoluteFill style={{ background: `rgba(0,0,0,${dim})` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily, opacity: o }}>
        <div style={{ fontWeight: 600, fontSize: 110, color: C.text, letterSpacing: -2 }}>{title}</div>
        <div style={{ marginTop: 18, fontWeight: 500, fontSize: 34, color: C.text }}>{url}</div>
        <div style={{ marginTop: 40, fontWeight: 300, fontSize: 26, color: C.ink, letterSpacing: 1 }}>{team}</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function Body({ it, fps }: { it: Item; fps: number }) {
  const cam = useCamera((it as any).zoom, fps);
  if (it.type === 'title') return <Title text={it.text} sub={it.sub} frames={it.frames} />;
  if (it.type === 'end') return <End {...it} />;
  const from = Math.round((it.from ?? 0) * fps);
  return (
    <AbsoluteFill style={{ background: C.bg, overflow: 'hidden' }}>
      <AbsoluteFill style={cam}>
        <Video src={staticFile(it.src)} trimBefore={from} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        {it.type === 'ui' && it.clicks && <Cursor clicks={it.clicks} fps={fps} />}
      </AbsoluteFill>
      {it.label && <Label text={it.label} frames={it.frames} />}
      {it.caption && <Caption text={it.caption} frames={it.frames} />}
    </AbsoluteFill>
  );
}

// Entering by line: a white line sweeps left to right; the new item shows behind it.
function Enter({ kind, children }: { kind: 'line' | 'cut' | 'fade'; children: React.ReactNode }) {
  const f = useCurrentFrame();
  if (kind === 'cut') return <AbsoluteFill>{children}</AbsoluteFill>;
  if (kind === 'fade') {
    const o = interpolate(f, [0, WIPE], [0, 1], { extrapolateRight: 'clamp' });
    return <AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>;
  }
  const p = interpolate(f, [0, WIPE], [0, 100], { easing: ease, extrapolateRight: 'clamp' });
  const glow = interpolate(f, [0, WIPE - 2, WIPE + 4], [1, 1, 0], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ clipPath: `inset(0 ${100 - p}% 0 0)` }}>{children}</AbsoluteFill>
      {glow > 0 && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${p}%`, width: 2, background: C.line, opacity: glow,
        boxShadow: '0 0 20px 2px rgba(255,255,255,.85)' }} />}
    </AbsoluteFill>
  );
}

export const Film: React.FC<{ edl: Edl }> = ({ edl }) => {
  const fps = edl.fps ?? 30;
  const parts = layout(edl);
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      {parts.map(({ it, start }, i) => (
        <Sequence key={i} from={start} durationInFrames={it.frames}>
          <Enter kind={i === 0 ? 'fade' : it.enter ?? 'line'}><Body it={it} fps={fps} /></Enter>
        </Sequence>
      ))}
      {edl.music && <Audio src={staticFile(edl.music)} volume={edl.musicVolume ?? 0.9} />}
      {(edl.sfx ?? []).map((s, i) => (
        <Sequence key={`s${i}`} from={Math.round(s.at * fps)}><Audio src={staticFile(s.src)} volume={s.volume ?? 0.6} /></Sequence>
      ))}
    </AbsoluteFill>
  );
};
