import assert from "node:assert/strict";
import test from "node:test";
import {coachBuild, verifyManifest} from "../scripts/android/coach-ci.mjs";

test("Coach CI increments the install version without changing the desktop app",()=>{
 const preview=coachBuild("1","preview"), release=coachBuild("1","release");
 assert.ok(release.code>9010);
 assert.equal(release.code,preview.code);
 assert.equal(release.version,preview.version);
 assert.equal(release.packageId,"ai.learnharness.coach");
 assert.equal(preview.packageId,"ai.learnharness.coach.preview");
 assert.match(preview.apk,/^Coach-Preview-.*-arm64\.apk$/);
 assert.match(release.apk,/^Coach-Study-.*-arm64\.apk$/);
 assert.equal(coachBuild("2","release").code,release.code+1);
 assert.equal(coachBuild("2","release","0.10.0").code,10002);
 for(const n of ["0","", "x", "1; echo", "-1","2500000000"])assert.throws(()=>coachBuild(n,"preview"));
 assert.throws(()=>coachBuild("1","preview","0.8.0"));
 assert.throws(()=>coachBuild("1","unexpected"));
});

test("Reject a mismatched package, label version, install code or ABI before upload",()=>{
 const release=coachBuild("11","release");
 const info="package: name='ai.learnharness.coach' versionCode='"+release.code+"' versionName='"+release.version+"' platformBuildVersionName='15'\nnative-code: 'arm64-v8a'\n";
 verifyManifest(info,release);
 assert.throws(()=>verifyManifest(info,coachBuild("11","preview")));
 for(const swapped of [info.replace("coach","android"),info.replace(String(release.code),"8000"),
   info.replace(release.version,"0.8.0"),info.replace("arm64-v8a","x86_64")])
    assert.throws(()=>verifyManifest(swapped,release));
});
