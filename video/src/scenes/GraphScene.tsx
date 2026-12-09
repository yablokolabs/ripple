import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Chip, Pop, Title} from '../components/ui';
import {useT} from '../hooks';
import {C, F} from '../theme';

const FILES = [
  {x: 1180, y: 330, t: 'lib/route.js', hot: true},
  {x: 1560, y: 250, t: 'build/build-validation.js'},
  {x: 1560, y: 420, t: 'test/router-compile.test.js'},
  {x: 1180, y: 560, t: 'lib/config-validator.js'},
];
const COMMITS = [{x: 1370, y: 290, t: '2ada4bea'}, {x: 1370, y: 420, t: 'fcba984c'}, {x: 1180, y: 450, t: '543f3410'}];
const EDGES: [number, number, number, number, number][] = [
  [1180, 330, 1370, 290, 2.0], [1370, 290, 1560, 250, 2.4], [1180, 330, 1370, 420, 2.8], [1370, 420, 1560, 420, 3.2],
  [1180, 330, 1180, 450, 3.6], [1180, 450, 1180, 560, 4.0],
];

const STATS = [['4,510', 'commits'], ['516', 'files'], ['11,194', 'TOUCHED edges'], ['609', 'REPAIRS edges']];

export const GraphScene: React.FC = () => {
  const {lin, sp} = useT();
  return (
    <AbsoluteFill style={{padding: '130px 120px 100px'}}>
      <div style={{width: 800, display: 'flex', flexDirection: 'column', gap: 30, position: 'absolute', left: 120, top: 200}}>
        <Title text="History, as a [graph]." at={0.2} size={84} />
        <Pop at={1.2} y={16}>
          <div style={{fontFamily: F.mono, fontSize: 26, color: C.cyan, lineHeight: 1.6}}>
            (Commit)-[:TOUCHED]-&gt;(File)<br />(Commit)-[:REPAIRS]-&gt;(Commit)<br />(Commit)-[:REFERENCES]-&gt;(Ref)
          </div>
        </Pop>
        <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, marginTop: 10}}>
          {STATS.map(([n, l], i) => (
            <Pop key={l} at={5 + i * 0.4} y={20}>
              <div style={{fontFamily: F.display, fontWeight: 800, fontSize: 52, color: C.ink}}>{n}<span style={{fontSize: 22, color: C.muted, fontWeight: 600}}> {l}</span></div>
            </Pop>
          ))}
        </div>
        <Pop at={7.5} y={16}><Chip tone="cyan" size={22}>one 6.5 MB .rl file, opened in-process</Chip></Pop>
      </div>
      <svg width={1920} height={1080} style={{position: 'absolute', left: 0, top: 0}}>
        {EDGES.map(([x1, y1, x2, y2, at], i) => {
          const p = lin(at, at + 0.5);
          return <line key={i} x1={x1} y1={y1} x2={x1 + (x2 - x1) * p} y2={y1 + (y2 - y1) * p} stroke={C.coralSoft} strokeWidth={3} opacity={0.8} />;
        })}
        {COMMITS.map((c) => (
          <g key={c.t} opacity={sp(2.0)}>
            <circle cx={c.x} cy={c.y} r={11} fill={C.cyan} />
            <text x={c.x + 16} y={c.y - 12} fill={C.muted} fontFamily={F.mono} fontSize={18}>{c.t}</text>
          </g>
        ))}
        {FILES.map((f, i) => (
          <g key={f.t} opacity={sp(0.8 + i * 0.3)}>
            <circle cx={f.x} cy={f.y} r={f.hot ? 24 : 16} fill={f.hot ? C.coral : C.green} />
            <text x={f.x + (f.hot ? -10 : 0)} y={f.y + (f.hot ? 56 : 38)} fill={C.ink} fontFamily={F.mono} fontSize={20} textAnchor={f.hot ? 'middle' : 'start'}>{f.t}</text>
          </g>
        ))}
      </svg>
    </AbsoluteFill>
  );
};
