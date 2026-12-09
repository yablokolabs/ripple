import {Composition} from 'remotion';
import {Main} from './Main';
import {ArchStill} from './scenes/Architecture';
import {TOTAL_SECONDS} from './storyboard';
import {FPS} from './timing';

export const Root: React.FC = () => (
  <>
    <Composition id="Video" component={Main} durationInFrames={Math.ceil(TOTAL_SECONDS * FPS)} fps={FPS} width={1920} height={1080} />
    <Composition id="Arch" component={ArchStill} durationInFrames={1} fps={FPS} width={1760} height={720} />
  </>
);
