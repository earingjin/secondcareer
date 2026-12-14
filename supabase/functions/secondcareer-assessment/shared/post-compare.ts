import {EVAL_VERSION} from "../js/02-eval-config.js";
import {areaScores} from "../js/04-util.js";
import {validPost,cleanAnswers,validPostRecord} from "./post-validation.ts";

// Individual pre/post comparison. ADMIN ONLY (REQ-C-010): the only caller is
// secondcareer-admin-post-compare after its administrator and organization checks. Counselors,
// participants and company managers never reach this function. Only submitted pre and post data is
// used and the result carries no personal details or draft answers.
export function buildComparison(participantId:string,pre:any,post:any):{error:string,status:number}|{body:any}{
 if(pre?.status!=='submitted'||!validPost(pre.answers?.pre,true))return {error:'NOT_AVAILABLE',status:403};
 if(post?.status!=='submitted')return {error:'NOT_AVAILABLE',status:403};
 if(!validPostRecord(post))return {error:'POST_STATE_INVALID',status:500};
 const answers=cleanAnswers(post.answers,true),preScores=areaScores(pre.answers.pre),postScores=areaScores(answers.post);
 return {body:{participantId,preDate:pre.answers.preDate||null,preSubmittedAt:pre.submitted_at||null,postSubmittedAt:post.submitted_at,evaluationVersion:EVAL_VERSION,
  areas:preScores.map((v:number,i:number)=>({pre:v,post:postScores[i],diff:Math.round((postScores[i]-v)*10)/10})),
  items:{pre:[...pre.answers.pre],post:answers.post},sat:answers.sat}};
}
