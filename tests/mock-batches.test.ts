import assert from "node:assert/strict";
import {test} from "node:test";
import {initial} from "../src/core/android-study/engine.ts";
import {launch} from "../src/core/android-study/uec.ts";
import {prepare, applyReply, completePrepared, requestSchema} from "../src/core/android-study/coach.ts";

const now = Date.UTC(2026,11,17);
const request = requestSchema.parse({action:"Mark"});
const row = (number:number) => ({number,score:4,feedback:"Good work.",category:"concept"});
function example(count:number) {
    const db = initial();
    launch(db,undefined,now,"uec");
    const c = db.courses[db.active]!;
    const items = Array.from({length:count},(_,i)=>({
        question:"Q"+(i+1),rubric:"Rubric "+(i+1),marks:5,seconds:45,answer:"",
        preview:"data:image/jpeg;base64,"+i+"XYZ",
        photo:"data:image/jpeg;base64,"+i+"ABC",
        photos:Array.from({length:7},(_,j)=>({tag:"Q"+(i+1)+" · p"+j,data:String(i)+j+"A".repeat(999998)})),
    }));
    c.files.push({kind:"key",id:"key",name:"Key",text:"Mark each step.",images:["key1","key2"]});
    c.exams.push({start:now-300000,end:now,minutes:5,touched:now,title:"Practice",index:0,key:"key",items});
    return {db,c,input:prepare(db,request,now)};
}

test("Imported iPad mock can be marked before diagnosis without unlocking the rest of UEC",async()=>{
    const {db,c,input}=example(1);
    let calls=0;
    const raw=await completePrepared("Mark",input,async(system,text,images)=>{
        calls++;
        assert.equal(system,input.system);
        assert.equal(text,input.text);
        assert.equal(images,input.images);
        return JSON.stringify({rows:[row(1)]});
    });
    applyReply(db,request,input.ids,raw,now,now);
    assert.equal(calls,1);
    assert.equal(c.exams[0]!.percent,80);
    assert.deepEqual(c.uec!.checked,[]);
    assert.throws(()=>prepare(db,requestSchema.parse({action:"Begin"}),now),/diagnostic/);
    assert.ok(prepare(db,requestSchema.parse({action:"Check my work",answer:"?"}),now));
});

test("Split mock preserves ordered tagged pages, legacy photos, Pencil work and full keys, then scores once",async()=>{
    const {db,c,input}=example(6);
    const seen:string[]=[];
    let calls=0;
    const raw=await completePrepared("Mark",input,async(system,text,images)=>{
        calls++;
        assert.ok(images.reduce((n,v)=>n+v.length,0)<=30*1024*1024);
        const {files,items}=JSON.parse(text);
        assert.deepEqual(images.slice(0,2),["key1","key2"]);
        assert.deepEqual(files[0].imageNumbers,[1,2]);
        assert.ok(system.includes("original question "+(seen.length+1)+"."));
        for(const q of items){
            const i=seen.length;
            assert.equal(images[q.workingPhoto-1],c.exams[0]!.items[i]!.photo);
            assert.equal(images[q.pencilWork-1],c.exams[0]!.items[i]!.preview);
            assert.equal(q.pages.length,7);
            for(const [j,page] of q.pages.entries()){
                const source=c.exams[0]!.items[i]!.photos![j]!;
                assert.equal(page.tag,source.tag);
                assert.equal(images[page.image-1],"data:image/jpeg;base64,"+source.data);
            }
            seen.push(q.question);
        }
        assert.equal(c.exams[0]!.percent,undefined);
        assert.deepEqual(db.work,[]);
        return JSON.stringify({rows:items.map((_:unknown,i:number)=>row(i+1))});
    });
    assert.equal(calls,2);
    assert.deepEqual(seen,["Q1","Q2","Q3","Q4","Q5","Q6"]);
    applyReply(db,request,input.ids,raw,now,now);
    assert.equal(c.exams[0]!.percent,80);
    assert.equal(db.work.length,1);
    assert.equal(db.work[0]!.seconds,300);
});

test("Second batch failure, unsplittable key or oversized regular answer never partially grade",async()=>{
    const {db,c,input}=example(5);
    let calls=0;
    await assert.rejects(completePrepared("Mark",input,async()=>{
        calls++;
        return JSON.stringify({rows:[row(1),row(2),row(3),row(4)]});
    }),/incomplete/);
    assert.equal(calls,2);
    assert.deepEqual(db.work,[]);
    assert.equal(c.exams[0]!.percent,undefined);
    assert.ok(c.exams[0]!.items.every(q=>q.score===undefined));
    const unexpected=async()=>{throw Error("Unexpected model request")};
    await assert.rejects(completePrepared("Check my work",input,unexpected),/Too many images/);
    c.files[0]!.images=["K".repeat(30*1024*1024)];
    await assert.rejects(completePrepared("Mark",prepare(db,request,now),unexpected),/image limit/);
});
