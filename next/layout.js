/* Reuses the existing beta rectangle-clipping calculation. Units: mm. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.Layout=factory();})(globalThis,function(){
'use strict';
function clipPolygonToRect(polyPts, rx0, ry0, rx1, ry1) {
  let output = polyPts;
  const edges = [
    { inside: (p) => p.x >= rx0, intersect: (a,b) => intersectWithVertical(a,b,rx0) },
    { inside: (p) => p.x <= rx1, intersect: (a,b) => intersectWithVertical(a,b,rx1) },
    { inside: (p) => p.y >= ry0, intersect: (a,b) => intersectWithHorizontal(a,b,ry0) },
    { inside: (p) => p.y <= ry1, intersect: (a,b) => intersectWithHorizontal(a,b,ry1) },
  ];

  for (const edge of edges) {
    const input = output;
    output = [];
    if (!input || input.length === 0) break;
    let S = input[input.length - 1];
    for (const E of input) {
      const Ein = edge.inside(E);
      const Sin = edge.inside(S);
      if (Ein) {
        if (!Sin) output.push(edge.intersect(S, E));
        output.push(E);
      } else if (Sin) {
        output.push(edge.intersect(S, E));
      }
      S = E;
    }
  }
  return output;

  function intersectWithVertical(a,b,x){
    const dx=b.x-a.x;
    if (Math.abs(dx)<1e-9) return {x,y:a.y};
    const t=(x-a.x)/dx;
    return {x,y:a.y+(b.y-a.y)*t};
  }

  function intersectWithHorizontal(a,b,y){
    const dy=b.y-a.y;
    if (Math.abs(dy)<1e-9) return {x:a.x,y};
    const t=(y-a.y)/dy;
    return {x:a.x+(b.x-a.x)*t,y};
  }
}


const area=p=>Math.abs(p.reduce((a,v,i)=>{const n=p[(i+1)%p.length];return a+v.x*n.y-n.x*v.y;},0))/2;
const bounds=p=>({x0:Math.min(...p.map(v=>v.x)),x1:Math.max(...p.map(v=>v.x)),y0:Math.min(...p.map(v=>v.y)),y1:Math.max(...p.map(v=>v.y))});
const rotate=(p,a)=>({x:p.x*Math.cos(a)-p.y*Math.sin(a),y:p.x*Math.sin(a)+p.y*Math.cos(a)});
function direction(p){let x=0,y=0,total=0; p.forEach((v,i)=>{const n=p[(i+1)%p.length],l=Math.hypot(n.x-v.x,n.y-v.y),a=Math.atan2(n.y-v.y,n.x-v.x); x+=l*Math.cos(4*a);y+=l*Math.sin(4*a);total+=l;});return {angle:Math.atan2(y,x)/4,confidence:total?Math.hypot(x,y)/total:0};}
function score(poly,holes,w,h,ox,oy,details=false,parts=null){
 const b=bounds(poly), startX=Math.floor((b.x0-ox)/w),endX=Math.ceil((b.x1-ox)/w),startY=Math.floor((b.y0-oy)/h),endY=Math.ceil((b.y1-oy)/h);
 if((endX-startX)*(endY-startY)>12000)throw Error('細かすぎる割付です。入力した長さと床材サイズを確認してください。');
 let count=0,cut=0,narrow=0,min=Infinity,cells=[];
 for(let iy=startY;iy<endY;iy++)for(let ix=startX;ix<endX;ix++){
  const x=ix*w+ox,y=iy*h+oy,p=clipPolygonToRect(poly,x,y,x+w,y+h);
  const used=parts?parts.reduce((sum,part)=>sum+area(clipPolygonToRect(part.poly,x,y,x+w,y+h))-part.holes.reduce((v,r)=>v+area(clipPolygonToRect(r,x,y,x+w,y+h)),0),0):area(p)-holes.reduce((a,r)=>a+area(clipPolygonToRect(r,x,y,x+w,y+h)),0);
  if(used<1e-5)continue;count++;const partial=used<w*h-1e-4;
  let thin=false;if(partial){cut++;const occupied=parts?parts.flatMap(part=>clipPolygonToRect(part.poly,x,y,x+w,y+h)):p;const bb=bounds(occupied),span=Math.min(bb.x1-bb.x0,bb.y1-bb.y0);min=Math.min(min,span);thin=span<50;if(thin)narrow++;}
  if(details)cells.push({x,y,partial,thin});
 }
 return {ox,oy,count,cut,narrow,min:Number.isFinite(min)?min:null,cells};
}
async function variants(poly,holes,w,h,anchor,progress=()=>{},parts=null){
 if(![w,h].every(v=>Number.isFinite(v)&&v>=10&&v<=5000)||poly.length<3||!(parts?parts.some(p=>area(p.poly)>0):area(poly)))throw Error('床材サイズと施工範囲を確認してください。');
 const b=bounds(poly),cx=(b.x0+b.x1)/2,cy=(b.y0+b.y1)/2;
 const work=(Math.ceil((b.x1-b.x0)/w)+2)*(Math.ceil((b.y1-b.y0)/h)+2)*(poly.length+holes.reduce((n,p)=>n+p.length,0))*64;if(work>60000000)throw Error('この範囲は計算量が多いため、範囲を小さく分けてください。');
 const centered=[];for(const dx of [0,w/2])for(const dy of [0,h/2])centered.push(score(poly,holes,w,h,cx+dx,cy+dy,false,parts));
 centered.sort((a,b)=>a.narrow-b.narrow||(b.min??Infinity)-(a.min??Infinity)||a.count-b.count);const balanced=centered[0];
 let best=balanced;
 for(let i=0;i<8;i++){for(let j=0;j<8;j++){const c=score(poly,holes,w,h,b.x0+i*w/8,b.y0+j*h/8,false,parts);if(c.count<best.count||c.count===best.count&&(c.narrow<best.narrow||c.narrow===best.narrow&&c.cut<best.cut))best=c;}progress((i+1)/8);await new Promise(r=>setTimeout(r,0));}
 const aligned=score(poly,holes,w,h,anchor?.x??b.x0,anchor?.y??b.y0,false,parts);
 const choices=[{...balanced,title:'バランス',description:'外接範囲の中心を基準に、両端をそろえる案'},{...best,title:'枚数を抑える',description:'探索した位置の中で、使用枚数が少ない案'},{...aligned,title:anchor?'指定位置に合わせる':'壁際からそろえる',description:anchor?'指定した位置に目地の交点を合わせる案':'左上の外接位置に目地を合わせる案。入口は指定できます'}];
 const distinct=[];for(const c of choices){const same=distinct.find(v=>Math.abs(Math.sin(Math.PI*(v.ox-c.ox)/w))<1e-6&&Math.abs(Math.sin(Math.PI*(v.oy-c.oy)/h))<1e-6);if(same){same.also=(same.also||[]).concat(c.title);}else distinct.push({...c,...score(poly,holes,w,h,c.ox,c.oy,true,parts)});}return distinct;
}
// Measure to the first boundary along the layout axes, including excluded holes.
function wallDistances(point,poly,holes=[]){
 const eps=1e-7, rings=[poly,...holes];
 function inside(p,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[i],b=ring[j];if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)yes=!yes;
 }return yes;}
 for(const ring of rings)for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
  const t=len?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/len)):0;
  if(Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy)<eps)return null;
 }
 if(!inside(point,poly)||holes.some(h=>inside(point,h)))return null;
 const result={};
 for(const [name,axis,sign] of [['left','x',-1],['right','x',1],['up','y',-1],['down','y',1]]){
  const other=axis==='x'?'y':'x';let distance=Infinity;
  for(const ring of rings)for(let i=0;i<ring.length;i++){
   const a=ring[i],b=ring[(i+1)%ring.length],delta=b[other]-a[other];
   if(Math.abs(delta)<eps){if(Math.abs(a[other]-point[other])<eps)for(const v of [a,b]){const d=(v[axis]-point[axis])*sign;if(d>=-eps)distance=Math.min(distance,Math.max(0,d));}continue;}
   const t=(point[other]-a[other])/delta;if(t < -eps || t > 1+eps)continue;
   const d=(a[axis]+t*(b[axis]-a[axis])-point[axis])*sign;
   if(d>=-eps)distance=Math.min(distance,Math.max(0,d));
  }
  if(!Number.isFinite(distance))return null;
  result[name]={distance,end:{...point,[axis]:point[axis]+sign*distance}};
 }
 return result;
}
function regionsOverlap(a,b){
 const aa=bounds(a.poly),bb=bounds(b.poly);if(aa.x1<=bb.x0||bb.x1<=aa.x0||aa.y1<=bb.y0||bb.y1<=aa.y0)return false;
 const interior=(p,r)=>Boolean(wallDistances(p,r.poly,r.holes));
 for(const [one,two] of [[a,b],[b,a]])for(let i=0;i<one.poly.length;i++){
  const p=one.poly[i],q=one.poly[(i+1)%one.poly.length];if(interior(p,two)||interior({x:(p.x+q.x)/2,y:(p.y+q.y)/2},two))return true;
 }
 const cross=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
 for(let i=0;i<a.poly.length;i++)for(let j=0;j<b.poly.length;j++){
  const p=a.poly[i],q=a.poly[(i+1)%a.poly.length],r=b.poly[j],t=b.poly[(j+1)%b.poly.length];
  if(cross(p,q,r)*cross(p,q,t)<-1e-8&&cross(r,t,p)*cross(r,t,q)<-1e-8)return true;
 }
 // Coincident boundaries are treated conservatively as overlapping.
 return a.poly.every(p=>b.poly.some(q=>Math.hypot(p.x-q.x,p.y-q.y)<1e-7));
}
function snapIntersection(point,plan,model){
 const wallsAt=p=>(model.parts||[{poly:model.poly,holes:model.holes}]).map(part=>wallDistances(p,part.poly,part.holes)).find(Boolean);
 if(!wallsAt(point))return null;
 const ix=Math.round((point.x-plan.ox)/model.w),iy=Math.round((point.y-plan.oy)/model.h);
 let best=null;
 for(let x=ix-1;x<=ix+1;x++)for(let y=iy-1;y<=iy+1;y++){
  const p={x:plan.ox+x*model.w,y:plan.oy+y*model.h},distance=Math.hypot(p.x-point.x,p.y-point.y);
  if(distance>Math.hypot(model.w,model.h)||best&&distance>=best.distance)continue;
  const walls=wallsAt(p);if(walls)best={point:p,distances:walls,distance,requested:{...point}};
 }
 return best;
}
return {area,bounds,rotate,direction,score,variants,wallDistances,snapIntersection,regionsOverlap,clip:clipPolygonToRect};
});
