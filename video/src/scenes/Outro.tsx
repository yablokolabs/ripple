import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Chip, Eyebrow, Pop, Title} from '../components/ui';
import {C, F} from '../theme';

export const Outro: React.FC = () => (
  <AbsoluteFill style={{padding: '0 160px', justifyContent: 'center', gap: 34}}>
    <Eyebrow text="Ripple" at={0.2} />
    <Title text="Ask the [history] before you edit." at={0.4} size={104} />
    <Pop at={1.6} y={20}><div style={{fontFamily: F.body, fontSize: 36, color: C.muted}}>One file. No server. No API key.</div></Pop>
    <Pop at={2.4} y={16}><Chip tone="coral" size={24}>Built on Relate · Node · Cypher</Chip></Pop>
  </AbsoluteFill>
);
