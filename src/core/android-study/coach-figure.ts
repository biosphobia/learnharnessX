// One small data language and layout engine for the phone and the iPad.
// There is deliberately no general markup, script execution or URL handling.
import { compileFormula, sampleFormula } from "./graph-formula.ts";

type Point = [number, number];
type Mark =
 | {kind:"path"; points:Point[]; stroke:string; width:number; fill?:string; dashed?:boolean; closed?:boolean}
 | {kind:"circle"; x:number; y:number; r:number; fill:string; stroke:string; width:number}
 | {kind:"text"; x:number; y:number; text:string; size:number; color:string; align:"start"|"middle"|"end"; bold?:boolean};
export type Scene = { title:string; alt:string; width:number; height:number; items:Mark[] };

const colors = ["#69e2c7","#ffbd7f","#a1baff","#f198b8","#dec0fa"];
const ink = "#eaf5fa", muted = "#a7bfc9";
const bad = () => new Error("Unsupported figure");
const round = (n:number) => Math.round(n*100)/100;
const clamp = (n:number,a:number,b:number) => Math.max(a,Math.min(b,n));
function num(s:string) {
 if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s))throw bad();
 const n=Number(s);
 if(!Number.isFinite(n)||Math.abs(n)>1e7)throw bad();
 return n;
}
function ticks(a:number,b:number) {
 const raw=(b-a)/5, power=10**Math.floor(Math.log10(raw));
 const step=[1,2,2.5,5,10].find(n=>n>=raw/power)!*power;
 const out:number[]=[];
 for(let i=Math.ceil(a/step-1e-9); i<=Math.floor(b/step+1e-9)&&out.length<8; i++)
  out.push(Number((i*step).toPrecision(11)));
 return out;
}
const measure=(s:string,size:number)=>Array.from(s).reduce((w,c)=>w+size*(/[^\u0000-\u2fff]/u.test(c)?1.03:/[il. ,]/.test(c)?0.34:0.64),0);

// Clip to the visible y interval, keeping distinct paths on either side
// of a pole or an excursion offscreen. Never draw a line along an axis
// simply because the actual values were out of range.
function clip(points:Point[],lo:number,hi:number) {
 const result:Point[][]=[];
 let current:Point[]=[];
 for(let i=1;i<points.length;i++) {
  const [ax,ay]=points[i-1]!, [bx,by]=points[i]!;
  if(Math.min(ay,by)>hi||Math.max(ay,by)<lo||!Number.isFinite(by-ay))continue;
  const at=(x:number,y:number):Point=> {
   const y1=clamp(y,lo,hi);
   return [y1===y?x:ax+(bx-ax)*((y1-ay)/(by-ay)),y1];
  };
  if(!current.length || ay<lo || ay>hi) {
   current=[at(ax,ay)];
   result.push(current);
  }
  current.push(at(bx,by));
 }
 return result;
}

