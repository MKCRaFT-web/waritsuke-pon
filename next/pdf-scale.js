/* Conservative vector-PDF dimension matching. Does not infer from printed page scale. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PdfScale=factory();})(globalThis,function(){
'use strict';
function consensus(matches){
 const groups=matches.map(seed=>matches.filter(m=>Math.abs(m.ratio/seed.ratio-1)<.02));
 groups.sort((a,b)=>new Set(b.map(m=>m.value)).size-new Set(a.map(m=>m.value)).size);
 const g=groups[0]||[],unique=[...new Set(g.map(m=>m.value))];
 if(g.length<3||unique.length<2||Math.max(...unique)/Math.min(...unique)<1.25)return null;
 const values=g.map(m=>m.ratio).sort((a,b)=>a-b),ratio=values[Math.floor(values.length/2)];
 const competing=groups.find(a=>a.length>=3&&new Set(a.map(m=>m.value)).size>=2&&Math.abs(a[0].ratio/ratio-1)>.05);
 if(competing)return null;
 return {ratio,evidence:g};
}
async function analyze(page,viewport,pdfjs){
 const OPS=pdfjs.OPS,util=pdfjs.Util,op=await page.getOperatorList(),lines=[];
 let matrix=[1,0,0,1,0,0],stack=[],pen=null;
 const point=(x,y)=>{const p=util.applyTransform([x,y],util.transform(viewport.transform,matrix));return{x:p[0],y:p[1]};};
 const add=(a,b)=>{if(a&&b&&Math.hypot(b.x-a.x,b.y-a.y)>8)lines.push({a,b});};
 for(let i=0;i<op.fnArray.length;i++){
  const fn=op.fnArray[i],args=op.argsArray[i];
  if(fn===OPS.save)stack.push(matrix.slice());else if(fn===OPS.restore)matrix=stack.pop()||[1,0,0,1,0,0];else if(fn===OPS.transform)matrix=util.transform(matrix,args);
  else if(fn===OPS.constructPath){const [commands,coords]=args;let n=0,start=null;
   for(const cmd of commands){if(cmd===OPS.moveTo){pen=point(coords[n++],coords[n++]);start=pen;}else if(cmd===OPS.lineTo){const b=point(coords[n++],coords[n++]);add(pen,b);pen=b;}else if(cmd===OPS.rectangle){const x=coords[n++],y=coords[n++],w=coords[n++],h=coords[n++],p=[point(x,y),point(x+w,y),point(x+w,y+h),point(x,y+h)];p.forEach((a,j)=>add(a,p[(j+1)%4]));pen=p[0];start=pen;}else if(cmd===OPS.closePath){add(pen,start);pen=start;}else if(cmd===OPS.curveTo){n+=6;pen=point(coords[n-2],coords[n-1]);}else if(cmd===OPS.curveTo2||cmd===OPS.curveTo3){n+=4;pen=point(coords[n-2],coords[n-1]);}}
  }
 }
 if(lines.length>30000)return null;
 const content=await page.getTextContent(),matches=[];
 for(const item of content.items){const s=item.str?.trim().replace(/,/g,'');if(!/^\d{3,6}(\.\d+)?$/.test(s))continue;const value=Number(s);if(value<100||value>100000)continue;
  const tr=util.transform(viewport.transform,item.transform),h=Math.hypot(tr[2],tr[3]),theta=Math.atan2(tr[1],tr[0]),dx=Math.cos(theta),dy=Math.sin(theta),center={x:tr[4]+dx*item.width*viewport.scale/2,y:tr[5]+dy*item.width*viewport.scale/2};
  const candidates=[];
  for(const line of lines){const vx=line.b.x-line.a.x,vy=line.b.y-line.a.y,len=Math.hypot(vx,vy);if(len<item.width*viewport.scale*1.3||Math.abs((vx*dy-vy*dx)/len)>.08)continue;
   const mid={x:(line.a.x+line.b.x)/2,y:(line.a.y+line.b.y)/2},along=Math.abs((center.x-mid.x)*dx+(center.y-mid.y)*dy),across=Math.abs((center.x-mid.x)*dy-(center.y-mid.y)*dx);
   if(along>Math.max(h*2,len*.06)||across>h*5||across<h*.1)continue;
   // Both endpoints must meet an independent cross/tick line.
   const tick=p=>lines.some(other=>{if(other===line)return false;const ax=other.b.x-other.a.x,ay=other.b.y-other.a.y,ll=Math.hypot(ax,ay);if(Math.abs((ax*vy-ay*vx)/(ll*len))<.5)return false;const t=((p.x-other.a.x)*ax+(p.y-other.a.y)*ay)/(ll*ll);if(t<-.1||t>1.1)return false;return Math.hypot(p.x-other.a.x-Math.max(0,Math.min(1,t))*ax,p.y-other.a.y-Math.max(0,Math.min(1,t))*ay)<Math.max(2,h*.3);});
   if(!tick(line.a)||!tick(line.b))continue;candidates.push({value,ratio:value/len,line,distance:along+across});
  }
  candidates.sort((a,b)=>a.distance-b.distance);if(candidates.length&&!(candidates[1]&&candidates[1].distance<candidates[0].distance+Math.max(2,h*.4)&&Math.abs(candidates[1].ratio/candidates[0].ratio-1)>.02))matches.push(candidates[0]);
 }
 return consensus(matches);
}
return {analyze,consensus};
});
