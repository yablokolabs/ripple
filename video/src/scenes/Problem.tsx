import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Glass, Pop, Title} from '../components/ui';
import {useT} from '../hooks';
import {C, F} from '../theme';

const CARDS = [
  {big: 150, suffix: '', head: 'changes to lib/route.js', sub: 'in fastify, one of the busiest files', at: 1.8},
  {big: 40, suffix: '%', head: 'were followed by a bug fix', sub: 'within 30 days of the change', at: 3.8},
  {big: 17, suffix: '', head: 'commits shared with build-validation.js', sub: 'a file the agent never opened', at: 5.8},
];

const Stat: React.FC<{big: number; suffix: string; head: string; sub: string; at: number}> = ({big, suffix, head, sub, at}) => {
  const {lin} = useT();
  const n = Math.round(big * lin(at, at + 1.2));
  return (
    <Pop at={at} y={40} style={{flex: 1}}>
      <Glass style={{padding: 40, minHeight: 330, display: 'flex', flexDirection: 'column', gap: 14}}>
        <div style={{fontFamily: F.display, fontWeight: 800, fontSize: 128, color: C.coralSoft, lineHeight: 1}}>{n}{suffix}</div>
        <div style={{fontFamily: F.body, fontWeight: 700, fontSize: 30, color: C.ink}}>{head}</div>
        <div style={{fontFamily: F.body, fontSize: 24, color: C.muted}}>{sub}</div>
      </Glass>
    </Pop>
  );
};

export const Problem: React.FC = () => (
  <AbsoluteFill style={{padding: '130px 120px 100px', justifyContent: 'center', gap: 50}}>
    <Title text="The risk is in the [relationships]." at={0.2} size={84} />
    <div style={{display: 'flex', gap: 36}}>{CARDS.map((c) => <Stat key={c.head} {...c} />)}</div>
  </AbsoluteFill>
);
