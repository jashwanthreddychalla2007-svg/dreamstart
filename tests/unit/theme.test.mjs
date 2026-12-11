import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../../packages/design-tokens/theme.css',import.meta.url),'utf8');
function luminance(hex){
 const full=hex.length===3?[...hex].map(c=>c+c).join(''):hex;
 const parts=full.match(/../g).map(s=>parseInt(s,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
 return parts[0]*.2126+parts[1]*.7152+parts[2]*.0722;
}
for(const theme of ['midnight','modern'])test(theme+' text and action colors meet 4.5:1',()=>{
 const rule=css.match(new RegExp('\\[data-theme='+theme+'\\]\\{([^}]+)'))[1];
 const colors=Object.fromEntries([...rule.matchAll(/--([a-z-]+):#([a-f0-9]+)/g)].map(m=>[m[1],luminance(m[2])]));
 for(const [fg,bg] of [['ink','bg'],['ink','surface'],['muted','bg'],['muted','surface'],['on-brand','brand']]){
  const a=colors[fg],b=colors[bg];assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,fg+' on '+bg);
 }
});
