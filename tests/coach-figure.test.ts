import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {figure,drawCoachFigure,type Scene} from "../src/core/android-study/coach-figure.ts";
import {figureRules} from "../src/core/android-study/figure-rules.ts";
import {initial} from "../src/core/android-study/engine.ts";
import {launch} from "../src/core/android-study/uec.ts";
import {applyReply,prepare,requestSchema} from "../src/core/android-study/coach.ts";
const tangent = "graph Tangent at x = 2\nrange -1 4 -2 10\nplot x^2 | y = x²\nplot 4*x-4 | Tangent\npoint 2 4 | P";
const area = "graph Distance\nrange 0 4 0 10\naxes t (s) | v (m/s)\nplot 2*x | v = 2t\nshade 0 3";
const forces = "diagram 力のつり合い\nrange 0 10 0 7\nbox 4 2 6 4\narrow 5 3 5 5.5 | N\narrow 5 3 5 0.5 | mg";
const geo = "diagram Circle\nrange -4 4 -3 3\ncircle 0 0 2\nline 0 0 2 0 | r\npoint 2 0 | A\ndash 2 -2 2 2";
const flow = "diagram Even numbers\nrange 0 10 0 7\nbox 1 5 9 7 | Read x\narrow 5 5 5 2\nbox 1 0 9 2 | x mod 2";
const paths=(scene:Scene)=>scene.items.filter(i=>i.kind==="path");
test("iPad bundled code gives identical drawable scenes to Android, including the prompt sample",()=>{
 const js=fs.readFileSync("Coach.swiftpm/CoachFigureEngine.swift","utf8").split('#"""\n')[1]!.split('\n"""#')[0]!;
 const ctx=vm.createContext({}, {codeGeneration:{strings:false,wasm:false}});
 vm.runInContext(js,ctx);
 assert.ok(figureRules("message").includes(tangent));
 for(const input of [tangent,area,forces,geo,flow,"graph 確率\nrange 0 5 0 1\npath 0 0 1 0.5 2 0.9 3 0.8 4 0.1 5 0","graph Conductance\nplot 1/x"]){
  const native=figure(input);
  assert.ok(native);
  assert.ok(native.items.length<1500);
  ctx.body=input;
  const wire=vm.runInContext("drawCoachFigure(body)",ctx);
  assert.equal(wire,drawCoachFigure(input));
  for(const m of native.items){
   const coords=m.kind==="path"?m.points:[[m.x,m.y] as const];
   for(const [x,y] of coords)assert.ok(x>=0 && y>=0 && x<=native.width && y<=native.height);
  }
 }
});
test("tangent touches the exact point, the integral closes on the axis, force vectors and circle preserve scale",()=>{
 const t=figure(tangent)!;
 const p=t.items.find(i=>i.kind==="circle")!;
 for(const line of paths(t).filter(i=>i.points.length>50))
  assert.ok(line.points.some(([x,y])=>x===p.x&&y===p.y));
 assert.equal(paths(t).filter(i=>i.points.length>50).length,2);
 const a=paths(figure(area)!).find(i=>i.closed)!;
 assert.deepEqual(a.points[0],[48,224]);
 assert.deepEqual(a.points.at(-1),[262.5,224]);
 assert.deepEqual(a.points.at(-2),[262.5,108.8]);
 const tips=paths(figure(forces)!).filter(i=>i.points.length===3);
 assert.equal(tips.length,2);
 const origin=paths(figure(forces)!).find(i=>i.points.length===2)!.points[0]![1];
 assert.ok(Math.abs(tips[0]!.points[0]![1]+tips[1]!.points[0]![1]-2*origin)<0.02);
 const ring=paths(figure(geo)!).find(i=>i.closed)!;
 assert.ok(Math.abs((ring.points[0]![0]-180)-(ring.points[24]![1]-130))<0.01);
});
test("discontinuities stay disconnected, unsupported or oversized inputs produce no misleading partial figure",()=>{
 const plot=paths(figure("graph\nrange -1 1 -10 10\nplot 1/x")!).filter(m=>m.points.length>4);
 assert.equal(plot.length,2);
 for(const p of plot)assert.ok(p.points.every(([x])=>x<191)||p.points.every(([x])=>x>191));
 for(const s of ["", "graph\nrange 0 0 0 1\nplot 2", "graph\nplot fetch(x)", "graph\nplot x\nimage bad", "diagram\npoint -100 2500", "diagram\narrow 1 1 1 1", "graph\nplot sin(x)\nshade 4 2", "graph\nplot 1/x\nshade -1 1", "graph\nplot x\n".repeat(400), "graph\nrange 1e200 1e201 2 3\nplot x"])assert.equal(figure(s),null);
});
test("explaining, choosing and grading use the right JSON field. A visual explanation stays in the original reply.",()=>{
 const db=initial(),now=Date.now();
 launch(db,undefined,now,"exam");
 const check=requestSchema.parse({action:"Check my work",answer:"x = 2"});
 const next=requestSchema.parse({action:"Continue"});
 const what=prepare(db,check,now);
 assert.match(what.system,/draw it inline in message/);
 const message="Check the slope.\n```visual\n"+tangent+"\n```\nHow far do you rise?";
 applyReply(db,check,what.ids,JSON.stringify({message,checks:[]}),now,now);
 const c=db.courses[db.active]!;
 assert.equal(c.history.at(-1)?.text,message);
 const choose=prepare(db,next,now);
 assert.match(choose.system,/draw it inline in directive.task/);
 assert.ok(JSON.parse(choose.text).recent.some((m:{text:string})=>m.text===message));
 assert.match(prepare(db,requestSchema.parse({action:"Mock"}),now).system,/draw it inline in question/);
});
