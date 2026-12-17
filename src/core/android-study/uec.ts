import {current as activeTimer} from "./stopwatch.ts";
import {directive,coverage,sealed} from "./adaptive.ts";
import {course,type Ledger,type Course} from "./engine.ts";
import data from "./uec.json" with {type:"json"};
import {z} from "zod";
export const program=data;
const index=z.number().int().min(0).max(data.rows.length-1);
export const progress=z.object({index,directive:directive.optional(),coverage:coverage.optional(),checked:z.array(index).max(71),seen:z.array(index).max(71),
 oral:z.object({index,step:z.number().int().min(0).max(2)}).optional()
}).refine(u=>(!u.oral&&!u.directive)||u.checked.includes(0));
export type UECProgress=z.infer<typeof progress>;
export const challenge=(i:number)=>{
 const row=data.rows[i]!;
 return [`UEC · ${row.date} · ${row.title}`,row.question,row.partner,i===0?"Submit numbered steps with Check my work for Coach’s diagnosis. A photo is fine.":"Write your reasoning. Ask Coach for a first explanation if needed."].join("\n\n");
};
export function launch(db:Ledger,requested:unknown,at:number,id:string){
 const current=db.courses[db.active]!;
 const existing=db.courses.findIndex(c=>c.uec);
 const c=existing<0?course(id,data.goal):db.courses[existing]!;
 for(const item of [current,c]){
 const exam=item.exams.at(-1);
 if(exam&&exam.percent===undefined)throw Error("Finish the current exam first.");
 }
 if(existing<0){
 c.deadline="2027-02-25";c.target=78;c.weekday=60;c.weekend=60;
 c.uec={index:0,checked:[],seen:[]};
 db.active=db.courses.push(c)-1;
 }else{
 db.active=existing;
 if(requested===undefined)return;
 }
 if(c.uec?.oral)throw Error("End the whiteboard exam before changing lessons.");
 if(c.quiet&&c.uec?.checked.includes(0))throw Error("Finish your independent attempt first.");
 const i=existing<0?0:index.parse(requested);
 const u=c.uec!;
 if(i!==0&&!u.checked.includes(0))throw Error("Submit the starting assessment first.");
 if(sealed(i,at))throw Error("This paper is reserved for "+program.rows[i]!.date+".");
 if(existing>=0&&i===u.index&&!u.directive)return;
 delete u.directive;
 u.index=i;
 c.quiet=i===0&&!u.checked.includes(0);
 c.exercise={start:at,help:u.seen.includes(i),review:false,targets:[],method:"UEC "+(i+1)};
 c.history.push({speaker:"Coach",text:challenge(i),origin:"prompt",atMs:at,
  activity:i===0?"UEC assessment":"UEC practice",studyTopics:[data.rows[i]!.title],
  timerMinutes:i===0&&c.quiet&&!activeTimer(c.timer)?25:undefined});
}
export function reveal(c:Course){
 const u=c.uec;
 if(!u||u.directive||u.oral||!u.checked.includes(u.index))throw Error("Check your attempt first.");
 if(!u.seen.includes(u.index))u.seen.push(u.index);
 if(c.exercise)c.exercise.help=true;
}
export function guidance(c:Course, choosing=false, checking=false){
 const u=c.uec;
 if(!u)return "";
 const current=u.directive?"Current task in request data. Check the latest unresolved step.":
  u.index===0&&u.checked.includes(0)?"Diagnosis already complete. Follow the current submission.":"Selected reference: "+challenge(u.index);
 return "\n"+data.coach+"\n"+data.budget+"\n"+
 (choosing?"Choose the next step independently.":current)+
 (!u.checked.includes(0)?"\nInitial assessment. Diagnose now on Check.":"")+
 (choosing||checking?"\n"+(choosing?data.adaptive:data.unitCheck)+"\nActive mode: "+(choosing?"CHOOSE":"CHECK"):"");
}

// Only migrate the built-in v1 goal. Preserve personal edits and all submitted work.
export function upgradeUEC(c:Course){
 const u=c.uec;
 if(!u||c.goal!=="UEC 前期 · 380+/500 · Math, Physics, Informatics, English")return;
 c.goal=data.goal;
 if(c.target===76)c.target=78;
 const mocks=[59,67];
 const previous=u.checked.filter(i=>mocks.includes(i));
 if(previous.length){
  c.history.push({speaker:"Coach",origin:"system",activity:"Course update",text:"Previous language practice checked on "+previous.map(i=>data.rows[i]!.date).join(", ")+". The new Japanese mocks need separate attempts."});
 }
 u.checked=u.checked.filter(i=>!mocks.includes(i));
 u.seen=u.seen.filter(i=>!mocks.includes(i));
 if((u.index===0&&!u.checked.includes(0))||mocks.includes(u.index))
  c.history.push({speaker:"Coach",origin:"prompt",activity:"UEC practice",text:challenge(u.index)});
}
