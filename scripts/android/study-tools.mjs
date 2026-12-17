import fs from "node:fs";
const read = name => fs.readFileSync("Coach.swiftpm/"+name+".swift","utf8");
const builder=read("PluginCore").split('static let builder = """')[1].split('"""')[0].trim();
const code=read("Starter").split('static let source = #"""')[1].split('"""#')[0].replace(/^    /gm,"").trim();
if(!code.includes("root")||!builder.includes("JavaScript")) throw Error("Check Swift plugin rules");
fs.writeFileSync("src/core/android-study/tool-assets.json", JSON.stringify({builder,code},null,2)+"\n");
