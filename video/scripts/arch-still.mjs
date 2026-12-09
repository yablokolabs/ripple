// Render the architecture diagram to ../docs/architecture.png (full resolution).
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import path from 'node:path';
const serveUrl = await bundle({entryPoint: path.resolve('src/index.ts')});
const composition = await selectComposition({serveUrl, id: 'Arch'});
await renderStill({composition, serveUrl, frame: 0, output: path.resolve('../docs/architecture.png'), imageFormat: 'png'});
console.log('wrote ../docs/architecture.png');
