import fs from "node:fs";
import assert from "node:assert/strict";
import { initial,move,left } from "../../src/core/android-study/engine.ts";
import { saveStudy,readStudy } from "../../src/store/android-study.ts";
import { transfer,receive } from "../../src/server/study-transfer.ts";
const d=process.env.LH_DATA_DIR;
const load=name=>JSON.parse(fs.readFileSync(d+"/"+name+".json","utf8"));
if(process.argv[2]==="again"){
 const next=receive(readStudy(),load("again"));
 assert.equal(next.work.length,2);
 assert.equal(next.courses[1].exams[0].items[1].seconds,55);
 assert.equal(receive(next,load("again")),next);
 console.log("Second Android import verified");
}else{
 const a=receive(initial(),load("out"));assert.ok(saveStudy(a,true));
 const c=a.courses[a.active],exam=c.exams[0];
 assert.equal(c.deadline,"2027-02-14");assert.equal(c.files[0].images.length,2);
 assert.equal(left(exam,1797285223250),1700);
 assert.equal(exam.items[1].answer,"partial");exam.items[1].answer="done";
 exam.items[1].photo="data:image/jpeg;base64,AQID";move(exam,0,1797285223250);
 a.work.push({at:1797285223250,seconds:92,subject:c.id,review:false});
 assert.ok(saveStudy(a));
 assert.throws(()=>receive(a,load("out")));
 assert.throws(()=>receive(a,{format:"Coach/1"}));
 fs.writeFileSync(d+"/back.json",JSON.stringify(transfer(readStudy())));
}
