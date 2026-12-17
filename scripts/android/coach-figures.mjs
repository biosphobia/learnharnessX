// Run from the repository root after editing the teaching format or renderer.
import fs from "node:fs";
import { buildSync } from "esbuild";

const study=fs.readFileSync("Coach.swiftpm/Study.swift","utf8");
const rules=study.split('static let figureRules = #"""')[1]?.split('"""#')[0]?.replace(/^    /gm,"").trim();
if(!rules?.includes("FIELD")||!rules.includes("graph Tangent"))throw Error("Missing Coach figure instructions");
const {outputFiles}=buildSync({
 entryPoints:["src/core/android-study/coach-figure.ts"],bundle:true,write:false,platform:"neutral",format:"iife",
 target:"es2019",globalName:"CoachCharts",legalComments:"none",charset:"utf8",minify:false,
 footer:{js:"function drawCoachFigure(body){return CoachCharts.drawCoachFigure(body)}"}
});
const js = outputFiles[0].text.trim();
if(js.includes('"""#')||js.includes("\\#("))throw Error("Invalid Swift raw literal");
const files = {
 "src/core/android-study/figure-rules.ts":
  '// Generated from Study.swift with node scripts/android/coach-figures.mjs\n'+
  'export function figureRules(field:string) {\n  return '+JSON.stringify("\n"+rules+"\n")+'.replace("FIELD",field);\n}\n',
 "Coach.swiftpm/CoachFigureEngine.swift":
  '// Generated from coach-figure.ts with node scripts/android/coach-figures.mjs\nenum CoachFigureEngine {\n    static let source = #"""\n'+js+'\n"""#\n}\n'
};
for(const [name,content] of Object.entries(files)){
 if(process.argv.includes("--check")){
   if(fs.readFileSync(name,"utf8")!==content)throw Error("Rebuild "+name);
 }else fs.writeFileSync(name,content);
}
