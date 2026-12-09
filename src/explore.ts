import { writeFileSync } from "node:fs";
import { suggest, fragility, evidence } from "./queries.js";
import type { Conn } from "./db.js";

/** One self-contained HTML page: the seed in the middle, its strongest neighbours around it, edge width = score. */
export function writeExplorer(conn: Conn, seed: string, out: string) {
  const near = suggest(conn, [seed], { limit: 12 }).map((s) => ({ ...s, evidence: evidence(conn, [seed], s.path, 1) }));
  const data = { seed, frag: fragility(conn, seed), near };
  writeFileSync(out, PAGE.replace("__DATA__", JSON.stringify(data).replace(/</g, "\\u003c")));
}

const PAGE = `<!doctype html><meta charset=utf-8><title>ripple</title>
<style>body{margin:0;background:#0b0f19;color:#e6e9f2;font:14px system-ui}svg{width:100vw;height:100vh}
text{fill:#cfd6e6;font-size:12px}.k-test{fill:#34d399}.k-src{fill:#60a5fa}.k-doc{fill:#fbbf24}.k-types{fill:#c084fc}
#tip{position:fixed;left:16px;bottom:16px;max-width:520px;background:#141b2d;border:1px solid #2a3552;border-radius:8px;padding:12px;font-size:13px}
h1{position:fixed;left:16px;top:12px;margin:0;font-size:16px}</style>
<h1 id=h></h1><svg id=s></svg><div id=tip>hover a file</div>
<script>
const D=__DATA__;const s=document.getElementById('s'),NS='http://www.w3.org/2000/svg';
document.getElementById('h').textContent='If you change '+D.seed+' ('+D.frag.commits+' commits, '+Math.round(D.frag.repair_rate*100)+'% later repaired)';
const W=innerWidth,H=innerHeight,cx=W/2,cy=H/2,R=Math.min(W,H)*0.36,max=D.near[0]?.score||1;
const mk=(t,a)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);s.appendChild(e);return e};
D.near.forEach((n,i)=>{const a=2*Math.PI*i/D.near.length-Math.PI/2,x=cx+R*Math.cos(a),y=cy+R*Math.sin(a);
 mk('line',{x1:cx,y1:cy,x2:x,y2:y,stroke:'#4b5b8a','stroke-width':1+8*n.score/max,opacity:.7});
 const c=mk('circle',{cx:x,cy:y,r:7+10*n.score/max,class:'k-'+n.kind});
 const t=mk('text',{x:x+(x<cx?-14:14),y:y+4,'text-anchor':x<cx?'end':'start'});t.textContent=n.path;
 c.onmouseenter=()=>{document.getElementById('tip').innerHTML='<b>'+n.path+'</b><br>changed together in '+n.commits+' commits, last '+n.last+'<br>'+(n.evidence[0]?'e.g. '+n.evidence[0].sha+' '+n.evidence[0].subject:'')}});
mk('circle',{cx,cy,r:22,fill:'#f472b6'});
</script>`;
