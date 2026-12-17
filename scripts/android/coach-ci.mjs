// GitHub builds are numbered off the last standalone release. Keep this
// calculation in sync with android/app/build.gradle.kts and verify the APK.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {shellFingerprint} from "./shell-fingerprint.mjs";
import base from "../../src/core/android-study/version.json" with {type: "json"};

export function coachBuild(run,mode,version=base.version) {
 if(!/^[1-9]\d{0,9}$/.test(run)||Number(run)>1_000_000_000)throw Error("Invalid workflow run number");
 if(!["preview","release"].includes(mode))throw Error("Expected preview or release");
 if(!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version))throw Error("Invalid Coach version");
 const [major,minor,patch]=version.split(".").map(Number);
 const code=major*1000000+minor*1000+patch+Number(run);
 if(code<=9010)throw Error("Coach version would downgrade an installed app");
 const preview=mode==="preview";
 return {
  version:version+"+"+run,code,packageId:"ai.learnharness.coach"+(preview?".preview":""),
  apk:"Coach-"+(preview?"Preview":"Study")+"-"+version+"-"+run+"-arm64.apk",
  task:preview?"assembleArm64Debug":"assembleArm64Release",
  source:preview?"arm64/debug/app-arm64-debug.apk":"arm64/release/app-arm64-release-unsigned.apk"
 };
}

export function verifyManifest(info,build) {
 const pkg=info.split("\n").find(s=>s.startsWith("package: "))??"";
 for(const entry of ["name='"+build.packageId+"'","versionCode='"+build.code+"'","versionName='"+build.version+"'"])
  if(!pkg.includes(entry))throw Error("Unexpected APK metadata. Expected "+entry);
 if(!/^native-code: 'arm64-v8a'\s*$/m.test(info))throw Error("Expected only ARM64");
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [command,mode,apk]=process.argv.slice(2);
 const build=coachBuild(process.env.GITHUB_RUN_NUMBER??"",mode);
 if(command==="env"){
  fs.appendFileSync(process.env.GITHUB_ENV,"NEXT_PUBLIC_COACH_VERSION="+build.version+"\nCOACH_APK="+build.apk+"\nCOACH_MODE="+mode+"\n");
  fs.appendFileSync(process.env.GITHUB_OUTPUT,"mode="+mode+"\napk="+build.apk+"\ncode="+build.code+"\n");
 }else if(command==="build"){
  const result=spawnSync("./gradlew",["--no-daemon","-PcoachStandalone","-PcoachUnsigned",
    "-PcoachBuild="+process.env.GITHUB_RUN_NUMBER,"-PlhShellFingerprint="+shellFingerprint(),
    ":app:testArm64DebugUnitTest",":app:"+build.task],{cwd:"android",stdio:"inherit"});
  if(result.status!==0)throw Error("Coach Gradle build failed");
  const input="android/app/build/outputs/apk/"+build.source;
  const meta=spawnSync("aapt",["dump","badging",input],{encoding:"utf8"});
  if(meta.status!==0)throw Error("Could not inspect APK");
  verifyManifest(meta.stdout,build);
  fs.mkdirSync("android/app/build/coach",{recursive:true});
  fs.copyFileSync(input,"android/app/build/coach/"+(mode==="preview"?build.apk:"unsigned.apk"));
 }else if(command==="verify"){
  const meta=spawnSync("aapt",["dump","badging",apk],{encoding:"utf8"});
  if(meta.status!==0)throw Error("Could not inspect APK");
  verifyManifest(meta.stdout,build);
 }else throw Error("Unknown CI step");
}
