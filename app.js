import {installQuestions} from './questions.js?v=20';
import {PW,PH,Journal,hits,clamp,line,storage,valid,annotatedPDF} from './ink.js';
import {isView as legacyViewer,watch as legacyWatch} from './live.js';
import {broadcast,watch as roomWatch} from './room.js';
const query=new URLSearchParams(location.search);
const isView=legacyViewer||location.hash==='#watch'||query.has('watch');
const watch=legacyViewer?legacyWatch:roomWatch;

const $=id=>document.getElementById(id);
const board=$('board'),paper=$('paper'),mode=$('mode'),fit=$('fit');
const SVG='http://www.w3.org/2000/svg',counts={practice:15,review:5};
const prefix='algebra-review:2:',db=storage();
const docs=new Map(),pages=[],pointers=new Map();
const details=fetch('pages.json').then(r=>r.json()).catch(()=>null);
const validPage=(d,n)=>(d==='practice'||d==='review')&&Number.isInteger(n)&&n>0&&n<=counts[d];
const key=(d,n)=>d+'-'+n;
let scale=1,space=false,erase=false,active=null,pan=null,pinch=null;
let current=null,remote=null,host=null,viewer=null,seq=0,remoteSeq=-1,ready=false,writingOK=true;
let mouseFrame,scrollTimer,previewTime=0,holdTimer,didHold=false,suppressTouchClickUntil=0;
let viewportInsets=null,viewportUpdatePending=false,pinchFrame=0;
let undo=[],redo=[];
history.scrollRestoration='manual';
function get(key){try{return localStorage.getItem(prefix+key)}catch{return null}}
function put(key,value){try{localStorage.setItem(prefix+key,value)}catch{}}
function note(text,ms=2700){
  $('note').textContent=text;$('note').hidden=false;clearTimeout(note.timer);
  note.timer=setTimeout(()=>$('note').hidden=true,ms);
}
function failure(){
  if(writingOK)note('This browser can’t save handwriting. Print or save your work before closing.',7000);
  writingOK=false;
}
function makePage(doc,num,journal){
  const el=document.createElement('section'),img=new Image(),svg=document.createElementNS(SVG,'svg');
  const id=key(doc,num),label=(doc==='practice'?'Practice':'Review')+' page '+num+' of '+counts[doc];
  el.className='sheet';el.dataset.page=id;el.setAttribute('aria-label',label);
  img.draggable=false;img.alt=label;img.decoding='async';img.loading='lazy';
  img.onerror=()=>{img.alt='Page unavailable. Check your connection and reload.'};
  img.src='pages/'+id+'.webp';
  svg.setAttribute('viewBox','0 0 '+PW+' '+PH);
  svg.setAttribute('aria-label',isView?'Live handwriting':'Write on this page');
  const text=document.createElement('div');text.className='text';
  details.then(m=>{if(m)text.textContent=m[doc].pages[num-1][2]});
  el.append(img,svg,text);
  const obj={el,img,svg,id,journal,doc,num,index:pages.length};
  docs.set(id,obj);pages.push(obj);paper.append(el);
  render(obj);return obj;
}
function mark(stroke){
  const path=document.createElementNS(SVG,'path');
  path.setAttribute('stroke-width',stroke[1]);path.setAttribute('d',line(stroke));return path;
}
function render(obj){
  obj.svg.replaceChildren(...obj.journal.strokes.map(mark));
}
function hasHorizontalRoom(){
  return board.scrollWidth>board.clientWidth+2;
}
function fittedWidth(viewWidth,viewHeight){
  const width=Math.min(940,viewWidth);
  return isView?Math.min(width,Math.max(1,viewHeight-2)*PW/PH):width;
}
function setPaperWidth(width){
  paper.style.setProperty('--width',width+'px');
  fit.hidden=isView||Math.abs(scale-1)<.01;
}
function geometry(){
  setPaperWidth(fittedWidth(board.clientWidth,board.clientHeight)*scale);
}
function position(){
  const r=paper.getBoundingClientRect(),view=board.getBoundingClientRect();
  return {x:(view.left+board.clientWidth/2-r.left)/r.width,
    y:board.scrollTop/(r.height/pages.length||1)};
}
function restore(x,y){
  const r=paper.getBoundingClientRect();
  const margin=Math.max(0,(board.clientWidth-r.width)/2);
  board.scrollTo(margin+x*r.width-board.clientWidth/2,y*r.height/pages.length);
}
function fitBrowserViewport(){
  if(pinch){viewportUpdatePending=true;return}
  const view=window.visualViewport;
  const insets=view?.scale>1.01?{
    top:view.offsetTop,
    right:window.innerWidth-view.offsetLeft-view.width,
    bottom:window.innerHeight-view.offsetTop-view.height,
    left:view.offsetLeft,
  }:{top:0,right:0,bottom:0,left:0};
  if(viewportInsets&&Object.keys(insets).every(side=>insets[side]===viewportInsets[side]))return;
  const previous=ready&&pages.length&&!isView?position():null;
  viewportInsets=insets;
  for(const [side,value] of Object.entries(insets)){
    document.documentElement.style.setProperty('--view-'+side,Math.max(0,value)+'px');
  }
  if(!ready)return;
  geometry();
  if(previous)restore(previous.x,previous.y);
}
window.visualViewport?.addEventListener('resize',fitBrowserViewport,{passive:true});
window.visualViewport?.addEventListener('scroll',fitBrowserViewport,{passive:true});
function remember(){
  if(!ready||isView)return;
  const {y}=position();
  put('position',JSON.stringify({y}));
}
function zoomAnchor(x,y){
  const view=board.getBoundingClientRect(),sheet=paper.getBoundingClientRect();
  const width=board.clientWidth,height=board.clientHeight;
  return {
    left:view.left,top:view.top,width,height,base:fittedWidth(width,height),
    x:(x-sheet.left)/sheet.width,y:(y-sheet.top)/sheet.width,
  };
}
function zoom(to,x,y,fixed){
  if(x==null||y==null){
    const view=board.getBoundingClientRect();
    x=view.left+board.clientWidth/2;y=view.top+board.clientHeight/2;
  }
  const frame=fixed||zoomAnchor(x,y),next=clamp(to,.6,5),width=frame.base*next;
  const margin=Math.max(0,(frame.width-width)/2);
  if(scale!==next){scale=next;setPaperWidth(width)}
  board.scrollTo(margin+width*frame.x-(x-frame.left),width*frame.y-(y-frame.top));
  deferPosition();
}
function fitWidth(){
  if(!ready||isView)return;
  finish();
  zoom(1);
  board.scrollLeft=0;
  choose(observed());
  remember();
}
fit.onclick=fitWidth;
const fullscreen=$('fullscreen');
function fullscreenActive(){
  return !!(document.fullscreenElement||document.webkitFullscreenElement);
}
function updateFullscreen(){
  const on=fullscreenActive();
  fullscreen.textContent=on?'Exit full screen':'Full screen';
  fullscreen.setAttribute('aria-pressed',String(on));
}
fullscreen.onclick=async()=>{
  const on=fullscreenActive();
  const target=on?document:document.documentElement;
  const action=on?(document.exitFullscreen||document.webkitExitFullscreen):
    (target.requestFullscreen||target.webkitRequestFullscreen);
  if(!action){
    note('Full screen is unavailable here. Open the worksheet in Safari to try it.');
    return;
  }
  try{
    await action.call(target);
    updateFullscreen();
  }catch{
    note('This browser blocked full screen. Open the worksheet in Safari to try it.');
  }
};
for(const event of ['fullscreenchange','webkitfullscreenchange']){
  document.addEventListener(event,updateFullscreen);
}
function observed(){
  if(isView||!pages.length)return current;
  if(active)return active.obj;
  const h=paper.getBoundingClientRect().height/pages.length;
  const index=clamp(Math.floor((board.scrollTop+Math.min(h*.5,board.clientHeight*.5))/h),0,pages.length-1);
  return pages[index];
}
function choose(obj){
  if(!obj||obj===current)return;
  current=obj;publish();
}
function deferPosition(){
  if(!ready||isView||pinch)return;
  clearTimeout(scrollTimer);
  scrollTimer=setTimeout(()=>{choose(observed());remember()},130);
}
function jump(doc,n){
  const pg=docs.get(key(doc,n));if(!pg)return;
  finish();pg.img.loading='eager';board.scrollTop=pg.el.offsetTop;
  choose(pg);remember();
}
function openAtHash(){
  if(isView)return;
  const target=/^#(review|practice)(?:-(\d{1,2}))?$/.exec(location.hash);
  if(target)jump(target[1],Number(target[2])||1);
  if(location.hash==='#share'||query.has('share')){query.delete('share');history.replaceState(null,'',location.pathname);shareDialog()}
  if(target||location.hash==='#share')history.replaceState(null,'',location.pathname+location.search);
}
board.addEventListener('scroll',deferPosition,{passive:true});
window.addEventListener('resize',()=>{
  if(!ready||!pages.length)return;
  if(pinch){viewportUpdatePending=true;return}
  const {x,y}=position();geometry();restore(x,y);deferPosition();
});
document.addEventListener('wheel',e=>{
  if(!e.ctrlKey&&!e.metaKey)return;
  e.preventDefault();
  if(ready&&pages.length&&!pointers.size&&board.contains(e.target)){
    zoom(scale*Math.exp(-e.deltaY*.008),e.clientX,e.clientY);
  }
},{capture:true,passive:false});
board.addEventListener('wheel',e=>{
  if(!e.ctrlKey&&!e.metaKey&&e.shiftKey&&!e.deltaX&&hasHorizontalRoom()){
    e.preventDefault();
    const unit=e.deltaMode===1?16:e.deltaMode===2?board.clientWidth:1;
    board.scrollLeft+=e.deltaY*unit;
  }
},{passive:false});
function setMode(value){
  if(isView)return;
  finish();erase=value;mode.textContent=erase?'Write':'Erase';
  mode.title=erase?'Switch to pencil':'Switch to eraser';
  document.body.classList.toggle('erasing',erase);
}
mode.onclick=e=>{if(!didHold||!e.detail)setMode(!erase);didHold=false};
mode.addEventListener('pointerdown',()=>{
  didHold=false;clearTimeout(holdTimer);
  holdTimer=setTimeout(()=>{didHold=true;shareDialog()},800);
});
for(const event of ['pointerup','pointercancel','pointerleave'])mode.addEventListener(event,()=>clearTimeout(holdTimer));
mode.addEventListener('contextmenu',e=>e.preventDefault());
function save(obj){
  if(isView)return;
  db.save(obj.id,obj.journal.strokes).catch(failure);
  if(obj===current)publish();
}
function change(reverse){
  finish();
  const from=reverse?redo:undo,to=reverse?undo:redo;
  if(!from.length)return;
  const obj=from.pop();
  if(!obj.journal.step(reverse))return;
  to.push(obj);render(obj);save(obj);
  if(obj.el.getBoundingClientRect().bottom<1||obj.el.getBoundingClientRect().top>innerHeight)jump(obj.doc,obj.num);
}
function point(e,obj){
  const r=obj.el.getBoundingClientRect();
  const round=n=>Math.round(n*100)/100;
  return [round(clamp((e.clientX-r.left)*PW/r.width,0,PW)),round(clamp((e.clientY-r.top)*PH/r.height,0,PH))];
}
function sample(e){
  const {obj,stroke}=active;
  const [x,y]=point(e,obj);
  if(stroke){
    const pts=stroke[2],last=pts.at(-1);
    if(!last||Math.hypot(x-last[0],y-last[1])>.25)pts.push([x,y]);
    return;
  }
  const p=active.last||[x,y],r=Math.max(3,8*PW/obj.el.clientWidth);
  const steps=Math.ceil(Math.hypot(x-p[0],y-p[1])/r)||1;
  let next=obj.journal.strokes;
  for(let i=1;i<=steps;i++){
    const q=[p[0]+(x-p[0])*i/steps,p[1]+(y-p[1])*i/steps];
    next=next.filter(s=>!hits(s,q,r));
  }
  if(next.length!==obj.journal.strokes.length){
    obj.journal.strokes=next;
    active.changed=true;
  }
  active.last=[x,y];
}
function refresh(){
  if(mouseFrame)return;
  mouseFrame=requestAnimationFrame(()=>{
    mouseFrame=null;
    if(!active)return;
    const {obj,path,stroke}=active;
    if(stroke){
      path.setAttribute('d',line(stroke));
      const now=performance.now();
      if(host?.active()&&now-previewTime>=32){
        previewTime=now;host.send({type:'ink',seq,stroke});
      }
    }else if(active.changed){active.changed=false;render(obj);publish()}
  });
}
function finish(){
  if(!active)return;
  const {obj,stroke,before,path}=active;active=null;
  const j=obj.journal;
  if(stroke?.[2].length){
    j.strokes=[...j.strokes,stroke];path.setAttribute('d',line(stroke));
  }else render(obj);
  if(j.record(before)){
    undo.push(obj);if(undo.length>80)undo.shift();redo.length=0;
    save(obj);
  }
}
function gesture(){
  const [a,b]=[...pointers.values()];
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,dist:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y))};
}
function startPinch(){
  if(pointers.size!==2){pinch=null;return}
  const {x,y,dist}=gesture();
  clearTimeout(scrollTimer);
  pinch={scale,distance:dist,threshold:Math.max(4,dist*.03),zoomDistance:null,anchor:zoomAnchor(x,y)};
}
function applyPinch(){
  if(pinchFrame)cancelAnimationFrame(pinchFrame);
  pinchFrame=0;
  if(!pinch||pointers.size!==2)return;
  const {x,y,dist}=gesture();
  const delta=dist-pinch.distance;
  if(pinch.zoomDistance===null&&Math.abs(delta)>pinch.threshold){
    // A little finger drift during a pan should not change magnification.
    pinch.zoomDistance=pinch.distance+Math.sign(delta)*pinch.threshold;
  }
  const magnification=pinch.zoomDistance===null?pinch.scale:pinch.scale*dist/pinch.zoomDistance;
  const target=clamp(magnification,.6,5);
  if(target!==magnification)pinch.zoomDistance=pinch.scale*dist/target;
  zoom(target,x,y,pinch.anchor);
}
function cancelPinch(){
  if(pinchFrame)cancelAnimationFrame(pinchFrame);
  pinchFrame=0;
  pinch=null;
  if(viewportUpdatePending){
    viewportUpdatePending=false;
    const {x,y}=position();
    fitBrowserViewport();geometry();restore(x,y);
  }
  deferPosition();
}
function beginPan(id,x,y){
  pan={id,x,y,top:board.scrollTop,left:board.scrollLeft};
  board.classList.add('drag');
}
function capturePointer(id){
  try{board.setPointerCapture(id)}catch{}
}
function sheetAt(input){
  const sheet=input.target?.closest?.('.sheet')||
    document.elementFromPoint(input.clientX,input.clientY)?.closest('.sheet');
  return docs.get(sheet?.dataset.page);
}
function startInk(input,obj,type,source,id,hardwareErase=false){
  clearTimeout(scrollTimer);choose(obj);
  const stroke=erase||hardwareErase?null:[0,1.5,[]];
  active={
    obj,id,type,source,before:obj.journal.strokes,stroke,
    origin:[input.clientX,input.clientY],started:performance.now(),
    pointerId:source==='pointer'?id:null,moved:false,
  };
  sample(input);
  if(stroke){active.path=mark(stroke);obj.svg.append(active.path)}
  refresh();
}
function resetPenNavigation(){
  pointers.clear();pan=null;cancelPinch();
  clearTimeout(scrollTimer);
}
function samePenStart(input){
  return active?.type==='pen'&&!active.moved&&performance.now()-active.started<90&&
    Math.hypot(input.clientX-active.origin[0],input.clientY-active.origin[1])<10;
}
function startPenPointer(event,obj){
  if(active?.source==='stylus'&&active.pointerId===null&&samePenStart(event)){
    active.pointerId=event.pointerId;
    return;
  }
  finish();
  resetPenNavigation();
  capturePointer(event.pointerId);
  startInk(event,obj,'pen','pointer',event.pointerId,event.button===5||!!(event.buttons&32));
}
board.addEventListener('pointerdown',e=>{
  if(!ready||e.pointerType==='mouse'&&![0,1,5].includes(e.button))return;
  const touch=e.pointerType==='touch',pen=e.pointerType==='pen';
  if(touch&&active?.type==='pen')return;
  if(!pointers.size)suppressTouchClickUntil=0;
  const button=e.target.closest('button');
  if(button&&!touch&&!pen)return;
  if(pen&&!isView&&!space){
    const obj=sheetAt(e);
    if(!obj)return;
    e.preventDefault();startPenPointer(e,obj);return;
  }
  if(touch){
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size>=2){
      finish();
      pan=null;
      if(pinchFrame)cancelAnimationFrame(pinchFrame);
      pinchFrame=0;
      for(const id of pointers.keys())capturePointer(id);
      startPinch();
      suppressTouchClickUntil=performance.now()+300;
      return;
    }
    if(!isView)return;
  }
  capturePointer(e.pointerId);
  const obj=docs.get(e.target.closest('.sheet')?.dataset.page);
  if(isView||!obj||space||e.button===1){
    beginPan(e.pointerId,e.clientX,e.clientY);return;
  }
  if(active)return;
  e.preventDefault();
  startInk(e,obj,e.pointerType,'pointer',e.pointerId,e.button===5);
});
board.addEventListener('pointermove',e=>{
  if(pointers.has(e.pointerId)){
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch&&pointers.size===2){
      if(!pinchFrame)pinchFrame=requestAnimationFrame(applyPinch);
      return;
    }
  }
  if(pan?.id===e.pointerId){
    board.scrollTo(pan.left+pan.x-e.clientX,pan.top+pan.y-e.clientY);
    return;
  }
  if(active?.source==='stylus')return;
  const penContact=e.pointerType==='pen'&&(e.pressure>0||!!(e.buttons&33));
  if(active?.id===e.pointerId&&active?.type==='pen'&&!penContact){finish();return}
  if(active?.id!==e.pointerId){
    if(!ready||isView||space||!penContact)return;
    const obj=sheetAt(e);
    if(!obj)return;
    startPenPointer(e,obj);
  }
  active.moved=true;
  const samples=e.getCoalescedEvents?.();
  if(samples?.length)for(const s of samples)sample(s);
  sample(e);
  refresh();
});
function endPointer(e){
  if(e.type==='lostpointercapture'&&(e.target!==board||board.hasPointerCapture(e.pointerId)))return;
  const ownsStroke=active&&active.pointerId===e.pointerId&&
    (active.source==='pointer'||e.type==='pointerup'&&e.pointerType==='pen');
  if(!ownsStroke&&pan?.id!==e.pointerId&&!pointers.has(e.pointerId))return;
  if(pinchFrame&&pointers.has(e.pointerId))applyPinch();
  const wasTracked=pointers.delete(e.pointerId);
  if(wasTracked&&(pinch||pointers.size>=2)){
    suppressTouchClickUntil=performance.now()+300;
    startPinch();
    if(!pinch)cancelPinch();
  }
  if(pan?.id===e.pointerId)pan=null;
  if(!pan)board.classList.remove('drag');
  if(!ownsStroke)return;
  if(e.type==='pointerup')sample(e);
  finish();
}
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,endPointer,true);
board.addEventListener('lostpointercapture',endPointer);

