import {OPT,LIM} from "../js/03-options.js";
import {ITEM_COUNT,SCALE_MIN,SCALE_MAX} from "../js/02-eval-config.js";
// Post-assessment answer contract, shared by the login path (index.ts) and the no-login link path
// (secondcareer-public-post). One definition so both accept exactly the same answers.
export const validScore=v=>Number.isInteger(v)&&v>=SCALE_MIN&&v<=SCALE_MAX;
export const validPost=(a,complete=false)=>Array.isArray(a)&&a.length===ITEM_COUNT&&a.every(v=>complete?validScore(v):(v===null||validScore(v)));
export const SAT_SCORES=['q1','q2','q3a','q3b','q3c','q5fit'],SAT_CHOICES=['d32','d33','d34','d35','q7'],SAT_TEXT_MAX=200;
// Returns a canonical copy (fixed key order, so jsonb key reordering never matters) or null when invalid.
// A draft may be partial; a final submission needs every question (Q4 needs all LIM picks, others at least one).
export function cleanSat(v,complete){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>![...SAT_SCORES,...SAT_CHOICES,'q7txt'].includes(k)))return null;
 const r:any={};
 for(const k of SAT_SCORES){if(!Object.hasOwn(v,k)){if(complete)return null;continue}if(!validScore(v[k]))return null;r[k]=v[k]}
 for(const k of SAT_CHOICES){
  const path='sat.'+k;
  if(!Object.hasOwn(v,k)){if(complete)return null;continue}
  const a=v[k];if(!Array.isArray(a)||a.length>LIM[path]||new Set(a).size!==a.length||!a.every(x=>typeof x==='string'&&OPT[path].includes(x)))return null;
  if(complete&&a.length<(k==='d33'?LIM[path]:1))return null;
  r[k]=[...a];
 }
 if(Object.hasOwn(v,'q7txt')){if(typeof v.q7txt!=='string'||v.q7txt.length>SAT_TEXT_MAX)return null;r.q7txt=v.q7txt}
 return r;
}
export function cleanAnswers(a,complete=false){
 if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!['post','sat'].includes(k))||!validPost(a.post,complete))return null;
 if(!Object.hasOwn(a,'sat'))return complete?null:{post:[...a.post]};
 const sat=cleanSat(a.sat,complete);return sat?{post:[...a.post],sat}:null;
}
export const sameAnswers=(a,b)=>{const x=cleanAnswers(a),y=cleanAnswers(b);return !!x&&!!y&&JSON.stringify(x)===JSON.stringify(y)};
export const validTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t));
export const validPostRecord=row=>!!row&&validTime(row.updated_at)&&(row.status==='draft'?!!cleanAnswers(row.answers):row.status==='submitted'&&!!cleanAnswers(row.answers,true)&&validTime(row.submitted_at));
