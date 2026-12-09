import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Glass, Pop, Title} from '../components/ui';
import {typed} from '../hooks';
import {useT} from '../hooks';
import {C, F} from '../theme';

const CMD = 'ripple brief lib/route.js --db data/fastify.rl';
const OUT: {t: string; at: number; tone?: string}[] = [
  {t: '"also_change": [', at: 5.0},
  {t: '  { "path": "build/build-validation.js", "score": 0.858, "commits": 17,', at: 5.8},
  {t: '    "evidence": "fix: reject a handlerTimeout above the Node.js timer limit (#7217)" },', at: 6.6, tone: C.muted},
  {t: '  { "path": "lib/config-validator.js", "score": 0.748, "commits": 13 } ],', at: 7.6},
  {t: '"tests_to_run": [ "test/handler-timeout.test.js", "test/router-compile.test.js" ],', at: 9.0, tone: C.green},
  {t: '"caution": "lib/route.js: 40% of its 150 changes were followed by a bug-fix within 30 days"', at: 10.6, tone: C.red},
];

export const Terminal: React.FC = () => {
  const {lin} = useT();
  return (
    <AbsoluteFill style={{padding: '130px 120px 100px', gap: 36, justifyContent: 'center'}}>
      <Title text="One command, [before] the edit." at={0.2} size={78} />
      <Pop at={1}>
        <Glass style={{padding: 40, minHeight: 520, fontFamily: F.mono, fontSize: 27, lineHeight: 1.7, color: C.ink}}>
          <div><span style={{color: C.green}}>$ </span>{typed(CMD, lin(1.8, 4.2))}<span style={{opacity: lin(1.8, 4.2) < 1 ? 1 : 0}}>▌</span></div>
          {OUT.map((o) => <Pop key={o.at} at={o.at} y={10}><div style={{color: o.tone ?? C.ink, whiteSpace: 'pre'}}>{o.t}</div></Pop>)}
        </Glass>
      </Pop>
    </AbsoluteFill>
  );
};
