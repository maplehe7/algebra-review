// All geometry is stored in original letter-page points, independent of zoom.

export const PW=612, PH=792;
export const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));

export class Journal {
  constructor(strokes=[]){ this.strokes=strokes; this.back=[]; this.forward=[]; }
  record(before){
    if(this.strokes===before) return false;
    this.back.push(before);
    if(this.back.length>80)this.back.shift();
    this.forward.length=0;
    return true;
  }
  step(redo){
    const [from,to]=redo?[this.forward,this.back]:[this.back,this.forward];
    if(!from.length)return false;
    to.push(this.strokes);
    this.strokes=from.pop();
    return true;
  }
}
function distance([x,y],[a,b],[c,d]){
  const dx=c-a,dy=d-b;
  const t=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1);
  return Math.hypot(x-a-dx*t,y-b-dy*t);
}
export function hits([c,w,pts],position,radius){
  return pts.some((p,i)=>distance(position,pts[i-1]||p,p)<=radius+w/2);
}
export function line([,w,pts]){
  const [x,y]=pts[0];
  let d='M'+x+' '+y;
  if(pts.length===1)return d+'l0.01 0';
  for(let i=1;i<pts.length-1;i++){
    const [a,b]=pts[i],[c,d2]=pts[i+1];
    d+='Q'+a+' '+b+' '+(a+c)/2+' '+(b+d2)/2;
  }
  return d+'L'+pts.at(-1).join(' ');
}
export function valid(data){
  return Array.isArray(data)&&data.length<=25000&&data.every(s=>
    Array.isArray(s)&&s.length===3&&s[0]===0&&s[1]===1.5&&
    Array.isArray(s[2])&&s[2].length>0&&s[2].length<=100000&&s[2].every(p=>Array.isArray(p)&&p.length===2&&p.every(t=>Number.isFinite(t)&&t>=0&&t<=800))
  );
}
const dbName='algebra-review:ink:v2';
export function storage(){
  let database;
  const open=()=>database ||= new Promise((resolve,reject)=>{
    const r=indexedDB.open(dbName,1);
    r.onupgradeneeded=()=>r.result.createObjectStore('pages');
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>resolve(r.result);
  });
  async function getAll(){
    const db=await open(), map=new Map();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('pages','readonly');
      tx.objectStore('pages').openCursor().onsuccess=e=>{
        const c=e.target.result;
        if(!c)return;
        if(valid(c.value))map.set(c.key,new Journal(c.value));
        c.continue();
      };
      tx.oncomplete=()=>resolve(map);
      tx.onabort=()=>reject(tx.error);
    });
  }
  async function save(key,data){
    const db=await open();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('pages','readwrite');
      tx.objectStore('pages').put(data,key);
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error);
    });
  }
  return {getAll,save};
}
const f=n=>String(Math.round(n*100)/100);
function pdfInk(strokes){
  const data=['q','1 J 1 j','0 0 612 792 re W n'];
  const pt=([x,y])=>f(x)+' '+f(PH-y);
  for(const [,width,p] of strokes){
    data.push('0 0 0 RG',f(width)+' w',pt(p[0])+' m');
    for(let i=1;i<p.length-1;i++){
      // Convert the smoothing quadratic used on screen to a cubic PDF segment.
      const a=i===1?p[0]:p[i].map((x,j)=>(x+p[i-1][j])/2);
      const b=p[i].map((x,j)=>(x+p[i+1][j])/2);
      const cp=end=>p[i].map((x,j)=>(2*x+end[j])/3);
      data.push(pt(cp(a))+' '+pt(cp(b))+' '+pt(b)+' c');
    }
    let end=p.at(-1);
    if(p.length===1)end=[end[0]+.01,end[1]];
    data.push(pt(end)+' l S');
  }
  return data.join('\n')+'\nQ\n';
}
// Append only the new vector marks. The embedded text, fonts and diagrams remain intact.
export async function annotatedPDF(doc,metadata,books){
  const r=await fetch(doc+'.pdf');
  if(!r.ok)throw Error('The PDF is unavailable.');
  const base=await r.arrayBuffer(),s=['\n'],refs=[];
  const index=metadata[doc];
  let number=index.size,position=base.byteLength+1;
  function add(id,body){
    const obj=id+' 0 obj\n'+body+'\nendobj\n';
    refs.push([id,position]);
    s.push(obj);
    position+=obj.length;
  }
  index.pages.forEach(([id,body],i)=>{
    const ink=books.get(doc+'-'+(i+1))?.strokes;
    if(!ink?.length)return;
    const content=pdfInk(ink);
    add(id,body.replace('__NEW__',number));
    add(number++,'<< /Length '+content.length+' >>\nstream\n'+content+'endstream');
  });
  if(!refs.length)return new Blob([base],{type:'application/pdf'});
  s.push('xref\n0 1\n0000000000 65535 f \n');
  for(const [id,offset] of refs.sort((a,b)=>a[0]-b[0])){
    s.push(id+' 1\n'+String(offset).padStart(10,'0')+' 00000 n \n');
  }
  s.push('trailer\n<< /Size '+number+' /Root '+index.root+' 0 R /Prev '+index.offset+' >>\nstartxref\n'+position+'\n%%EOF\n');
  return new Blob([base,...s],{type:'application/pdf'});
}
