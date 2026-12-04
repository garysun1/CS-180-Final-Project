# Worlds demo film: final plan (63.2 s, walkthrough 39.8 s)

Nothing here was checked against the real recordings, the Layers animation or generated audio. All times are targets at 30 fps: generate the voice first, then slide picture so each change lands 2-4 frames before its key word.

## 1. Voiceover script

`/` is a pause inside one clip (about 0.4 s). `//` is a gap between clips, set in Remotion, not with break tags.

1. One style, everywhere. / Riveting.
   `//` 1.1 s (the filter switches off and the frame drops into the editor)
2. This is Worlds. / Start with a line.
   `//` 1.8 s (stroke is drawn, Gold lands, hold)
3. And the line becomes a doorway.
   `//` 0.6 s (walker finishes crossing)
4. Here's how.
   `//` 0.6 s
5. First, everyone leaves.
   `//` 0.5 s
6. Depth and edges pin each world to the room. / Drawn once.
   `//` 0.8 s
7. Whatever isn't the empty station must be moving.
   `//` 0.3 s
8. The mask is just where you painted.
   `//` 0.2 s
9. One blend per pixel.
   `//` 0.9 s (planes meet in silence)
10. So it plays live, in your browser.
    `//` 1.6 s (Circle and Brush play on pills alone)
11. Paint stays put. / No keyframes.
    `//` 0.7 s
12. Give one person their own world.
    `//` 1.2 s
13. The train wears three worlds at once.
    `//` 0.9 s
14. Same clip. / Same editor. / Seventeen more.
    `//` 0.6 s of total silence, then music

**Words:** 83 in total: 4 in line 1, 79 in the walkthrough.
**Estimated speech:** about 31 s in total and about 28 s inside the walkthrough, at an unhurried 140 wpm with the internal pauses. That leaves roughly 29% of the walkthrough unvoiced.

## 2. Shot table