export function figure(body:string):Scene|null {
 try {
  if(body.length>2400||/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(body))return null;
  const lines=body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const header=/^(graph|diagram)\b[\s:|]*(.*)$/i.exec(lines.shift()??"");
  if(!header||!lines.length||lines.length>32)return null;
  const graph=header[1]!.toLowerCase()==="graph";
  const title=header[2]||(graph?"Graph":"Diagram");
  if(title.length>96)return null;
  let [xmin,xmax,ymin,ymax]:[number,number,number,number]=graph?[-5,5,-5,5]:[0,10,0,7];
  const commands=lines.map(line=>{
   const m=/^([a-z]+)\s+(.+)$/i.exec(line);
   if(!m)throw bad();
   const [args,label,...other]=m[2]!.split("|").map(t=>t.trim());
   if(!args||other.length||(label?.length??0)>42)throw bad();
   return {op:m[1]!.toLowerCase(),args,label:label??""};
  });
  const ranges=commands.filter(c=>c.op==="range");
  if(ranges.length>1)throw bad();
  if(ranges[0]){
   const v=ranges[0].args.replace(/−/g,"-").split(/[\s,]+/).map(num);
   if(v.length!==4)throw bad();
   [xmin,xmax,ymin,ymax]=v as [number,number,number,number];
  }
  const w=xmax-xmin,h=ymax-ymin;
  if(!(w>=1e-5&&h>=1e-5) || Math.max(Math.abs(xmin)/w,Math.abs(ymin)/h)>1e5)throw bad();
  const axes=commands.filter(c=>c.op==="axes");
  if(axes.length>1)throw bad();
  const showAxes=graph||axes.length>0;
  const xName=axes[0]?.args??"x",yName=axes[0]?.label||"y";
  if(xName.length>20||yName.length>20)throw bad();
  const width=360,left=showAxes?48:22, right=showAxes?334:338, top=showAxes?32:20, bottom=showAxes?224:240;
  const kw=(right-left)/w,kh=(bottom-top)/h;
  const sx=graph?kw:Math.min(kw,kh),sy=graph?kh:Math.min(kw,kh);
  const X=(x:number)=>round((left+right)/2+(x-(xmin+xmax)/2)*sx);
  const Y=(y:number)=>round((bottom+top)/2-(y-(ymin+ymax)/2)*sy);
  const project=([x,y]:Point):Point=>[X(x),Y(y)];
  const items:Mark[]=[], under:Mark[]=[], labels:Mark[]=[];
  const alt=[title], legends:{label:string;color:string}[]=[];
  const path=(points:Point[],stroke:string,width=2.2,fill="none",closed=false,dashed=false):Mark=>
   ({kind:"path",points,stroke,width,fill,closed,dashed});
  const text=(x:number,y:number,text:string,size:number,color:string,align:"start"|"middle"|"end"="middle",bold=false):Mark=>
    ({kind:"text",x:round(x),y:round(y),text,size,color,align,bold});
  const badge=(p:Point,label:string,color:string,fixed=false)=>{
   if(!label)return;
   const size=Math.min(15,190/measure(label,1));
   if(size<10)throw bad();
   const half=measure(label,size)/2+3;
   const occupied=labels.filter(m=>m.kind==="text");
   const [x,y]=p;
   const tries:Point[]=fixed?[p]:[[x+half+5,y-14],[x-half-5,y-14],[x+half+5,y+14],[x-half-5,y+14],[x,y-19],[x,y+19]];
   function score([cx,cy]:Point){
    let cost=0;
    if(cx-half<3||cx+half>width-3||cy<11||cy>bottom+10)cost+=100;
    for(const label of occupied)if(Math.abs(label.x-cx)<half+measure(label.text,label.size)/2 && Math.abs(label.y-cy)<20)cost+=30;
    for(const item of items){
     if(item.kind!=="path")continue;
     for(let i=1;i<item.points.length;i++){
      const [x1,y1]=item.points[i-1]!,[x2,y2]=item.points[i]!;
      const dx=(x2-x1)/half,dy=(y2-y1)/10;
      const t=clamp((((cx-x1)/half)*dx+((cy-y1)/10)*dy)/(dx*dx+dy*dy||1),0,1);
      if(Math.abs(cx-x1-t*(x2-x1))<half&&Math.abs(cy-y1-t*(y2-y1))<10){cost+=5;break;}
     }
    }
    return cost;
   }
   const best=tries.map(p=>({p,cost:score(p)})).sort((a,b)=>a.cost-b.cost)[0]!.p;
   labels.push(text(clamp(best[0],half+3,width-half-3),clamp(best[1],11,bottom+10),label,size,color,"middle",true));
  };
  if(showAxes){
   alt.push(xName+" from "+xmin+" to "+xmax+", "+yName+" from "+ymin+" to "+ymax);
   const tlabel=(v:number)=>{
    const s=String(v);
    if(s.length>8)throw bad();
    return s.replace(/^-/,"−");
   };
   for(const x of ticks(xmin,xmax)){
    const s=tlabel(x);
    under.push(path([[X(x),Y(ymin)],[X(x),Y(ymax)]],"#27414b",1));
    labels.push(text(X(x),Y(ymin)+15,s,Math.min(13,43/measure(s,1)),muted));
   }
   for(const y of ticks(ymin,ymax)){
    const s=tlabel(y);
    under.push(path([[X(xmin),Y(y)],[X(xmax),Y(y)]],"#27414b",1));
    labels.push(text(X(xmin)-8,Y(y),s,Math.min(13,38/measure(s,1)),muted,"end"));
   }
   const x0=X(clamp(0,xmin,xmax)),y0=Y(clamp(0,ymin,ymax));
   under.push(path([[X(xmin),y0],[X(xmax),y0]],"#6c8895",1.4),
    path([[x0,Y(ymin)],[x0,Y(ymax)]],"#6c8895",1.4));
   labels.push(text(left,12,yName,14,ink,"start",true),text(right,bottom+34,xName,14,ink,"end",true));
  }
  let plotCount=0, arrows=0, marks=0, shadeCount=0;
  let last:{fn:(x:number)=>number;color:string}|undefined;
  const inside=(x:number,y:number)=>x>=xmin&&x<=xmax&&y>=ymin&&y<=ymax;
  const pending:{at:Point;label:string;color:string;fixed?:boolean}[]=[];
  for(const {op,args,label} of commands) {
   if(op==="range"||op==="axes")continue;
   alt.push(op+" "+args+(label?", "+label:""));
   if(op==="plot"){
    if(++plotCount>4)throw bad();
    const expr=args.replace(/^y\s*=\s*/i,""),fn=compileFormula(expr);
    const color=colors[plotCount-1]!;
    const curves=sampleFormula(fn,xmin,xmax,ymin,ymax).flatMap(p=>clip(p,ymin,ymax));
    if(!curves.length||curves.length>80)throw bad();
    for(const curve of curves)items.push(path(curve.map(project),color,2.75));
    legends.push({label:label||"y = "+expr,color});
    last={fn,color};
    continue;
   }
   const a=args.replace(/−/g,"-").split(/[\s,]+/).map(num);
   if(op==="shade"){
    if(!last||++shadeCount>3||a.length!==2||a[0]!>=a[1]!||a[0]!<xmin||a[1]!>xmax||ymin>0||ymax<0)throw bad();
    const parts=sampleFormula(last.fn,a[0]!,a[1]!,ymin,ymax);
    if(parts.length!==1||parts[0]![0]![0]!==a[0]||parts[0]!.at(-1)![0]!==a[1]||parts[0]!.some(([,y])=>y<ymin||y>ymax))throw bad();
    under.push(path([[X(a[0]!),Y(0)],...parts[0]!.map(project),[X(a[1]!),Y(0)]],"none",0,last.color+"40",true));
    continue;
   }
   if(a.length<2||a.length>80)throw bad();
   const points:Point[]=[];
   for(let i=0;i+1<a.length;i+=2) {
    if(!inside(a[i]!,a[i+1]!))throw bad();
    points.push([X(a[i]!),Y(a[i+1]!)]);
   }
   const [x,y]=points[0]!, [u,v]=points[1]??points[0]!;
   let at:Point=[x,y], color=ink;
   switch(op) {
    case "text":
     if(a.length!==2||!label)throw bad();
     break;
    case "point":
     if(a.length!==2)throw bad();
     labels.push({kind:"circle",x,y,r:5,fill:"#ffffff",stroke:"#12242b",width:2});
     break;
    case "circle":{
     if(a.length!==3||a[2]!<=0)throw bad();
     const r=a[2]!;
     if(!inside(a[0]!-r,a[1]!-r)||!inside(a[0]!+r,a[1]!+r))throw bad();
     const ring=Array.from({length:96},(_,i):Point=>[round(x+r*sx*Math.cos(i*Math.PI/48)),round(y+r*sy*Math.sin(i*Math.PI/48))]);
     items.push(path(ring,colors[0]!,2,"#69e2c717",true));
     break;
    }
    case "box":
    case "poly":
    case "path":{
     if(a.length%2 || (op==="box"?a.length!==4:points.length<(op==="path"?2:3)))throw bad();
     const outline:Point[]=op==="box"?[[x,y],[u,y],[u,v],[x,v]]:points;
     const closed=op!=="path";
     items.push(path(outline,colors[0]!,2.25,closed?"#69e2c71c":"none",closed));
     at=[outline.reduce((n,p)=>n+p[0],0)/outline.length,outline.reduce((n,p)=>n+p[1],0)/outline.length];
     break;
    }
    case "line":
    case "dash":
    case "arrow":{
     if(a.length!==4||x===u&&y===v)throw bad();
     color=op==="arrow"?colors[arrows++%colors.length]!:op==="dash"?muted:"#cee5eb";
     at=[(x+u)/2,(y+v)/2];
     if(op==="arrow"){
      const length=Math.hypot(u-x,v-y),dx=(u-x)/length,dy=(v-y)/length,k=Math.min(11,length*0.4);
      items.push(path([[x,y],[u-dx*k*0.75,v-dy*k*0.75]],color,2.65),
       path([[u,v],[u-dx*k+dy*k*0.43,v-dy*k-dx*k*0.43],[u-dx*k-dy*k*0.43,v-dy*k+dx*k*0.43]],color,1,color,true));
      at=[u,v];
     }else items.push(path(points,color,op==="dash"?1.6:2.1,"none",false,op==="dash"));
     break;
    }
    default:throw bad();
   }
   marks++;
   pending.push({at,label,color,fixed:["text","box","poly","circle"].includes(op)});
  }
  if(!marks&&!plotCount)return null;
  for(const p of pending)badge(p.at,p.label,p.color,p.fixed);
  let height=showAxes?bottom+49:bottom+20;
  let pos=14;
  for(const {label,color} of legends){
   const size=Math.min(14,290/measure(label,1));
   if(size<10)return null;
   const space=measure(label,size)+51;
   if(pos+space>width&&pos>14){pos=14;height+=24;}
   labels.push(path([[pos,height+7],[pos+19,height+7]],color,3),text(pos+27,height+7,label,size,ink,"start"));
   pos+=space;
  }
  if(legends.length)height+=27;
  return {title,alt:alt.join(". "),width,height,items:[...under,...items,...labels]};
 }catch{return null;}
}

// JavaScriptCore receives the raw block as a value, never as source.
export function drawCoachFigure(body:string) {return JSON.stringify(figure(body));}