// Safari can report Pencil contact through Touch events as well as Pointer events.
function stylusContact(event){return Array.from(event.changedTouches).find(touch=>touch.touchType==='stylus')}
function beginStylusTouch(touch){
  const obj=sheetAt(touch);
  if(!obj)return;
  resetPenNavigation();
  if(active?.source==='pointer'&&samePenStart(touch)){
    active.source='stylus';active.id=touch.identifier;
    return;
  }
  finish();
  startInk(touch,obj,'pen','stylus',touch.identifier);
}
board.addEventListener('touchstart',e=>{
  if(!ready||isView||space)return;
  const touch=stylusContact(e);
  if(!touch)return;
  e.preventDefault();beginStylusTouch(touch);
},{passive:false});
board.addEventListener('touchmove',e=>{
  if(!ready||isView||space)return;
  const touch=stylusContact(e);
  if(!touch)return;
  e.preventDefault();
  if(!active)beginStylusTouch(touch);
  if(active?.source==='stylus'&&active.id===touch.identifier){
    active.moved=true;sample(touch);refresh();
  }
},{passive:false});
function endStylusTouch(e){
  if(active?.source!=='stylus')return;
  const touch=Array.from(e.changedTouches).find(touch=>touch.identifier===active.id&&touch.touchType==='stylus');
  if(!touch)return;
  if(e.type==='touchend')sample(touch);
  finish();
}
for(const event of ['touchend','touchcancel'])window.addEventListener(event,endStylusTouch,true);
board.addEventListener('click',e=>{
  if(!e.detail||e.pointerType!=='pen'&&performance.now()>suppressTouchClickUntil)return;
  e.preventDefault();e.stopImmediatePropagation();
},true);
board.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('dblclick',e=>{
  if(!e.target.closest('textarea,input,[contenteditable]'))e.preventDefault();
},{passive:false});
for(const event of ['gesturestart','gesturechange','gestureend']){
  document.addEventListener(event,e=>e.preventDefault(),{capture:true,passive:false});
}