| Time (s) | Section | Picture | Voice | On-screen text | Sound |
|---|---|---|---|---|---|
| 0.0-2.6 | A. Cold open | Full-frame export, plain station, clip time 2.0 s onward. Locked off, no grade, no title. Hard cut out. | none | none | Digital silence. |
| 2.6-4.0 | B. Sketch | Full-frame export, whole frame in Sketch, clip time continuous. Hard cut, no scale move. | none | Pill, lower left: Sketch | Pop 1 on the cut frame. |
| 4.0-5.4 | B. Thermal | Same, Thermal. Hard cut. | none | Thermal | Pop 2, two semitones up. |
| 5.4-8.4 | B/C. Blueprint and the line | Same, Blueprint. Hard cut in, then it only holds. Pill fades at 7.5. | 1 (6.0-8.3; "Riveting." 7.7-8.3) | Blueprint | Pop 3 at 5.4, two semitones up again. 0.6 s of nothing, then the voice on silence. |
| 8.4-9.2 | D1. Reveal | Blueprint snaps off to the real station. The frame springs down (about 0.5 s, slight overshoot) into the canvas of the editor recording, full product view. Editor window on dark ground, soft shadow, chrome fading up. Match on the frame rectangle. | none | none | "Off" pop at 8.4, lower than pop 1. Soft settle at 8.9. |
| 9.2-13.2 | D2. First line | Editor recording, wide and still. Dim-and-ease about 6% toward the tool rail, click pulse on Line at 10.5, ease back. Stroke with glow 11.9-12.5. Gold lands on one side at 12.5. Hold still, cursor parked. | 2 (9.4-11.8) | Pill: Line · Gold | Quiet UI tick on the click and on Gold landing. |
| 13.2-16.2 | D3. Doorway | Same recording, playing. Slow 8% push anchored on the line. A walker steps through and is half through at 15.5. Silent finish 15.7-16.2. | 3 (13.6-15.7) | none | None. |
| 16.2-17.4 | D4. Hinge | Push continues until the canvas fills the frame and the chrome falls away (16.2-16.7). No cut: the frame tilts into shallow perspective and separates into the four Layers planes (16.7-17.4). | 4 (16.3-17.0, leading the tilt) | none | One soft airy spread under 0.4 s, no riser. |
| 17.4-19.2 | D5. Empty scene | Layers plane 1 forward, others dimmed to about 30%. People fade out, complete at 18.8 on "leaves". | 5 (17.6-19.0) | Empty scene. Small: fixed camera · people removed | None. |
| 19.2-23.8 | D6. World | Plane 2 forward. Depth map flashes at 19.4, edge map at 20.0, Gold resolves 20.6-22.6 and lands just before "Drawn once". Hold to 23.8. Existing order kept: depth, edges, picture. | 6 (19.5-22.2, then "Drawn once." 22.7-23.3) | AI world · drawn once. Small: Stable Diffusion 1.5 · ControlNet · Depth Anything V2 | Two very faint ticks on the map flashes. |
| 23.8-27.4 | D7. Objects | Plane 3 forward. Thin tracked boxes draw on 23.9-24.5 and follow the walkers; names fade in by 24.8. People only, no train yet. | 7 (24.1-27.3) | Objects · tracked, named. Small: Kalman + Hungarian. Tags: Person 2, Person 4 | Faint lock-on ticks. |
| 27.4-29.8 | D8. Mask | Plane 4 forward as the grey matte. Its edge is the same line drawn in D2. Gold shows faintly through the painted side. | 8 (27.6-29.7) | Mask | None. |
| 29.8-31.8 | D9. Close | All planes relight and close front to back. They meet at 31.5 in silence. | 9 (29.9-31.2) | one blend per pixel (fades as the planes meet) | One soft low thud at 31.5. |
| 31.8-34.4 | D10. Back in the editor | The single plane un-tilts (31.8-32.6) and starts playing. Camera pulls back; editor chrome and window return around it, fully in view by 33.8. | 10 (32.1-34.3, straddling the un-tilt) | live in the browser (fades by 34.3) | None. |
| 34.4-38.0 | D11. More paint | Editor recording, about 2x speed, one stable crop, idle cursor hidden. Circle becomes Underwater over the bench (34.5-35.5). Brush paints Neon along a pillar, overlapping the circle (35.5-36.6). Playback keeps running; people walk past paint that does not move. | 11 (35.9-37.8) | Pills in turn: Circle · Underwater, Brush · Neon | Quiet tick as each mask lands. |
| 38.0-41.0 | D12. One person | Click pulse on a walker at 38.2, their box and name show, slight dim-and-ease to the object control. Thermal applies at 39.6. Ease back; they keep Thermal across every mask. | 12 (38.5-40.3) | Pill: Person · Thermal | Quiet tick on Thermal. |
| 41.0-44.2 | D13. Train | Straight cut inside the recording to clip time about 13.5 s, train already across the Gold, Underwater and Neon masks. Whole canvas, no zoom, no visible scrub. Silent pass 43.6-44.2. | 13 (41.5-43.6) | none | No train sound. |
| 44.2-48.2 | D14. Hand-off | Playback continues; the train tail clears. Canvas springs up to fill the frame 46.4-47.4 (reverse of D1), chrome gone. Hold the full-frame composite, playing. | 14 (44.5-47.6) | none | Total silence 47.6-48.2 (18 frames). |
| 48.2-58.2 | E1. Storm | 17 full-frame exports, hard cuts on beat and half-beat. Clip time restarts at 10.0 s and runs continuously to 20.0 s, so the train enters about 49.7 and clears about 55.7. No camera moves, no pills, no text. | none | none | Music enters at full level on the first frame. |
| 58.2-60.0 | E2. Stop | Hard cut to the one calm composition, train gone, still playing. | none | none | Music cut dead on the frame, no tail. |
| 60.0-63.2 | E3. Out | 1.5 s dissolve to the plain station at the same clip time, hold 0.8 s, fade to black 62.3-63.2. No end card. | none | none | Silence. |

Rules for the build:
- **Train:** it must not appear before D13. A and B run on clip time 2.0-10.4 s; keep editor playback in D2-D12 outside 11.5-17.5 s.
- **Pills:** only the four existing editor pills in D, plus the three style names in B in the same style. No Split pill.
- **Camera:** spring eases only inside D. Hard cuts belong to B and E.

## 3. Sound design

**A.** True digital silence, with no room tone, so pop 1 is the first sound in the film.

**B, the three switch sounds.**
- One family: a round, dry, soft pop like a muted wood or thumb pop, 80-120 ms, no reverb tail.
- Place each on the exact cut frame, peaking about -12 dBFS.
- Pitch rises two semitones per switch (root, +2, +4).
- Use three slightly different takes, not one sample pitched three times.
- The "off" pop at 8.4 is the same family, five semitones below pop 1, at -14 dBFS.
- Check them on laptop speakers and in a room.

