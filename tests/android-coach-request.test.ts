import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { androidCoachError } from "../src/agent/android-coach-request.ts";

test("Android diagnostics distinguish access, photo, usage, network and service failures without echoing input", () => {
	const cases: [number | undefined, string, RegExp][] = [
		[401, "", /sign-in expired/], [403, "", /denied access/],
		[400, "invalid_image", /read an image/], [413, "", /too large/],
		[400, "unsupported_parameter", /request setting/], [429, "", /limiting requests/],
		[200, "subscription_sharing_workplace_individual_usage_limit_exceeded", /usage limit/],
		[503, "", /service error/], [undefined, "EAI_AGAIN", /DNS/],
		[undefined, "UNABLE_TO_VERIFY_LEAF_SIGNATURE", /TLS/], [undefined, "ETIMEDOUT", /timed out/],
		[200, "missing terminal", /before completion/], [undefined, "", /No response/],
	];
	for (const [status, detail, expected] of cases) {
		const message = androidCoachError(detail + " scratch-user-private data:image/jpeg;base64,123", true, status);
		assert.match(message, expected);
		assert.doesNotMatch(message, /scratch-user|base64/);
		if (status && status >= 300) assert.ok(message.includes("HTTP " + status));
	}
});

// Test the study endpoint, subscription lease and SDK together. Mock only the
// remote end, so we check the actual outgoing JSON and the on-device draft.
test("six-page diagnosis survives refusal, partial stream and text test, then commits once", async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-submission-"));
	const prev = { ...process.env };
	Object.assign(process.env, { LH_ANDROID_HOST: "1", LH_DATA_DIR: dir, LH_AUTH_FILE: path.join(dir,"auth.json") });
	t.after(() => {
		for (const key of ["LH_ANDROID_HOST","LH_DATA_DIR","LH_AUTH_FILE"]) {
			if (prev[key] === undefined) delete process.env[key];
			else process.env[key] = prev[key];
		}
		fs.rmSync(dir, { recursive:true, force:true });
	});
	const { androidStudy } = await import("../src/server/android-study.ts");
	const { configureWebSubscriptionRuntime } = await import("../src/agent/subscription-runtime.ts");
	const { readStudy, saveStudy } = await import("../src/store/android-study.ts");
	const { readPracticeDraft, practiceKey } = await import("../src/store/practice-draft.ts");
	const { launch } = await import("../src/core/android-study/uec.ts");
	const ledger = readStudy();
	launch(ledger, undefined, Date.now(), "testcourse");
	assert.ok(saveStudy(ledger));
	const course = ledger.courses[ledger.active]!;
	const id = "gpt-6.3-astra";
	const stamp = { epoch:1, authorityRevision:1, revision:1, accountId:"A" };
	configureWebSubscriptionRuntime(async <T>(channel:string, op:string):Promise<T> => {
		assert.equal(channel,"lh:chatgpt");
		if (op === "lease") return { ...stamp, accessToken:"scratch-only" } as T;
		assert.equal(op,"models");
		return { ...stamp, status:{ available:true, activeId:"A", accounts:[{ id:"A", connected:true, planEnabled:true }] },
			models:[{ id, name:"Astra" }] } as T;
	});
	const photos = Array.from({length:6},(_,i)=>({tag:"Q"+(i+1), data:Buffer.alloc(180000, i).toString("base64")}));
	const draft = { answer:"private answer", photos, confidence:"Unrated" };
	const post = (body:unknown, suffix="") => androidStudy(new Request("http://localhost/api/android-study"+suffix,{
		method:"POST", headers:{"x-study-revision":String(ledger.revision),"content-type":"application/json"}, body:JSON.stringify(body),
	}));
	assert.ok((await post({...draft, key:practiceKey(course), version:null}, "?draft=1")).ok);
	const original = readPracticeDraft(course);
	assert.ok(original && "photos" in original && original.photos.length === 6);
	let mode = "refusal";
	const sent: string[] = [];
	t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected fallback"));
	t.mock.method(https, "request", (url:string, opts:https.RequestOptions, receive:(res:Readable)=>void) => {
		const req = new EventEmitter();
		return Object.assign(req,{end(data:string) {
			sent.push(data);
			assert.equal(url, "https://api.openai.com/v1/responses");
			assert.equal((opts.headers as Record<string, string>).authorization, "Bearer scratch-only");
			const text = mode === "probe" ? "OK" : JSON.stringify({message:"Try a fresh problem.",checks:[{name:"Slope",result:"assisted",evidence:"Test",dimensions:["meaning"]}]});
			const item = {id:"msg_test", role:"assistant", type:"message", status:"completed", content:[{type:"output_text",text,annotations:[]}]};
			const events = [
				{type:"response.output_item.added", output_index:0, item:{...item,content:[]}},
				{type:"response.output_item.done", output_index:0, item},
				mode === "partial" ? {type:"response.failed",response:{status:"failed",error:{code:"server_error"}}}
					: {type:"response.completed",response:{id:"resp_test",status:"completed",output:[item]}},
			];
			const failure = mode === "refusal";
			const body = failure ? JSON.stringify({error:{code:"invalid_image",message:"private answer scratch-only"}})
				: events.map(event=>"data: "+JSON.stringify(event)+"\n\n").join("");
			receive(Object.assign(Readable.from([Buffer.from(body)],{objectMode:false}),{
				statusCode:failure?400:200, headers:{"content-type":failure?"application/json":"text/event-stream"},
			}));
		}});
	});
	const submit = () => post({...draft, op:"turn",action:"Check my work"});
	for (const step of ["refusal","partial","probe"]) {
		mode = step;
		const response = await (mode === "probe" ? post({op:"testCoach"}) : submit());
		const result = await response.json();
		if (mode === "probe") {
			assert.deepEqual(result, { tested:true, model:id });
			assert.doesNotMatch(sent.at(-1)!,/private answer|input_image|UEC|testcourse/);
		} else {
			assert.equal(response.ok,false);
			assert.match(result.error,mode === "refusal" ? /read an image.*HTTP 400/ : /service error/);
			assert.doesNotMatch(result.error,/private answer|scratch-only/);
		}
		assert.equal(readStudy().revision,ledger.revision);
		assert.deepEqual(readPracticeDraft(course),original);
	}
	mode = "success";
	const result = await submit();
	assert.equal(result.ok,true, result.ok ? undefined : await result.text());
	assert.equal(sent.length,4);
	// Elapsed study seconds may differ between attempts.
	const wire = JSON.parse(sent[3]!);
	assert.equal(wire.model,id);
	assert.equal(wire.instructions.length>0,true);
	assert.deepEqual(wire.reasoning,{effort:"high"});
	assert.equal(wire.store,false);
	assert.equal(wire.stream,true);
	assert.equal(wire.input.length,1);
	assert.deepEqual(wire.input[0].content.slice(1).map((b:{image_url:string})=>b.image_url),photos.map(p=>"data:image/jpeg;base64,"+p.data));
	const saved = readStudy();
	assert.equal(saved.revision,ledger.revision+1);
	assert.deepEqual(saved.courses[saved.active]!.history.at(-2)?.photos,photos);
	assert.equal(readPracticeDraft(course),undefined);
});
