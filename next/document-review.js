/* Extractive, source-linked review. No semantic AI or image OCR is implied. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.DocumentReview=factory();})(globalThis,function(){
'use strict';
const materialPattern=/長尺(?:シート)?|塩ビタイル|ビニル(?:床)?タイル|タイルカーペット|フローリング|巾木|幅木|床仕上|既存(?:残し|のまま|利用)|施工(?:範囲|対象|外)|貼替|張替|撤去|新設|除外|別途|品番|仕上表|TS[-－ ]?\d{3,}|W[-－ ]?\d{2,}/i;
function facts(text){const normalized=text.normalize('NFKC'),kinds=[];if(/長尺(?:シート)?/.test(normalized))kinds.push('sheet');if(/塩ビタイル|ビニル(?:床)?タイル|タイルカーペット/.test(normalized))kinds.push('tile');if(/巾木|幅木/.test(normalized))kinds.push('skirting');return {kinds,excluded:/既存(?:残し|のまま|利用)|施工(?:対象)?外|施工しない|除外|別途工事/.test(normalized),uncertain:/未定|要確認|要相談|現場確認|別途/.test(normalized)};}
function rows(items){const result=[];for(const item of items.filter(i=>i.text.trim()).sort((a,b)=>a.y-b.y||a.x-b.x)){let row=result.find(r=>Math.abs(r.y-item.y)<Math.max(3,item.h*.45));if(!row){row={y:item.y,items:[]};result.push(row);}row.items.push(item);}return result.flatMap(row=>{const groups=[];for(const item of row.items.sort((a,b)=>a.x-b.x)){let g=groups.at(-1);if(!g||item.x-g.end>Math.max(90,item.h*8)){g={items:[],end:item.x};groups.push(g);}g.items.push(item);g.end=item.x+item.w;}return groups.map(g=>({text:g.items.map(i=>i.text).join(' '),items:g.items}));});}
function summarize(items,source,page){return rows(items).filter(r=>materialPattern.test(r.text.normalize('NFKC'))).map(r=>({text:r.text,source,page,...facts(r.text),positions:r.items.map(i=>({x:i.x,y:i.y,w:i.w,h:i.h}))}));}
function inside(p,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)yes=!yes;}return yes;}
function associate(region,items){const local=items.filter(i=>inside({x:i.x+i.w/2,y:i.y-i.h/2},region.polygon)&&!region.holes.some(h=>inside({x:i.x+i.w/2,y:i.y-i.h/2},h)));const relevant=local.filter(i=>materialPattern.test(i.text.normalize('NFKC')));const parsed=facts(relevant.map(i=>i.text).join(' '));const names=local.map(i=>i.text.trim()).filter(s=>/室|廊下|玄関|受付|待合|便所|トイレ|倉庫|厨房|施術|スペース|バックヤード/.test(s)&&s.length<35);return {...parsed,name:names.slice(0,2).join(' / '),evidence:relevant.map(i=>i.text),needsReview:parsed.uncertain||parsed.kinds.length!==1||parsed.excluded};}
function assessScope(region,items,width,height){
 const xs=region.polygon.map(p=>p.x),ys=region.polygon.map(p=>p.y),b={x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)};
 const local=items.filter(t=>t.x+t.w/2>=b.x0-12&&t.x+t.w/2<=b.x1+12&&t.y-t.h/2>=b.y0-12&&t.y-t.h/2<=b.y1+12).map(t=>t.text).join(' ').normalize('NFKC');
 const evidence=associate(region,items),rectangle=region.polygon.length===4,ratio=region.count/(width*height);
 const explicit=/凡例|仕様書|仕様表|仕上表|仕上げ表|特記仕様|材料表|記号一覧|品番一覧/.test(local);
 const sample=rectangle&&ratio<.06&&!evidence.name&&/タイル|長尺|巾木|幅木|品番|未定|見切/.test(local);
 if(explicit||sample)return {eligible:false,automatic:false};
 return {eligible:true,automatic:!evidence.excluded&&(Boolean(evidence.name)||ratio>.08)};
}
function reduceNoiseHoles(holes,outerArea){
 const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a.x*b.y-b.x*a.y;},0))/2;
 if(holes.length<=30)return {holes,ignored:0};
 const tiny=holes.filter(p=>area(p)<=9),sum=tiny.reduce((s,p)=>s+area(p),0);
 if(sum>outerArea*.03)return {holes,ignored:0};
 return {holes:holes.filter(p=>area(p)>9),ignored:tiny.length};
}
return {facts,rows,summarize,associate,assessScope,reduceNoiseHoles};
});
