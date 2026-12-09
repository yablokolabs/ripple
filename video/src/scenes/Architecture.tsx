import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Pop, Title} from '../components/ui';
import {ARCH_SVG} from '../arch';

export const ArchDiagram: React.FC = () => (
  <div style={{width: 1700, borderRadius: 14, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)'}} dangerouslySetInnerHTML={{__html: ARCH_SVG}} />
);

export const Architecture: React.FC = () => (
  <AbsoluteFill style={{padding: '130px 110px 100px', gap: 34, justifyContent: 'center'}}>
    <Title text="One process. One [file]." at={0.2} size={78} />
    <Pop at={1.2} y={30}><ArchDiagram /></Pop>
  </AbsoluteFill>
);

export const ArchStill: React.FC = () => (
  <AbsoluteFill style={{background: '#2d3142', alignItems: 'center', justifyContent: 'center'}}><ArchDiagram /></AbsoluteFill>
);
