import React from 'react';
import {Architecture} from './scenes/Architecture';
import {GraphScene} from './scenes/GraphScene';
import {Hook} from './scenes/Hook';
import {Outro} from './scenes/Outro';
import {Problem} from './scenes/Problem';
import {Proof} from './scenes/Proof';
import {Terminal} from './scenes/Terminal';

export type SceneDef = {
  id: string; start: number; end: number; label: string; component: React.FC;
  chapter?: boolean; hue?: number; push?: number;
};

export const SCENES: SceneDef[] = [
  {id: 'hook', start: 0, end: 8, label: 'Intro', component: Hook, hue: 0},
  {id: 'problem', start: 8, end: 21, label: 'The problem', component: Problem, chapter: true, hue: 0.2},
  {id: 'graph', start: 21, end: 38, label: 'The graph', component: GraphScene, chapter: true, hue: 0.7},
  {id: 'arch', start: 38, end: 50, label: 'Architecture', component: Architecture, chapter: true, hue: 0.6},
  {id: 'terminal', start: 50, end: 66, label: 'The briefing', component: Terminal, chapter: true, hue: 0.5},
  {id: 'proof', start: 66, end: 82, label: 'The proof', component: Proof, chapter: true, hue: 0.3},
  {id: 'outro', start: 82, end: 90, label: 'Outro', component: Outro, hue: 0},
];

export const TOTAL_SECONDS = SCENES[SCENES.length - 1].end;
