import assert from "node:assert/strict";
import { test } from "node:test";
import { getSupportedThinkingLevels, normalizeContext } from "@earendil-works/pi-ai";
import { SCOPES, createChatGPT } from "../electron/chatgpt.cjs";
import { chatGPTModel } from "../src/agent/chatgpt-bridge.ts";
import { piEngineForSpec } from "../src/agent/models.ts";
import { configureWebSubscriptionRuntime } from "../src/agent/subscription-runtime.ts";
import { refreshConnectionCatalog } from "../src/server/model-catalog.ts";

test("Android uses only account-offered efforts on the chosen Astra model", async t => {
 const previous = process.env.LH_ANDROID_HOST;
 process.env.LH_ANDROID_HOST = "1";
 const id = "gpt-6.3-astra";
 let advertised: unknown = [{ effort: "medium" }, "low", "low", null, { description: "high" }];
 const account = createChatGPT({
  store: { async read() {
   return { version: 1, hostId: "fixture", activeId: "A", registrations: [{
    id: "A", clientId: "oaiapp_fixture", issuer: "https://auth.openai.com", subject: "learner",
    tokens: { accessToken: "fixture", idToken: "fixture", expiresAt: Date.now() + 3600000, scopes: SCOPES },
   }] };
  } },
  openExternal: async () => assert.fail("unexpected sign-in"),
  fetch: async () => Response.json({ models: [{ slug: id, display_name: "Astra", visibility: "list", supported_reasoning_levels: advertised }] }),
 });
 t.after(() => {
  account.close();
  if (previous === undefined) delete process.env.LH_ANDROID_HOST;
  else process.env.LH_ANDROID_HOST = previous;
 });
 configureWebSubscriptionRuntime(async <T>(_: string, op: string, fields: Record<string, unknown>): Promise<T> => {
  if (op === "models") return await account.models() as T;
  assert.equal(op, "lease");
  return await account.lease(false, fields) as T;
 });
 const context = normalizeContext({ messages: [{ role: "user", content: "test", timestamp: 1 }] });
 const send = async (effort: string | undefined) => {
  await refreshConnectionCatalog("chatgpt");
  const engine = piEngineForSpec({ provider: "chatgpt", id, thinkingLevel: "high" }, false);
  let sent: { model: string; reasoning?: { effort: string } } | undefined;
  const result = await engine.streamFn(engine.model, context, { fetch: async (input, init) => {
   sent = await new Request(input, init).json();
   const event = { type: "response.completed", response: { id: "resp_fixture", status: "completed", output: [] } };
   return new Response("data: " + JSON.stringify(event) + "\n\n", { headers: { "content-type": "text/event-stream" } });
  } }).result();
  assert.equal(result.stopReason, "stop");
  assert.equal(sent?.model, id);
  assert.equal(sent?.reasoning?.effort, effort);
 };
 await send("medium");
 assert.deepEqual(getSupportedThinkingLevels(chatGPTModel(id)!), ["low", "medium"]);
 advertised = ["minimal", "future-unsupported"]; // no overlap with local Astra capabilities
 await send(undefined);
 advertised = [];
 await send(undefined);
 advertised = undefined; // Recover the original SDK mapping after catalog refresh.
 await send("high");
 advertised = ["medium"];
 delete process.env.LH_ANDROID_HOST;
 assert.deepEqual((await account.models()).models, [{ id, name: "Astra" }]);
});
