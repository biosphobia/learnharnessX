// Shared by the phone and JavaScriptCore. Parse a small expression language;
// model-supplied text never becomes executable JavaScript.
type Scalar = (x:number) => number;
type GraphPoint = [number,number];

const graphFunctions = new Map<string,Scalar>([
	["sqrt",Math.sqrt], ["abs",Math.abs], ["sin",Math.sin], ["cos",Math.cos],
	["tan",x=>Math.abs(Math.cos(x)) < 1e-14 ? NaN : Math.tan(x)],
	["asin",Math.asin], ["acos",Math.acos], ["atan",Math.atan],
	["exp",Math.exp], ["ln",Math.log], ["log",Math.log10], ["log10",Math.log10],
	["floor",Math.floor], ["ceil",Math.ceil],
]);

export function compileFormula(input:string):Scalar {
	const invalid = () => new Error("Use a short expression in x, with parentheses around function arguments.");
	if (typeof input !== "string" || input.length > 256) throw invalid();
	const source = input.toLowerCase().replace(/−/g,"-").replace(/[×·⋅]/g,"*").replace(/÷/g,"/")
		.replace(/π/g," pi ").replace(/²/g,"^2").replace(/³/g,"^3");
	const token = /\s+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]+\d*|[()+*/^-]/y;
	const tokens:string[] = [];
	while (token.lastIndex < source.length) {
		const match = token.exec(source);
		if (!match || tokens.length >= 96) throw invalid();
		if (match[0].trim()) tokens.push(match[0]);
	}

	let i=0;
	function take(s:string) {
		if (tokens[i] !== s) return false;
		i++;
		return true;
	}
	// Propagate undefined intermediate values, even through operations such
	// as (1/x)^0 and exp(ln(x)) which can otherwise fill holes at x=0.
	function unary(fn:Scalar, value:Scalar):Scalar {
		return x => {
			const n=value(x);
			return Number.isFinite(n) ? fn(n) : NaN;
		};
	}
	function binary(a:Scalar, op:string, b:Scalar):Scalar {
		return x => {
			const left=a(x), right=b(x);
			if (!Number.isFinite(left) || !Number.isFinite(right)) return NaN;
			switch(op) {
				case "+": return left+right;
				case "-": return left-right;
				case "*": return left*right;
				case "/": return left/right;
				default: return Math.pow(left,right);
			}
		};
	}
	function grouped():Scalar {
		if (!take("(")) throw invalid();
		const value = sum();
		if (!take(")")) throw invalid();
		return value;
	}
	function atom():Scalar {
		if (tokens[i] === "(") return grouped();
		const name=tokens[i++];
		if (!name) throw invalid();
		if (name === "x") return x=>x;
		if (name === "pi") return ()=>Math.PI;
		if (name === "e") return ()=>Math.E;
		const fn = graphFunctions.get(name);
		if (fn) return unary(fn,grouped());
		const n = Number(name);
		if (!Number.isFinite(n)) throw invalid();
		return ()=>n;
	}
	function signed():Scalar {
		if (take("-")) return unary(n=>-n,signed());
		if (take("+")) return signed();
		const base=atom();
		// Powers group rightward and bind more tightly than a leading minus.
		return take("^") ? binary(base,"^",signed()) : base;
	}
	function product():Scalar {
		let value=signed();
		while (i<tokens.length) {
			const next=tokens[i]!;
			if (next==="*" || next==="/") i++;
			else if (!/^[a-z(]/.test(next)) break;
			value=binary(value,next==="/" ? "/" : "*",signed());
		}
		return value;
	}
	function sum():Scalar {
		let value=product();
		while (tokens[i]==="+" || tokens[i]==="-") value=binary(value,tokens[i++]!,product());
		return value;
	}
	const fn=sum();
	if (i !== tokens.length) throw invalid();
	return x => {
		const y=fn(x);
		return Number.isFinite(y) ? y : NaN;
	};
}

// Return points in graph coordinates, before clipping. A steep straight
// line is legitimate. Probe curved or abrupt steps before joining them
// so a pole doesn't look like a line spanning the whole plot.
export function sampleFormula(fn:Scalar, xMin:number, xMax:number, yMin:number, yMax:number):GraphPoint[][] {
	const width=xMax-xMin, height=yMax-yMin;
	if (![width,height].every(n=>Number.isFinite(n) && n>0)) throw new Error("Invalid plot range.");
	const points:GraphPoint[]=[];
	const paths:GraphPoint[][]=[];
	let current:GraphPoint[]=[];
	function end() {
		if (current.length>1) paths.push(current);
		current=[];
	}
	const steps=300;
	let budget=900;
	function sample(x:number) {
		const b:GraphPoint=[x,fn(x)], a=points[points.length-1];
		// Approach domain boundaries from inside. Otherwise logarithms end
		// abruptly at the first grid point instead of reaching the plot edge.
		if (a && Number.isFinite(a[1])!==Number.isFinite(b[1])) {
			let good=Number.isFinite(a[1]) ? a : b;
			let bad=good===a ? b : a;
			for (let i=0;i<12 && budget>0;i++) {
				const mid=good[0]+(bad[0]-good[0])/2;
				if (mid===good[0] || mid===bad[0]) break;
				const point:GraphPoint=[mid,fn(mid)];
				budget--;
				if (Number.isFinite(point[1])) good=point;
				else bad=point;
			}
			if (good!==a && good!==b) points.push(good);
		}
		points.push(b);
	}
	for (let i=0;i<=steps;i++) {
		const x=i===steps ? xMax : xMin+width*(i/steps);
		// Sample the origin exactly even on an asymmetric interval.
		if (x>0 && points.length && points[points.length-1]![0]<0) sample(0);
		sample(x);
	}
	function join(a:GraphPoint,b:GraphPoint,depth:number,step=false) {
		const dy=Math.abs(b[1]-a[1]);
		if (depth===0 || budget<=0 || !Number.isFinite(dy)) {
			if (!step && dy<height/1000) { current.push(b); return; }
			end();
			current.push(b);
			return;
		}
		const x=a[0]+(b[0]-a[0])/2;
		const m:GraphPoint=[x,fn(x)];
		budget--;
		const bend=Math.abs(m[1]-(a[1]+b[1])/2);
		if (!Number.isFinite(bend)) {
			end();
			current.push(b);
		} else if (bend<=dy*0.12 || (bend<dy/2 && dy<height/1000)) {
			current.push(b);
		} else {
			if (m[1]===a[1]) current.push(m);
			else join(a,m,depth-1,m[1]===b[1]);
			if (m[1]===b[1]) current.push(b);
			else join(m,b,depth-1,m[1]===a[1]);
		}
	}
	for (let i=0;i<points.length;i++) {
		const b=points[i]!;
		if (!Number.isFinite(b[1])) { end(); continue; }
		const a=current[current.length-1];
		if (!a) { current.push(b); continue; }
		const dy=Math.abs(b[1]-a[1]);
		const before=Math.abs(a[1]-(points[i-2]?.[1] ?? a[1]));
		const after=Math.abs((points[i+1]?.[1] ?? b[1])-b[1]);
		if (dy>height/15 || dy>2*Math.max(before,after)) join(a,b,10);
		else current.push(b);
	}
	end();
	return paths;
}
