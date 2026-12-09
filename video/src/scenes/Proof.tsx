import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Pop, Title} from '../components/ui';
import {useT} from '../hooks';
import {C, F} from '../theme';

const BARS = [
  {l: 'Most-changed files', v: 11.6, at: 1.8, c: C.faint},
  {l: 'Same directory', v: 17.8, at: 2.8, c: C.faint},
  {l: 'Name match + directory', v: 20.8, at: 3.8, c: C.muted},
  {l: 'Ripple', v: 28.4, at: 5.0, c: C.coral},
];

export const Proof: React.FC = () => {
  const {lin} = useT();
  return (
    <AbsoluteFill style={{padding: '130px 120px 100px', gap: 40, justifyContent: 'center'}}>
      <Title text="Held-out: does it find the [right file]?" at={0.2} size={78} />
      <div style={{display: 'flex', flexDirection: 'column', gap: 26}}>
        {BARS.map((b) => (
          <Pop key={b.l} at={b.at - 0.3} x={-20}>
            <div style={{display: 'flex', alignItems: 'center', gap: 28}}>
              <div style={{width: 400, fontFamily: F.body, fontSize: 30, fontWeight: 600, color: C.ink}}>{b.l}</div>
              <div style={{height: 54, width: 1000 * (b.v / 30) * lin(b.at, b.at + 1), background: b.c, borderRadius: 10, boxShadow: b.l === 'Ripple' ? `0 0 40px ${C.coral}` : 'none'}} />
              <div style={{fontFamily: F.display, fontWeight: 800, fontSize: 42, color: C.ink}}>{(b.v * lin(b.at, b.at + 1)).toFixed(1)}%</div>
            </div>
          </Pop>
        ))}
      </div>
      <Pop at={7} y={14}>
        <div style={{fontFamily: F.body, fontSize: 26, color: C.muted, lineHeight: 1.5}}>
          recall@5 on 359 held-out commits. Same Cypher, older as-of date. The issue-reference hop did not help on this repo, so it ships off.
        </div>
      </Pop>
    </AbsoluteFill>
  );
};
