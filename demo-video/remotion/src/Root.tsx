import { Composition } from 'remotion';
import { Film, filmFrames } from './Film';
import edl from './edl.json';

export const FPS = 30;
export const Root = () => (
  <Composition id="Hero60" component={Film} width={1920} height={1080} fps={FPS}
    durationInFrames={filmFrames(edl as any)} defaultProps={{ edl: edl as any }} />
);
