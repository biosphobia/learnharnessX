import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("unsent phone drafts persist outside the notebook, follow their prompt and reject stale writes",async()=>{
	const prev=process.env.LH_DATA_DIR;
	const dir=fs.mkdtempSync(path.join(os.tmpdir(),"practice-draft-"));
	process.env.LH_DATA_DIR=dir;
	try {
		const {readStudy,saveStudy}=await import("../src/store/android-study.ts");
		const {practiceKey,readPracticeDraft,savePracticeDraft,retirePracticeDraft}=await import("../src/store/practice-draft.ts");
		const {transfer}=await import("../src/server/study-transfer.ts");
		const db=readStudy(), c=db.courses[0]!;
		c.goal="Math";
		c.history.push({speaker:"Coach",text:"Explain the tangent.",atMs:100});
		assert.ok(saveStudy(db));
		const revision=db.revision;
		const original=JSON.stringify(readStudy());
		const key=practiceKey(c);
		const base={key,version:null,answer:"unfinished answer",confidence:"Low"};
		const photos=Array.from({length:8},(_,i)=>({tag:"Q"+i,data:Buffer.from("private photo "+i).toString("base64")}));
		const first=savePracticeDraft(c,{...base,photos})!;
		assert.ok(first.version);
		assert.equal(readStudy().revision,revision);
		assert.equal(JSON.stringify(readStudy()),original);
		assert(!JSON.stringify(transfer(readStudy())).includes(photos[0]!.data));
		assert(!JSON.stringify(transfer(readStudy())).includes(base.answer));
		assert.deepEqual(readPracticeDraft(readStudy().courses[0]!),{...base,...first,photos});
		const folder=path.join(dir,"practice-draft");
		const pageFiles=()=>fs.readdirSync(folder).filter(f=>f.endsWith(".page"));
		const ids=pageFiles();
		assert.equal(ids.length,8);
		assert.equal(fs.statSync(path.join(folder,ids[0]!)).mode&0o777,0o600);
		// Timer changes cannot reset a draft. Reorder and relabel using small references.
		c.history[0]!.timerMinutes=4;
		c.history[0]!.timerChoice="started";
		assert.equal(practiceKey(c),key);
		retirePracticeDraft(key);
		const second={...base,...first,confidence:"4",photos:photos.map((_,i)=>({from:7-i,tag:"式 "+(i+1)}))};
		const saved=savePracticeDraft(()=>assert.fail("Unnecessary notebook read on a tag edit"),second)!;
		assert.deepEqual(pageFiles(),ids);
		assert.throws(()=>savePracticeDraft(c,{...base,...saved,confidence:"6",photos:[]}));
		assert.deepEqual(readPracticeDraft(c),{...base,...saved,confidence:"4",photos:second.photos.map(p=>({data:photos[p.from]!.data,tag:p.tag}))});
		assert.equal(savePracticeDraft(c,second),undefined);
		assert.throws(()=>savePracticeDraft(c,{...base,...saved,photos:photos.concat(photos[0]!)}));
		assert.throws(()=>savePracticeDraft(c,{...base,...saved,photos:[{from:10,tag:"Q10"}]}));
		assert.equal(pageFiles().length,8);
		const single=savePracticeDraft(c,{...base,...saved,answer:"",photos:[{from:1,tag:"Q3"}]})!;
		assert.equal(pageFiles().length,1);
		assert.deepEqual(savePracticeDraft(c,{...base,...single,answer:"",confidence:"Unrated",photos:[]}),{version:null});
		assert.equal(readPracticeDraft(c),undefined);
		assert.deepEqual(pageFiles(),[]);
		const last=savePracticeDraft(c,{...base,photos})!;
		c.history.push({speaker:"Coach",text:"Next question."});
		assert.equal(readPracticeDraft(c),undefined);
		assert.equal(savePracticeDraft(c,{...base,...last,photos}),undefined);
		retirePracticeDraft(practiceKey(c));
		assert.equal(pageFiles().length,0);
		assert.equal(savePracticeDraft(c,{...base,photos}),undefined);
		assert.notEqual(practiceKey({...c,id:"other"}),practiceKey(c));
	} finally {
		if(prev===undefined)delete process.env.LH_DATA_DIR;
		else process.env.LH_DATA_DIR=prev;
		fs.rmSync(dir,{recursive:true,force:true});
	}
});