async function download(){
  finish();
  const target=observed()?.doc;
  if(!target||isView)return;
  try{
    const books=new Map(pages.map(p=>[p.id,p.journal]));
    const data=await annotatedPDF(target,await details,books);
    const link=document.createElement('a');
    link.href=URL.createObjectURL(data);link.download='Algebra-II-'+target+'-with-work.pdf';
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }catch{note('Couldn’t create the PDF. Check your connection and try again.')}
}
const editingControl='input,textarea,dialog,[contenteditable],#questions,.pin-message.scrollable';
document.addEventListener('keydown',e=>{
  if(!e.metaKey&&!e.ctrlKey)return;
  if(e.key==='0'||e.code==='Digit0'||e.code==='Numpad0'){
    if(ready&&pages.length){
      if(isView)zoom(1);
      else fitWidth();
    }
    // The browser also gets to reset zoom it applied itself.
    return;
  }
  const key=e.key;
  const zoomOut=key==='-'||e.code==='Minus'||e.code==='NumpadSubtract';
  const zoomIn=key==='+'||key==='='||e.code==='Equal'||e.code==='NumpadAdd';
  if(!e.cancelable||!zoomIn&&!zoomOut)return;
  e.preventDefault();
  if(!ready||!pages.length||e.altKey||e.target.closest(editingControl)||$('share').open)return;
  zoom(scale*(zoomOut?.8:1.25));
},{capture:true});
window.addEventListener('keydown',e=>{
  if(!ready||e.defaultPrevented||e.target.closest(editingControl)||$('share').open)return;
  if(e.metaKey||e.ctrlKey){
    if(e.key.toLowerCase()==='z'&&!isView){e.preventDefault();change(e.shiftKey)}
    if(e.key.toLowerCase()==='s'&&!isView){e.preventDefault();download()}
    return;
  }
  if(e.altKey)return;
  if(e.key===' '&&e.target.tagName!=='BUTTON'){
    e.preventDefault();space=true;document.body.classList.add('panning');
  }
  if(['+','=','-','0'].includes(e.key)){
    e.preventDefault();
    if(e.key==='0'&&!isView)fitWidth();
    else zoom(e.key==='0'?1:scale*(e.key==='-'?.8:1.25));
    return;
  }
  if(isView)return;
  if(e.key==='e')setMode(true);
  if(e.key==='p'||e.key==='Escape')setMode(false);
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
    e.preventDefault();
    const direction=e.key==='ArrowRight'?1:-1;
    if(hasHorizontalRoom()){
      board.scrollLeft+=direction*board.clientWidth*.7;
      return;
    }
    const obj=pages[observed().index+direction];
    if(obj)jump(obj.doc,obj.num);
  }
  if(e.key==='PageDown'||e.key==='PageUp'){
    e.preventDefault();board.scrollBy(0,board.clientHeight*(e.key==='PageDown'?.9:-.9));
  }
  if(e.key==='Home'||e.key==='End'){
    e.preventDefault();board.scrollTop=e.key==='Home'?0:board.scrollHeight;
  }
  if(e.key==='r')jump('review',1);
  if(e.key==='a')jump('practice',1);
});
function stopPan(){
  space=false;board.classList.remove('drag');document.body.classList.remove('panning');
}
window.addEventListener('keyup',e=>{if(e.key===' ')stopPan()});
window.addEventListener('blur',()=>{finish();pointers.clear();pan=null;cancelPinch();stopPan();remember()});
window.addEventListener('beforeprint',()=>{for(const p of pages)p.img.loading='eager'});
function snapshot(){
  return {type:'page',doc:current.doc,page:current.num,seq,strokes:current.journal.strokes};
}
function publish(){
  if(isView)return;
  seq++;
  if(current&&host?.active())host.send(snapshot());
}
function accept(msg){
  if(!isView||!Number.isSafeInteger(msg?.seq))return;
  if(msg.type==='page'&&validPage(msg.doc,msg.page)&&valid(msg.strokes)){
    remoteSeq=msg.seq;remote=null;
    const journal=new Journal(msg.strokes);
    if(current?.id!==key(msg.doc,msg.page)){
      paper.replaceChildren();docs.clear();pages.length=0;
      current=makePage(msg.doc,msg.page,journal);current.img.loading='eager';
      board.scrollTo(Math.max(0,(board.scrollWidth-board.clientWidth)/2),0);
    }else{current.journal=journal;render(current)}
    $('watch').textContent=(current.doc==='practice'?'Practice ':'Review ')+current.num+' · Live';
    return true;
  }
  if(msg.type==='ink'&&valid([msg.stroke])){
    if(remoteSeq!==msg.seq||!current)return false;
    if(!remote){remote=mark(msg.stroke);current.svg.append(remote)}
    else remote.setAttribute('d',line(msg.stroke));
  }
}
function viewerState(title,clear){
  $('watch').textContent=title;
  if(clear){
    current=remote=null;remoteSeq=-1;paper.replaceChildren();docs.clear();pages.length=0;
  }
}
function shareDialog(){
  if(isView||host||$('share').open)return;
  finish();choose(observed());$('share').showModal();
}
function stopShare(){
  host?.close();host=null;$('live').hidden=true;
  $('share').close();
}
function audience({viewers,ready:online}){
  $('live').textContent=online?(viewers?viewers+' watching':'Public live')+' · Stop':'Connecting… · Stop';
}
$('start').onclick=()=>{
  if(host||isView||!current)return;
  $('share').close();$('live').hidden=false;
  audience({viewers:0,ready:false});
  host=broadcast(snapshot,audience,()=>{
    stopShare();note('Another device is live. Stop sharing there first.',5500);
  });
};
$('live').onclick=()=>{stopShare();note('Public sharing stopped.')};
$('cancel').onclick=()=>$('share').close();
$('share').addEventListener('close',()=>{didHold=false});
window.addEventListener('hashchange',()=>{
  if(isView||location.hash==='#watch'||location.hash.startsWith('#view=')){location.reload();return}
  if(ready)openAtHash();
});
window.addEventListener('pagehide',()=>{finish();remember();host?.close();viewer?.close()});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){finish();remember()}});
async function init(){
  fitBrowserViewport();
  if(isView){
    document.body.classList.add('viewer');$('tools').hidden=true;$('watch').hidden=false;
    document.title='Live view · Algebra II';
    geometry();ready=true;viewer=watch(accept,viewerState);
    return;
  }
  let books=new Map(),pos={};
  try{books=await db.getAll()}catch{failure()}
  try{pos=JSON.parse(get('position'))||{}}catch{}
  if(query.has('fit')){
    query.delete('fit');
    const url=new URL(location.href);
    url.searchParams.delete('fit');
    history.replaceState(null,'',url);
  }
  for(const [doc,count] of Object.entries(counts)){
    for(let i=1;i<=count;i++)makePage(doc,i,books.get(key(doc,i))||new Journal());
  }
  geometry();restore(.5,Number.isFinite(pos.y)?Math.max(0,pos.y):0);
  ready=true;current=observed();
  const help=installQuestions({board,paper,pages,observed,finish,note,choose,jump});
  window.addEventListener('pagehide',help.close);
  openAtHash();
  remember();
  current.img.loading='eager';
}
init();
