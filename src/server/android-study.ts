import { receive, transfer } from "./study-transfer.ts";
import "./web-subscriptions.ts";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PATHS } from "../../config.ts";
import { stores } from "./stores.ts";
import { readStudy, saveStudy } from "../store/android-study.ts";
import { chatGPTModels } from "../agent/chatgpt-bridge.ts";
import { refreshConnectionCatalog } from "./model-catalog.ts";
import { createPluginInference } from "./plugin-inference.ts";
import { convertPdf } from "../agent/subagents/pdf-ops.ts";
import { joinPages } from "../agent/subagents/pdf-markdown.ts";
import { sessionMarkdown } from "../core/session-markdown.ts";
import { course, left, move, type Ledger } from "../core/android-study/engine.ts";
import { applyReply, prepare, requestSchema } from "../core/android-study/coach.ts";

// File bodies and private marking guides stay in the on-device Node host.
function view(db: Ledger) {
	const c = db.courses[db.active]!,
		exam = c.exams.at(-1);
	const paper = exam && !exam.end ? c.files.find((f) => f.id === exam.paper && f.kind === "reserved") : undefined;
	return {
		...db,
		transfer: undefined,
		paperPages: paper?.images ?? (paper?.image ? [paper.image] : undefined),
		courses: db.courses.map((c) => ({
			...c,
			files: c.files.map((f) => ({ id: f.id, name: f.name, kind: f.kind, text: "" })),
			exams: c.exams.map((e) => ({ ...e, items: e.items.map((q) => ({ ...q, rubric: "" })) })),
		})),
	};
}
const number = z.number().int();
const settings = z.object({
	goal: z.string().trim().min(1).max(2000),
	deadline: z.union([z.literal(""), z.iso.date()]),
	weekday: number.min(0).max(720),
	weekend: number.min(0).max(720),
	target: number.min(1).max(100),
	share: number.min(10).max(40),
	tone: z.string().max(1000),
	chat: z.string().max(128),
	model: z.string().max(100),
});
const failure = (error: string, status = 400) => Response.json({ error }, { status });
export async function androidStudy(req: Request) {
	if (process.env.LH_ANDROID_HOST !== "1") return new Response(null, { status: 404 });
	try {
		const db = readStudy(),
			c = db.courses[db.active]!,
			at = Date.now();
		if (db.version !== 1) throw Error("Unsupported study file. Saved data left intact.");
		if (req.method === "GET") {
			if (new URL(req.url).searchParams.has("export")) {
				return Response.json(transfer(db), {
					headers: {
						"Cache-Control": "no-store",
						"Content-Disposition": 'attachment; filename="Coach-' + Date.now() + '.json"',
					},
				});
			}
			await refreshConnectionCatalog("chatgpt", { notifyCatalogReaders: false });
			return Response.json(
				{
					db: view(db),
					chats: stores.chatStore.listChats().map(({ id, title }) => ({ id, title })),
					models: chatGPTModels().map((m) => m.id),
				},
				{ headers: { "Cache-Control": "no-store" } },
			);
		}
		if (Number(req.headers.get("x-study-revision") ?? -1) !== db.revision)
			return failure("Study plan changed. Reopen it before saving.", 409);
		const e = c.exams.at(-1);
		if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
			const form = await req.formData();
			if (form.get("kind") === "handoff") {
				const file = form.get("file");
				if (!(file instanceof File) || file.size > 100000000) throw Error("Select a Coach transfer under 100 MB.");
				const next = receive(db, JSON.parse(await file.text()));
				if (next !== db && !saveStudy(next, true)) return failure("Study changed during transfer. Try again.", 409);
				return Response.json({ db: view(next), imported: true });
			}
			const file = form.get("file"),
				kind = z.enum(["guide", "sample", "reserved", "key"]).parse(form.get("kind"));
			if (!(file instanceof File) || !file.size || file.size > 9_000_000) throw Error("Select a file under 9 MB.");
			const bytes = new Uint8Array(await file.arrayBuffer());
			let text = "",
				image: string | undefined;
			if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
				const pdf = await convertPdf(bytes, 250, { signal: req.signal });
				if (pdf.kind !== "converted" || pdf.pages.some((p) => p.kind === "image-only"))
					throw Error("Use a searchable PDF up to 250 pages or upload a page image.");
				text = joinPages(pdf.pages);
			} else if (["image/png", "image/jpeg"].includes(file.type)) {
				image = "data:" + file.type + ";base64," + Buffer.from(bytes).toString("base64");
			} else if (/\.(md|txt|csv)$/i.test(file.name)) text = await file.text();
			if ((!image && !text.trim()) || text.length > 200000)
				throw Error("Use a readable document under 200,000 characters or a PNG or JPEG.");
			c.files.push({ id: randomUUID(), kind, text, image, name: file.name });
		} else {
			const body = await req.json();
			switch (body.op) {
				case "settings": {
					const { tone, model, ...opts } = settings.parse(body);
					db.tone = tone;
					db.model = model;
					if (opts.chat && db.courses.some((other) => other.id !== c.id && other.chat === opts.chat))
						throw Error("This session is already linked to another subject.");
					Object.assign(c, opts);
					break;
				}
				case "new":
					db.active = db.courses.push(course(randomUUID())) - 1;
					break;
				case "select":
					db.active = number
						.min(0)
						.max(db.courses.length - 1)
						.parse(body.index);
					break;
				case "remove":
					c.files = c.files.filter((f) => f.id !== body.id);
					break;
				case "move": {
					if (!e || e.end) throw Error("No open exam.");
					const i = number
						.min(0)
						.max(e.items.length - 1)
						.parse(body.index);
					if (left(e, at) > 0) e.items[e.index]!.answer = z.string().max(20000).parse(body.answer);
					if (left(e, at) > 0 && body.photo !== undefined)
						e.items[e.index]!.photo = requestSchema.shape.photo.parse(body.photo);
					if (i !== e.index || body.submit || !left(e, at)) move(e, i, at, body.submit === true);
					break;
				}
				case "turn": {
					const r = requestSchema.parse(body),
						input = prepare(db, r, at);
					await refreshConnectionCatalog("chatgpt", { notifyCatalogReaders: false });
					const id = db.model || "gpt-6.3-astra";
					if (!chatGPTModels().some((m) => m.id === id))
						throw Error(
							"Connect ChatGPT in Settings and choose an available model in Plan. " + id + " is unavailable.",
						);
					const prior = c.chat && r.action !== "Mark" && r.action !== "Mock" ? stores.chatStore.getChat(c.chat) : null;
					const text = prior
						? JSON.stringify({
								study: JSON.parse(input.text),
								previousSessionForDiagnosisOnly: sessionMarkdown(prior.messages, { anchors: false }).slice(-12000),
							})
						: input.text;
					const { inference } = createPluginInference({
						signal: req.signal,
						dataDirectory: path.join(/* turbopackIgnore: true */ PATHS.data, "android-study"),
					});
					const reply = await inference.complete({
						purpose: "user",
						model: { provider: "chatgpt", id },
						context: {
							systemPrompt: input.system,
							messages: [
								{
									role: "user",
									timestamp: at,
									content: [
										{ type: "text", text },
										...input.images.map((s) => ({
											type: "image" as const,
											data: s.split(",")[1]!,
											mimeType: s.slice(5, s.indexOf(";")),
										})),
									],
								},
							],
						},
					});
					if (reply.stopReason === "error" || reply.stopReason === "aborted")
						throw Error(reply.errorMessage || "Coach could not finish.");
					try {
						applyReply(
							db,
							r,
							input.ids,
							reply.content
								.filter((b) => b.type === "text")
								.map((b) => b.text)
								.join(""),
							at,
							Date.now(),
						);
					} catch {
						throw Error("Coach returned incomplete study data. Retry. No progress changed.");
					}
					break;
				}
				default:
					return failure("Unknown operation");
			}
		}
		if (!saveStudy(db)) return failure("Another save finished first. Reload your study plan.", 409);
		return Response.json({ db: view(db) });
	} catch (err) {
		return failure(
			err instanceof z.ZodError
				? "Check your input and ranges."
				: err instanceof Error
					? err.message
					: "Study request failed.",
		);
	}
}
