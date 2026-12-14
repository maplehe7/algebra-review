import {privateChannel,isKey,deviceKey,pack} from './private.js';
import {layout} from './positions.js?v=5';
import {line,clamp,PW,PH} from './ink.js';
import {validateFeedback} from './feedback.js?v=20';
import {token} from './relay.js';

const $=id=>document.getElementById(id);
const storeName='algebra-tutor:4:';
function get(k,other=null){try{return JSON.parse(localStorage.getItem(storeName+k))??other}catch{return other}}
function put(k,v){try{localStorage.setItem(storeName+k,JSON.stringify(v));return true}catch{return false}}
const clean=s=>String(s||'').trim();
function el(name,text,cls){
  const n=document.createElement(name);if(text)n.textContent=text;if(cls)n.className=cls;return n
}
function btn(text,click){
  const n=el('button',text);n.onclick=click;return n;
}
function icon(text,label,click){
  const n=btn(text,click);n.setAttribute('aria-label',label);n.title=label;return n;
}
function vector(tag){return document.createElementNS('http://www.w3.org/2000/svg',tag)}
function shape(tag,attributes){
  const n=vector(tag);
  for(const [key,value] of Object.entries(attributes))n.setAttribute(key,value);
  return n;
}
function annotation(mark){
  const [kind,x,y,a,b]=mark;
  if(kind==='ellipse')return shape('ellipse',{cx:x,cy:y,rx:a,ry:b});
  if(kind==='text'){
    const n=shape('text',{x,y});n.textContent=a;return n;
  }
  let d='M'+x+' '+y+'L'+a+' '+b;
  if(kind==='arrow'){
    const angle=Math.atan2(b-y,a-x);
    for(const side of [-1,1]){
      d+='M'+a+' '+b+'L'+(a-8*Math.cos(angle+side*.58))+' '+(b-8*Math.sin(angle+side*.58));
    }
  }
  return shape('path',{d});
}
function targetKey(page,number,part){return page+':'+number+(part||'')}
function itemKey(item){return targetKey(item.page,item.number,item.part)}
function workVersion(strokes){
  const data=JSON.stringify(strokes);
  let hash=2166136261;
  for(let i=0;i<data.length;i++)hash=Math.imul(hash^data.charCodeAt(i),16777619);
  return hash>>>0;
}
function initializePad(){
  const pad=$('pad'),surface=$('padbox');
  let strokes=[],drawing=null;
  function updateControls(){
    $('writeHere').hidden=strokes.length>0;
    $('wipe').disabled=$('unwrite').disabled=!strokes.length;
  }
  function add(point){
    const rect=pad.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const x=Math.round(clamp(600*(point.clientX-rect.left)/rect.width,0,600)*10)/10;
    const y=Math.round(clamp(240*(point.clientY-rect.top)/rect.height,0,240)*10)/10;
    const points=drawing.stroke[2],last=points.at(-1);
    if(!last||Math.hypot(last[0]-x,last[1]-y)>.35)points.push([x,y]);
  }
  function paint(){
    if(drawing.stroke[2].length)drawing.path.setAttribute('d',line(drawing.stroke));
  }
  function begin(point,pen,pointerId,touchId=null){
    if(!pad.clientWidth)return;
    const stroke=[0,1.5,[]],path=vector('path');
    drawing={pen,pointerId,touchId,stroke,path,started:performance.now(),
      x:point.clientX,y:point.clientY,moved:false};
    add(point);
    strokes.push(stroke);
    pad.append(path);
    paint();updateControls();
  }
  function sameStart(point){
    return drawing?.pen&&!drawing.moved&&performance.now()-drawing.started<90&&
      Math.hypot(point.clientX-drawing.x,point.clientY-drawing.y)<10;
  }
  function capture(id){try{surface.setPointerCapture(id)}catch{}}
  function complete(point){
    if(point){add(point);paint()}
    drawing=null;
  }
  surface.onpointerdown=e=>{
    const pen=e.pointerType==='pen';
    if(e.pointerType==='touch'||!pen&&(drawing||e.button!==0))return;
    e.preventDefault();
    if(pen&&drawing?.touchId!=null&&drawing.pointerId===null&&sameStart(e)){
      drawing.pointerId=e.pointerId;
      return;
    }
    capture(e.pointerId);
    begin(e,pen,e.pointerId);
  };
  surface.onpointermove=e=>{
    if(drawing?.touchId!=null)return;
    const pen=e.pointerType==='pen',contact=pen&&(e.pressure>0||!!(e.buttons&33));
    if(drawing?.pointerId===e.pointerId&&drawing.pen&&!contact){complete();return}
    if(drawing?.pointerId!==e.pointerId){
      if(!contact)return;
      capture(e.pointerId);
      begin(e,true,e.pointerId);
    }
    if(!drawing)return;
    drawing.moved=true;
    for(const point of e.getCoalescedEvents?.()||[])add(point);
    add(e);paint();
  };
  function endPointer(e){
    if(drawing?.pointerId!==e.pointerId)return;
    if(drawing.touchId!=null&&e.type!=='pointerup')return;
    complete(e.type==='pointerup'?e:null);
  }
  for(const event of ['pointerup','pointercancel'])window.addEventListener(event,endPointer,true);
  surface.onlostpointercapture=e=>{if(!surface.hasPointerCapture(e.pointerId))endPointer(e)};
  function stylus(event){
    return Array.from(event.changedTouches).find(touch=>touch.touchType==='stylus');
  }
  surface.addEventListener('touchstart',e=>{
    const touch=stylus(e);
    if(!touch)return;
    e.preventDefault();
    if(drawing?.touchId==null&&sameStart(touch))drawing.touchId=touch.identifier;
    else begin(touch,true,null,touch.identifier);
  },{passive:false});
  surface.addEventListener('touchmove',e=>{
    const touch=stylus(e);
    if(!touch)return;
    e.preventDefault();
    if(!drawing)begin(touch,true,null,touch.identifier);
    if(drawing?.touchId!==touch.identifier)return;
    drawing.moved=true;add(touch);paint();
  },{passive:false});
  function endTouch(e){
    const touch=stylus(e);
    if(touch&&drawing?.touchId===touch.identifier)complete(e.type==='touchend'?touch:null);
  }
  for(const event of ['touchend','touchcancel'])window.addEventListener(event,endTouch,true);
  $('unwrite').onclick=()=>{
    if(drawing||!strokes.length)return;
    strokes.pop();pad.lastElementChild?.remove();updateControls();
  };
  function clear(){drawing=null;strokes=[];pad.replaceChildren();updateControls()}
  $('wipe').onclick=clear;
  return {clear,get:()=>strokes};
}
export function installQuestions({board,paper,pages,observed,finish,note,choose,jump}){
  const pad=initializePad(),buttons=new Map(),pending=new Map();
  const lastItems=get('history',[]);let items=Array.isArray(lastItems)?lastItems:[];
  let focus,selected,screen,link,bootstrap,paired=false,alive=false,lastReply=0,pairTimer,watchdog;
  let composeTarget={},pin=null,marks=null,pinTarget=null,pinFrame=0,followUpReply=null;
  let recorder=null,stream=null,recordTimer,session=0,voiceMode=false,tick=0;
  const container=$('questions');
  const shown=()=>!container.hidden;
  const viewport=window.visualViewport;
  function placeOverlays(){
    pinFrame=0;
    const viewTop=viewport?.offsetTop??0;
    const viewBottom=viewport?viewTop+viewport.height:window.innerHeight;
    container.style.setProperty('--keyboard-inset',Math.max(0,window.innerHeight-viewBottom)+'px');
    if(!pin||!pinTarget)return;
    const viewLeft=viewport?.offsetLeft??0;
    const viewRight=viewport?viewLeft+viewport.width:window.innerWidth;
    const bounds=board.getBoundingClientRect();
    const target=pinTarget.getBoundingClientRect();
    const x=(target.left+target.right)/2,y=(target.top+target.bottom)/2;
    const left=Math.max(bounds.left,viewLeft)+12,right=Math.min(bounds.right,viewRight)-12;
    const top=Math.max(bounds.top,viewTop)+9,bottom=Math.min(bounds.bottom,viewBottom)-12;
    const visible=x>=left&&x<=right&&y>=top&&y<=bottom;
    pin.classList.toggle('docked',!visible);
    pin.style.setProperty('--available-width',Math.max(0,right-left)+'px');
    pin.style.setProperty('--available-height',Math.max(0,bottom-top-2)+'px');
    const message=pin.querySelector('.pin-message');
    const scrollable=message.scrollHeight>message.clientHeight;
    message.classList.toggle('scrollable',scrollable);
    if(scrollable)message.tabIndex=0;
    else message.removeAttribute('tabindex');
    const width=pin.offsetWidth,height=pin.offsetHeight;
    const pinX=visible?clamp(x-17,left,right-width):Math.max(left,right-width);
    const below=visible&&y-height-10<top;
    const pinY=visible?clamp(y+(below?12:-height-10),top,bottom-height):Math.max(top,bottom-height);
    pin.style.left=pinX+'px';
    pin.style.top=pinY+'px';
    pin.style.setProperty('--pointer-x',clamp(x-pinX-3,8,width-14)+'px');
    pin.classList.toggle('below',below);
  }
  function scheduleOverlays(){
    if(!pinFrame)pinFrame=requestAnimationFrame(placeOverlays);
  }
  board.addEventListener('scroll',scheduleOverlays,{passive:true});
  window.addEventListener('resize',scheduleOverlays,{passive:true});
  viewport?.addEventListener('resize',scheduleOverlays,{passive:true});
  viewport?.addEventListener('scroll',scheduleOverlays,{passive:true});
  const pageResize=new ResizeObserver(scheduleOverlays);
  pageResize.observe(paper);
  function status(){
    $('desk').hidden=paired&&alive;
    $('desk').textContent=paired?'Waiting for Mac…':bootstrap?'Connecting…':'';
  }
  function error(msg=''){
    $('askError').textContent=msg;$('askError').hidden=!msg;
  }
  function show(id,title){
    const followUp=(id==='compose'||id==='recording')&&!!followUpReply;
    clearPageReply(followUp);
    container.classList.toggle('follow-up',followUp);
    screen=id;container.hidden=false;
    $('heading').textContent=title;
    for(const section of ['pairInfo','compose','recording','saved','previous'])$(section).hidden=section!==id;
    container.scrollTop=0;status();error();scheduleOverlays();
  }
  function saveItems(){
    items=items.slice(0,80);
    if(!put('history',items)){
      if(!put('history',items.slice(0,25)))note('This browser can’t keep a copy of your latest answer.');
    }
    $('notes').hidden=!items.length;
    for(const [key,{button,part,wholeKey}] of buttons){
      const item=items.find(t=>itemKey(t)===key||
        part&&t.kind==='check'&&t.parts&&itemKey(t)===wholeKey);
      const inherited=item&&itemKey(item)!==key;
      const state=inherited?(item.parts[part]||''):
        item?.error?'error':item?.answer?(item.status||'note'):item?'waiting':'';
      button.dataset.state=state;
      button.firstElementChild.textContent=({correct:'✓',revise:'!',empty:'·',unclear:'?',note:'•',waiting:'…',error:'!'})[state]||'○';
    }
  }
  function connected(m){
    lastReply=Date.now();alive=true;status();
    if(m.type==='ready'){
      for(const [id,p] of pending)if(!p.last)dispatch(id);
      return;
    }
    const p=pending.get(m.id),i=items.find(q=>q.id===m.id);
    if(m.type==='accepted'){
      if(p)p.accepted=true;
      return;
    }
    if(m.type==='miss'){
      if(p?.packet){p.accepted=false;p.last=0;dispatch(m.id)}
      else if(i&&!i.answer){
        i.error='Try again.';pending.delete(m.id);saveItems();
        if(selected===i.id&&(pin||shown()))showItem(i);
      }
      return;
    }
    if(m.type!=='result')return;
    pending.delete(m.id);
    if(p?.voice){
      voiceMode=false;labelClose('Minimize');
      $('discard').onclick=()=>endVoice(false);
      if(!m.answer||m.error){
        showComposer();error('Couldn’t transcribe that. Try again or write your question.');return;
      }
      submit('ask',p.obj,p.target,null,clean(m.answer));
      return;
    }
    if(!i||i.answer)return;
    if(m.error)i.error='Try again.';
    else if(m.answer){i.answer=clean(m.answer);Object.assign(i,validateFeedback(m))}
    saveItems();
    if(selected===m.id&&(pin||screen==='saved'&&shown()))showItem(i);
    else if(screen==='previous'&&shown())historyView();
  }
  function sayHello(){if(link?.ready())link.send({type:'hello'}).catch(()=>{})}
  async function dispatch(id){
    const p=pending.get(id);if(!p||!link?.ready())return;
    p.last=Date.now();
    try{
      if(!p.accepted&&p.packet)await link.send(p.packet);
      else await link.send({type:'poll',id});
    }catch(e){connected({type:'result',id,error:e.message})}
  }
  async function attach(secret){
    paired=true;status();
    link=await privateChannel(secret,'paper',connected,online=>{
      if(online)sayHello();else{alive=false;status()}
    });
    for(const q of items.filter(q=>!q.answer&&!q.error))pending.set(q.id,{accepted:true,last:0});
    watchdog=setInterval(()=>{
      tick++;
      if(tick%4===0||!alive&&tick%2===0)sayHello();
      if(Date.now()-lastReply>23000){alive=false;status()}
      for(const [id,p] of pending){
        if(!p.last||Date.now()-p.last>(p.accepted?3800:12500))dispatch(id);
      }
    },2300);
  }
  async function enroll(code){
    let secret=get('device');
    if(isKey(secret)){await attach(secret);note('This browser is already paired.');return}
    const draft=get('pending');
    secret=draft?.code===code&&isKey(draft.device)?draft.device:deviceKey();
    if(!put('pending',{code,device:secret})){note('Allow this browser to save site data and reopen the setup link.',6200);return}
    const connect=async()=>{
      if(paired)return;
      clearInterval(pairTimer);
      if(!put('device',secret)){note('Unable to save the pairing. Try a regular browser tab.');return}
      put('pending',null);bootstrap?.close();bootstrap=null;
      await attach(secret);if(screen==='pairInfo')container.hidden=true;
      note('Paired. Tap Check by a problem or ask a question.',4300);
    };
    const invite=()=>{if(bootstrap?.ready())bootstrap.send({type:'pair',device:secret}).catch(()=>{})};
    bootstrap=await privateChannel(code,'paper',m=>{if(m.type==='paired')connect()},ok=>{if(ok)invite()});
    show('pairInfo','Pairing this device');
    $('pairInfo').firstElementChild.textContent='Keep this page open while your Mac connects.';
    let retries=0;
    pairTimer=setInterval(()=>{
      if(paired)return;
      if(++retries===6){
        $('pairInfo').firstElementChild.textContent='Still waiting. Make sure your Mac is awake and the setup link hasn’t already been used on another device.';
      }
      invite();
    },2300);
    // A network change can lose the last acknowledgement after the Mac has already paired.
    if(draft?.device===secret){
      const temp=await privateChannel(secret,'paper',m=>{if(m.type==='ready'){temp.close();connect()}},ok=>{if(ok)temp.send({type:'hello'})});
      setTimeout(()=>temp.close(),8000);
    }
  }
  function titleFor(obj,{number,part}={}){
    return number?'#'+number+(part||''):obj.doc==='review'?'Review '+obj.num:'Practice '+obj.num;
  }
  function mustPair(){
    if(paired)return false;
    show('pairInfo',bootstrap?'Pairing this device':'Pair your device first');return true;
  }
  function clearPageReply(keepMarks=false){
    pin?.remove();pin=pinTarget=null;
    if(!keepMarks){marks?.remove();marks=null}
  }
  function showMarks(obj,item){
    const {marks:instructions}=validateFeedback(item);
    if(!instructions.length)return;
    marks=shape('svg',{viewBox:'0 0 '+PW+' '+PH,class:'tutor-marks','aria-hidden':'true'});
    marks.append(...instructions.map(annotation));
    obj.el.append(marks);
  }
  function replyText(item){
    if(item.error)return 'Try again.';
    if(!item.answer)return alive?'Checking…':'Waiting for Mac…';
    return item.answer;
  }
  function replyActions(item){
    const row=el('div',null,'reply-actions');
    if(item.error||item.kind==='check'&&item.answer){
      row.append(icon('↻',item.error?'Retry':'Check again',()=>submit(item.kind,focus,item,item)));
    }
    if(item.answer)row.append(icon('?','Follow up',()=>compose(focus,item,item)));
    return row;
  }
  function showPin(item,target){
    clearPageReply();
    container.hidden=true;
    pin=el('div',null,'page-reply');
    pinTarget=target.button;
    const message=el('span',replyText(item),'pin-message');message.setAttribute('role','status');
    const actions=replyActions(item);
    actions.append(icon('×','Minimize feedback',()=>clearPageReply()));
    pin.append(el('span',titleFor(focus,item),'pin-target'),message,actions);
    board.after(pin);
    showMarks(focus,item);
    scheduleOverlays();
  }
  function showItem(item){
    followUpReply=null;
    selected=item.id;focus=pages.find(p=>p.id===item.page)||observed();
    const target=buttons.get(itemKey(item));
    if(target){showPin(item,target);return}
    show('saved',item.title);
    showMarks(focus,item);
    const area=$('saved');area.replaceChildren();
    area.append(el('div',replyText(item),'feedback'),replyActions(item));
  }
  function historyView(){
    followUpReply=null;
    selected=null;show('previous','Notes');
    const list=$('previous');list.replaceChildren();
    for(const q of items){
      list.append(btn(q.title+' · '+replyText(q).slice(0,64),()=>{
        const obj=pages.find(p=>p.id===q.page);
        if(obj&&observed().id!==obj.id)jump(obj.doc,obj.num);
        showItem(q);
        buttons.get(itemKey(q))?.button.scrollIntoView({block:'center',inline:'nearest'});
      }));
    }
  }
  function compose(obj,target={},previous=null){
    if(mustPair())return;
    finish();choose(obj);focus=obj;selected=null;
    if(target!==composeTarget)followUpReply=previous;
    composeTarget={
      number:target.number,
      part:target.part,
      previousFeedback:previous?.answer?.slice(0,400)??target.previousFeedback,
      previousMarks:previous ? validateFeedback(previous).marks : target.previousMarks,
    };
    showComposer();
  }
  function showComposer(){
    show('compose',followUpReply?'Follow up · '+titleFor(focus,composeTarget):'Ask');
  }
  function submit(kind,obj,target={},retry=null,dictation=''){
    if(mustPair()||!obj)return;
    if(recorder||stream){error('Finish dictating first.');return}
    finish();choose(obj);
    const drawing=kind==='check'?[]:retry?retry.drawing:pad.get();
    const text=kind==='check'?'':retry?retry.text:dictation;
    if(kind==='ask'&&!drawing.length&&!text){error('Add a question first.');return}
    const {number=null,part=null,previousFeedback=null,previousMarks=[]}=target;
    const key=targetKey(obj.id,number,part);
    const revision=workVersion(obj.journal.strokes);
    const matching=items.find(t=>itemKey(t)===key&&t.kind==='check'&&t.workVersion===revision&&!t.answer&&!t.error);
    if(kind==='check'&&matching){showItem(matching);return}
    const id=token(),work={};
    for(const p of pages)if(p.journal.strokes.length)work[p.id]=p.journal.strokes;
    const item={id,kind,title:titleFor(obj,target),number,part,page:obj.id,drawing,text,previousFeedback,previousMarks,
      workVersion:revision};
    const packet={type:'request',kind,id,focus:obj.id,number,part,text,drawing,work,previousFeedback,previousMarks};
    pending.set(id,{packet,last:0});
    if(retry)items=items.filter(old=>old.id!==retry.id);
    items.unshift(item);saveItems();
    if(kind==='ask')pad.clear();
    showItem(item);dispatch(id);
  }
  function placeCheck(obj,number,part,x,y,hasParts=false){
    const key=targetKey(obj.id,number,part), label='Check problem '+number+(part?' part '+part:'');
    const button=icon('',label,()=>{
      if(voiceMode)return;
      finish();
      const item=items.find(t=>itemKey(t)===key&&(!hasParts||t.kind==='check'));
      const currentFormat=!hasParts||!item?.answer||!!item.parts;
      if(item&&currentFormat&&(item.workVersion==null||item.workVersion===workVersion(obj.journal.strokes))){
        showItem(item);return;
      }
      submit('check',obj,{number,part});
    });
    button.className='check';
    button.style.left=x/PW*100+'%';
    button.style.top=y/PH*100+'%';
    const symbol=el('span','○');symbol.setAttribute('aria-hidden','true');
    button.append(symbol);
    buttons.set(key,{button,part,wholeKey:targetKey(obj.id,number,null)});
    obj.el.append(button);
  }
  for(const obj of pages.filter(p=>p.doc==='practice')){
    for(const [number,x,y,parts] of layout[obj.num-1]){
      placeCheck(obj,number,null,x,y,parts.length>0);
      for(const [part,partX,partY] of parts)placeCheck(obj,number,part,partX,partY);
    }
  }
  saveItems();
  $('ask').onclick=()=>{if(!voiceMode)compose(observed())};
  $('notes').onclick=()=>{if(!voiceMode)historyView()};
  $('send').onclick=()=>submit('ask',focus,composeTarget);
  $('hideCard').onclick=()=>{
    if(voiceMode){$('discard').click();return}
    if(followUpReply){showItem(followUpReply);return}
    container.hidden=true;clearPageReply();
  };

  function labelClose(label){
    $('hideCard').setAttribute('aria-label',label);
    $('hideCard').title=label;
  }
  function closeMic(){
    clearInterval(recordTimer);
    stream?.getTracks().forEach(t=>t.stop());stream=null;recorder=null;voiceMode=false;
    labelClose('Minimize');
  }
  function endVoice(send){
    clearInterval(recordTimer);
    if(!send){
      session++;if(recorder?.state==='recording')recorder.stop();
      closeMic();compose(focus,composeTarget);return;
    }
    if(recorder?.state==='recording'){
      $('finishVoice').disabled=true;
      $('listen').textContent='Transcribing…';
      recorder.stop();
    }
  }
  async function speak(fromToolbar){
    if(voiceMode||mustPair())return;
    if(fromToolbar)compose(observed());
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
      error('Microphone unavailable in this browser. Write your question in the pad.');return;
    }
    const turn=++session;voiceMode=true;
    show('recording','Dictate');
    labelClose('Cancel');
    $('finishVoice').disabled=true;
    $('listen').textContent='Waiting for microphone…';
    try{
      const source=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
      if(turn!==session){source.getTracks().forEach(t=>t.stop());return}
      stream=source;
      const kind=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported?.(t));
      recorder=new MediaRecorder(stream,{...(kind?{mimeType:kind}:{}),audioBitsPerSecond:64000});
      const segments=[];
      recorder.ondataavailable=e=>{if(e.data?.size)segments.push(e.data)};
      recorder.onstop=async()=>{
        if(turn!==session)return;
        const type=recorder?.mimeType;closeMic();voiceMode=true;
        try{
          const blob=new Blob(segments,{type});
          if(!blob.size||blob.size>2400000)throw Error('Recording too long or empty. Try a shorter question.');
          const id=token(),audio=pack(new Uint8Array(await blob.arrayBuffer()));
          pending.set(id,{packet:{type:'request',kind:'voice',id,audio},voice:true,target:composeTarget,obj:focus,last:0});
          $('listen').textContent='Transcribing on your Mac…';
          $('discard').onclick=()=>{pending.delete(id);voiceMode=false;compose(focus,composeTarget);$('discard').onclick=()=>endVoice(false)};
          await dispatch(id);
        }catch(e){voiceMode=false;compose(focus,composeTarget);error(e.message)}
      };
      recorder.onerror=()=>{session++;closeMic();compose(focus,composeTarget);error('Recording failed. Try again or write your question.')};
      recorder.start();
      $('discard').onclick=()=>endVoice(false);
      const started=Date.now();$('finishVoice').disabled=false;
      function elapsed(){
        const elapsed=Math.floor((Date.now()-started)/1000);
        $('listen').textContent='Listening · '+elapsed+' / 45 s';
        if(elapsed>=45)endVoice(true);
      }
      elapsed();recordTimer=setInterval(elapsed,350);
    }catch{
      if(turn!==session)return;
      closeMic();compose(focus,composeTarget);
      error('Allow microphone access or write your question.');
    }
  }
  $('speak').onclick=()=>speak(true);
  $('record').onclick=()=>speak(false);
  $('discard').onclick=()=>endVoice(false);
  $('finishVoice').onclick=()=>endVoice(true);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&recorder?.state==='recording')endVoice(false);
    if(!document.hidden)sayHello();
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    if(shown())$('hideCard').click();
    else clearPageReply();
  });
  function onLink(){
    const code=/^#pair=([0-9a-f]{64})$/.exec(location.hash)?.[1];
    if(!code)return false;
    history.replaceState(null,'',location.pathname+location.search);
    if(paired)note('This device is already connected.');
    else enroll(code);
    return true;
  }
  window.addEventListener('hashchange',onLink);
  const known=get('device'),draft=get('pending');
  if(!onLink()){
    if(isKey(known))attach(known);
    else if(isKey(draft?.code))enroll(draft.code);
  }
  return {close(){
    session++;closeMic();link?.close();bootstrap?.close();clearInterval(watchdog);clearInterval(pairTimer);
    pageResize.disconnect();cancelAnimationFrame(pinFrame);
    board.removeEventListener('scroll',scheduleOverlays);
    window.removeEventListener('resize',scheduleOverlays);
    viewport?.removeEventListener('resize',scheduleOverlays);
    viewport?.removeEventListener('scroll',scheduleOverlays);
  }};
}
