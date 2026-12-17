import type {RequestData} from "./coach.ts";
import type {Course} from "./engine.ts";
import {units} from "./adaptive.ts";
import {program} from "./uec.ts";

export type Effort = "medium" | "high" | "xhigh";
const advanced = /\b(prove|proofs?|disprove|derive|derivation|induction|optimization|advanced (math|physics)|multi[- ]step|electromagnetic induction|angular momentum|rotational dynamics|differential equations?|integration by parts|arc length|recurrences?|complex plane|mock exam)\b|証明|導出|帰納法|電磁誘導|角運動量|漸化式|複素数平面|模試/i;
const teaching = /\b(teach me|from scratch|first principles|new concept|diagnos\w*)\b|初めて|基礎から|教えて/i;

export function effortFor(c:Course,r:RequestData):Effort {
 if(c.uec?.oral)return c.uec.oral.step===2?"xhigh":"high";
 const a=r.action;
 if(a==="Mock"||a==="Mark"||a==="Find a counterexample"||a==="Compare solutions")return "xhigh";
 if(a==="Map prerequisites"||a==="Begin"||(c.uec&&!c.uec.checked.includes(0)))return "high";
 if(a==="Hint")return "medium";
 if(advanced.test(r.answer))return "xhigh";
 if(a==="Ask")return teaching.test(r.answer)||r.photo||r.photos?.length?"high":"medium";
 const i=c.uec?.directive?units.get(c.uec.directive.unit)?.row:c.uec?.index;
 const current=i===undefined?"":program.rows[i]!.title;
 const last=c.history.at(-1);
 const task=last?.speaker==="Coach"?last.text.slice(-1600):"";
 if(advanced.test(current+" "+task)||i!==undefined&&(
   i>=24&&i<=25||i>=30&&i<=34||i>=51&&i<=56||i===59||i===60||i===62||i>=65&&i<=67||i===69
 ))return "xhigh";
 return a==="Extra review"?"medium":"high";
}
