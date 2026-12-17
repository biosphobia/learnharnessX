import assert from "node:assert/strict";
import {test} from "node:test";
import {compileFormula, sampleFormula} from "../src/core/android-study/graph-formula.ts";

test("graph formula precedence, signed exponents, aliases and implicit products",()=>{
	for (const [input,x,expected] of [
		["-x^2+3x-2", 4,-6], ["2^3^2",0,512], ["-2^-2",0,-.25],
		["2(x+1)(x−1)",3,16], ["x(x-1)",4,12], ["x²+x³",2,12],
		["2πx ÷ pi",3,6], [".5×x+1e-3",2,1.001],
		["sin(pi/2)+cos(0)+tan(π/4)",0,3], ["sin(x)cos(x)",Math.PI/4,.5],
		["acos(0)+asin(1)+atan(1)",0,1.25*Math.PI], ["ln(e)+log(10)+log10(100)",0,4],
		["abs(-3)+sqrt(9)-floor(2.3) + ceil(-1.2)",1,3], ["exp(0)",0,1],
	] as const) assert.ok(Math.abs(compileFormula(input)(x)-expected)<1e-10,input);
});

test("reject unsupported expressions, malformed numbers, executable text and excessive nesting",()=>{
	for (const bad of ["","sin x","sqrt()","sqrt(2","x!","x=y","1..2","2 3","x^","x,3","x)","x2",
		"ln(-1);alert(2)","constructor(1)","toString(1)","x.call(1)","Math.sin(x)","1e999","2**3","a",
		"(-".repeat(50)+"x"+")".repeat(50), " ".repeat(260)+"x"]) assert.throws(()=>compileFormula(bad),bad);
	for (const bad of ["1/x", "sqrt(-1)", "ln(x)", "(1/x)^0", "exp(ln(x))","tan(pi/2)", "10^999"]) {
		assert.ok(Number.isNaN(compileFormula(bad)(0)),bad);
	}
});

test("continuous curves retain their coordinates, with steep lines left for clipping",()=>{
	for (const f of ["x^2","sin(x)","1000000x","sqrt(x)","exp(x)"]) {
		const fn=compileFormula(f);
		const paths=sampleFormula(fn,-3,3,-6,6);
		assert.equal(paths.length,1,f);
		assert.equal(paths[0]![0]![0],f==="sqrt(x)"?0:-3);
		assert.equal(paths[0]!.at(-1)![0],3);
		for(const [x,y] of paths[0]!) assert.equal(y,fn(x));
	}
});

test("break at excluded domain, off-grid poles, steep jumps and removable holes",()=>{
	for (const [input,pole] of [
		["1/x",0], ["1/(x-0.123)",0.123], ["1/(x+1)^2",-1], ["tan(x)",Math.PI/2],
		["(x-1)/(x-1)",1], ["abs(x-.1)/(x-.1)",.1], ["floor(x)",1], ["ceil(x)",-1],
	] as const) {
		const paths=sampleFormula(compileFormula(input),-2,2,-4,4);
		assert.ok(paths.length>=2,input);
		for(const path of paths) {
			assert.ok(path.length>=2 && path.flat().every(Number.isFinite));
			assert.ok(path[0]![0]>=pole || path.at(-1)![0]<=pole,input);
		}
	}
	assert.deepEqual(sampleFormula(compileFormula("sqrt(x)"),-4,-1,-1,4),[]);
});

test("logarithms and roots approach the correct domain edges",()=>{
	const log=sampleFormula(compileFormula("ln(x)"),-2,2,-8,4);
	assert.ok(log[0]![0]![1]<-8);
	const root=sampleFormula(compileFormula("sqrt(x-1)"),-4,4,-2,5);
	assert.ok(root[0]![0]![0]>=1 && root[0]![0]![1]<0.01);
});

test("restrain work even for highly oscillatory input",()=>{
	let count=0;
	sampleFormula(x=>{ count++; return Math.sin(1e8*x); },-2.01,3,-.2,.2);
	assert.ok(count<=1202);
	assert.throws(()=>sampleFormula(x=>x,1,1,0,2));
});
