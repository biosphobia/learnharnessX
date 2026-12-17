import {upgradeUEC} from "../core/android-study/uec.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";
import { initial, type Ledger } from "../core/android-study/engine.ts";

const location = path.join(/* turbopackIgnore: true */ PATHS.data, "android-study.json");
export function readStudy(): Ledger {
	const db = fs.existsSync(location) ? JSON.parse(fs.readFileSync(location, "utf8")) : initial();
	if (db.version !== 1) throw Error("Unsupported study file. Saved data left intact.");
 db.courses.forEach(upgradeUEC);
	return db;
}
// One on-device Node process. Do not await between comparing the revision and replacing the file.
export function saveStudy(db: Ledger, importing: boolean | "tools" = false) {
	if (db.revision !== readStudy().revision) return false;
	fs.mkdirSync(PATHS.data, { recursive: true });
	if (importing === true && fs.existsSync(location)) {
		const backup = path.join(/* turbopackIgnore: true */ PATHS.data, "before-transfer-" + randomUUID() + ".json");
		writeFileAtomicSync(backup, fs.readFileSync(location, "utf8"), { mode: 0o600 });
	}
	if (!importing) {
		const prev = db.transfer;
		db.transfer = { ...prev, head: randomUUID().toUpperCase(), parents: prev ? [...prev.parents, prev.head] : [] };
	}
	writeFileAtomicSync(location, JSON.stringify({ ...db, revision: db.revision + 1 }), { mode: 0o600 });
	db.revision++;
	return true;
}