**How the voice enters.** Pop 3, then 0.6 s of nothing, then line 1 on a silent, unchanged frame. The voice is dry: no reverb, 5 ms fades on each clip. "Riveting." ends 3 frames before the off pop.

**D.** No music, no bed, no room tone. UI ticks and the layer sounds sit at -24 dBFS or lower, always below the B pops. Voice at about -16 LUFS, peaks no higher than -6 dBFS.

**Music entry.** The voice ends at 47.6; 18 frames of digital silence; music at full level on frame one of 48.2 with no fade-in, at about -14 LUFS and peaks at -1 dBTP. It is the same track as the current montage. Lock the 17 cuts to its beat grid first, then slide the storm start so the 18 silent frames survive.

**Ducking.** None, because voice and music never overlap. If a retime ever makes line 14 touch the music, duck the music 18 dB with a 300 ms ramp; do not shorten the line.

**Stop.** Cut the music on a transient at 58.2 with a 1-frame fade to avoid a click. Silence to the end.

## 4. Text-to-speech direction

- **Voice:** low-mid, dry, unhurried, a narration or documentary voice. Not "advertisement", not "energetic".
- **Settings (ElevenLabs):** stability 55-65, similarity 75, style 0, speed 0.95-1.0. Test the chosen voice on Multilingual v2 first, since it is the most stable.
- **Pace:** about 140 wpm. If a line runs long, cut words or drop a line; never speed it up.
- **Takes:** one clip per line, three takes each, picked by ear.
- **Delivery:** line 1 is flat and deadpan, with no smile on "Riveting". Lines 2-14 are calm and plain. "Drawn once." and "No keyframes." are said lower, as full stops.
- **Short lines:** "Here's how." and "Drawn once." are unstable as lone clips. Generate each with its neighbouring sentence and cut it out.
- **Respell if misread:**

| Word | Risk | Write it as |
|---|---|---|
| live (line 10) | read as "liv" | "plays lyve", or regenerate until it rhymes with "five" |
| keyframes | stress on the wrong half | "key frames" |
| Worlds | swallowed final consonants | regenerate; keep the full stop after it |
| pixel | usually fine | no change |

- **Never spoken:** ControlNet, Stable Diffusion, Depth Anything, Kalman, Hungarian. They are on-screen only.

## 5. Alternatives for the "too boring" line

- "Pretty. Your phone can do that." Use this if "Riveting" comes out sounding sincere; it is funny from its content alone.
- "Fine. It's a filter."

## 6. Open risks

1. **Assets are assumed.** The editor recording must contain:
   - Blueprint over the whole frame, then switched off.
   - Line · Gold, with a walker crossing afterwards.
   - Circle · Underwater, then Brush · Neon, with playback running.
   - Person · Thermal, with the box and name visible.
   - A train pass across three masks.

   Re-record anything missing; do not fake it.
2. **The doorway shot.** Gold is an AI world, so the walker is lit and tinted, not redrawn. Pick the crossing where that reads clearly and frame tight; do not enhance it. If it does not read, re-record that shot with a filter world on one side and change the pill to match.
3. **Train on the Objects plane.** If the existing Layers frame includes the train and a "Train 1" tag, the train debuts early. A people-only frame is preferred.
4. **"Seventeen more."** The line is locked to the montage count and to every storm shot being a real editor export. If the count changes, change the word.
5. **Storm tempo.** 17 cuts in 10 s on beat and half-beat depends on the track. The storm length may move by a few frames.
6. **Layers retime.** Plane durations are now 1.8, 4.6, 3.6 and 2.4 s with a 2.0 s close. The mask plane must show the D2 line, and the closed picture must match the editor composite.
7. **"Each world ... drawn once"** is true only for the five AI worlds. The label "AI world" and showing Gold alone carry that scope; do not show a filter world on that plane.
8. **Deadpan read.** If no take of line 1 is truly flat, use the first alternative.
9. **Forty seconds of voice on dead air** may feel bare with the real voice. Judge by ear only after the clips exist; the plan as written has no bed.
10. **Density.** If the walkthrough runs past 40 s, cut the voice of line 11 (the shot plays on pills), then line 4, then the silent end of the crossing.
11. **Limits.** "Fixed camera" appears only as a sub-label under Empty scene. Expect the question in Q&A.