import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Chip, Eyebrow, Pop, Title} from '../components/ui';
import {C, F} from '../theme';

export const Hook: React.FC = () => (
  <AbsoluteFill style={{padding: '0 160px', justifyContent: 'center', gap: 34}}>
    <Eyebrow text="Ripple · change impact for coding agents" at={0.2} />
    <div>
      <Title text="Agents edit one file." at={0.4} size={120} />
      <Title text="The [history] knows the rest." at={1.0} size={120} />
    </div>
    <Pop at={2.2} y={20}>
      <div style={{fontFamily: F.body, fontSize: 36, color: C.muted, maxWidth: 1250}}>
        Ripple turns git history into a graph, and answers one question before the edit: what usually changes with this file?
      </div>
    </Pop>
    <Pop at={3.2} y={16}><Chip tone="coral" size={22}>Embedded Relate graph · one file · no server</Chip></Pop>
  </AbsoluteFill>
);
