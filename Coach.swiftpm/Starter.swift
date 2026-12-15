import Foundation
enum Starter {
    static let vector = StudyPlugin(id:UUID(uuidString:"BFC103C9-1F9A-4472-A412-94CBD4118729")!,current:PluginVersion(title:"Vector studio",summary:"Rotate a 3D vector and edit x, y and z to explore magnitude and projection.",code:source,prompt:"3D vector explorer"))
    static let source = #"""
    root.innerHTML = `
    <h2>Vector studio</h2><p>If z doubles, does the length double too?</p>
    <canvas style="width:100%;touch-action:none;background:#0b171d;border-radius:14px" width="760" height="540" aria-label="Rotate vector by dragging"></canvas>
    <small>Drag to rotate · dashed line shows the xy projection</small>
    <h3 id="length"></h3><div id="sliders"></div><p id="why"></p><button id="reset">Reset</button>`;
    const $=s=>root.querySelector(s), c=$('canvas'), ctx=c.getContext('2d');
    const names=['x','y','z'], colors=['#ff9d8f','#69efd1','#7faaff'];
    let yaw=.6,pitch=.45,drag=null;
    const sliders=names.map((n,i)=>{
      const row=document.createElement('label');
      row.style.cssText='display:flex;align-items:center;gap:10px;min-height:44px;color:'+colors[i];
      row.innerHTML=n+' <input style="flex:1" type="range" min="-5" max="5" value="'+[3,4,2][i]+'"><output></output>';
      $('#sliders').append(row); const input=row.querySelector('input');input.oninput=draw;return input;
    });
    function project([x,y,z]){
      const a=x*Math.cos(yaw)-y*Math.sin(yaw),b=x*Math.sin(yaw)+y*Math.cos(yaw);
      return [380+28*a,270-28*(z*Math.cos(pitch)+b*Math.sin(pitch))];
    }
    function draw(){
      const v=sliders.map(s=>{s.nextElementSibling.value=s.value;return +s.value});
      const [x,y,z]=v, O=[0,0,0],P=[x,y,0];
      ctx.clearRect(0,0,760,540);
      function line(a,b,color,width=2){
        ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;
        ctx.moveTo(...project(a));ctx.lineTo(...project(b));ctx.stroke();
      }
      for(let i=-5;i<=5;i++){line([-5,i,0],[5,i,0],'#20333b');line([i,-5,0],[i,5,0],'#20333b')}
      names.forEach((n,i)=>{let p=[0,0,0];p[i]=6;line(O,p,colors[i],4);ctx.fillStyle=colors[i];ctx.font='bold 28px system-ui';ctx.fillText(n,...project(p))});
      ctx.setLineDash([9,8]);line(O,P,'#ffda84',4);line(P,v,'#ffda84',4);ctx.setLineDash([]);
      line(O,v,'white',6);ctx.fillStyle='#69efd1';ctx.beginPath();ctx.arc(...project(v),10,0,Math.PI*2);ctx.fill();
      $('#length').textContent='|v| = √('+x*x+' + '+y*y+' + '+z*z+') = '+Math.hypot(...v).toFixed(2);
      $('#why').textContent='The floor projection has length '+Math.hypot(x,y).toFixed(2)+'. It forms a right triangle with the vertical leg of length '+Math.abs(z)+'. '+(x||y?'Doubling z leaves the floor leg unchanged.':z?'Here the length is just |z|.':'The zero vector has no direction.');
    }
    c.onpointerdown=e=>{drag=[e.clientX,e.clientY,yaw,pitch];c.setPointerCapture(e.pointerId)};
    c.onpointermove=e=>{if(!drag)return;yaw=drag[2]+(e.clientX-drag[0])*.014;pitch=Math.max(-1.5,Math.min(1.5,drag[3]+(e.clientY-drag[1])*.014));draw()};
    c.onpointerup=c.onpointercancel=()=>drag=null;
    $('#reset').onclick=()=>{sliders.forEach((s,i)=>s.value=[3,4,2][i]);yaw=.6;pitch=.45;draw()};draw();
    """#
}
