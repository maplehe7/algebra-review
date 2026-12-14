import {privateChannel,isKey,deviceKey,pack} from './private.js';
import {layout} from './positions.js';
import {line,clamp} from './ink.js';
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
function vector(tag){return document.createElementNS('http://www.w3.org/2000/svg',tag)}
function renderPaths(svg,strokes){
  svg.replaceChildren(...strokes.map(s=>{
    const p=vector('path');p.setAttribute('d',line(s));return p;
  }))
}
function initializePad(){
  const svg=$('pad');
  let strokes=[],drawing=null;
  function sync(){
    renderPaths(svg,strokes);
    $('writeHere').hidden=strokes.length>0;
    $('wipe').disabled=$('unwrite').disabled=!strokes.length;
  }
  function add(e){
    const r=svg.getBoundingClientRect(),x=Math.round(clamp(600*(e.clientX-r.left)/r.width,0,600)*10)/10;
    const y=Math.round(clamp(240*(e.clientY-r.top)/r.height,0,240)*10)/10;
    const pts=strokes.at(-1)[2],last=pts.at(-1);
    if(!last||Math.hypot(last[0]-x,last[1]-y)>.35)pts.push([x,y]);
  }
  svg.onpointerdown=e=>{
    if(drawing!==null||e.button!==0)return;
    e.preventDefault();svg.setPointerCapture(e.pointerId);drawing=e.pointerId;
    strokes.push([0,1.5,[]]);add(e);sync();
  };
  svg.onpointermove=e=>{
    if(e.pointerId!==drawing)return;
    const group=e.getCoalescedEvents?.();
    if(group?.length)for(const t of group)add(t);else add(e);
    svg.lastChild.setAttribute('d',line(strokes.at(-1)));
  };
  svg.onpointerup=e=>{if(e.pointerId===drawing){add(e);drawing=null;sync()}};
  svg.onlostpointercapture=svg.onpointercancel=e=>{if(e.pointerId===drawing)drawing=null};
  $('unwrite').onclick=()=>{if(drawing===null){strokes.pop();sync()}};
  function clear(){drawing=null;strokes=[];sync()}
  $('wipe').onclick=clear;
  return {clear,get:()=>strokes};
}
export function installQuestions({pages,observed,finish,note,choose,jump}){
  const pad=initializePad(),buttons=new Map(),pending=new Map();
  const lastItems=get('history',[]);let items=Array.isArray(lastItems)?lastItems:[];
  let focus,selected,screen,link,bootstrap,paired=false,alive=false,lastReply=0,pairTimer,watchdog;
  let recorder=null,stream=null,recordTimer,session=0,voiceMode=false,tick=0;
  const container=$('questions');
  const shown=()=>!container.hidden;
  function status(){
    $('desk').textContent=paired?(alive?'Private · Mac connected':'Waiting for your Mac…'):bootstrap?'Connecting this device…':'Private questions';
  }
  function error(msg=''){
    $('askError').textContent=msg;$('askError').hidden=!msg;
  }
  function show(id,title){
    screen=id;container.hidden=false;
    $('heading').textContent=title;
    for(const section of ['pairInfo','compose','recording','saved','previous'])$(section).hidden=section!==id;
    container.scrollTop=0;status();error();
  }
  function saveItems(){
    items=items.slice(0,80);
    if(!put('history',items)){
      if(!put('history',items.slice(0,25)))note('This browser can’t keep a copy of your latest answer.');
    }
    $('notes').hidden=!items.length;
    $('notes').textContent=items.length+' '+(items.length===1?'note':'notes');
    for(const [n,b] of buttons){
      const item=items.find(t=>t.number===n&&t.kind==='check');
      b.classList.toggle('waiting',!!item&&!item.answer&&!item.error);
      b.classList.toggle('done',!!item?.answer);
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
      if(selected===m.id&&shown()&&screen==='saved'){
        const line=$('saved').querySelector('.feedback');
        if(line)line.textContent='Sent to your Mac. Waiting for a reply…';
      }
      return;
    }
    if(m.type==='miss'){
      if(p?.packet){p.accepted=false;p.last=0;dispatch(m.id)}
      else if(i&&!i.answer){i.error='The last request did not finish. Send it again.';pending.delete(m.id);saveItems();if(selected===i.id&&shown())showItem(i)}
      return;
    }
    if(m.type!=='result')return;
    pending.delete(m.id);
    if(p?.voice){
      voiceMode=false;$('hideCard').textContent='Minimize';
      $('discard').onclick=()=>endVoice(false);
      if(!m.answer||m.error){
        show('compose',titleFor(focus));error(m.error||'Dictation failed. Try the keyboard microphone.');return;
      }
      $('words').value=[$('words').value,m.answer].filter(Boolean).join(' ');
      if(p.send)submit('ask',p.obj,p.number);
      else{show('compose',titleFor(focus));$('words').focus()}
      return;
    }
    if(!i||i.answer)return;
    if(m.error)i.error=clean(m.error);
    else if(m.answer)i.answer=clean(m.answer);
    saveItems();
    if(selected===m.id&&screen==='saved'&&shown())showItem(i);
    else if(screen==='previous'&&shown())historyView();
    else note(m.error?'Open your notes to retry.':'Answer ready in your notes.');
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
  function titleFor(obj,n=null){
    return n?'Problem '+n:obj.doc==='review'?'Review page '+obj.num:'Practice page '+obj.num;
  }
  function mustPair(){
    if(paired)return false;
    show('pairInfo',bootstrap?'Pairing this device':'Pair your device first');return true;
  }
  function showItem(item){
    selected=item.id;focus=pages.find(p=>p.id===item.page)||observed();
    show('saved',item.title);
    const area=$('saved');area.replaceChildren();
    if(item.text)area.append(el('p',item.text,'prompt'));
    if(item.drawing?.length){
      const ink=vector('svg');ink.setAttribute('viewBox','0 0 600 240');ink.setAttribute('class','qpreview');
      renderPaths(ink,item.drawing);area.append(ink);
    }
    area.append(el('div',item.answer||item.error||(alive?'Checking your work…':'Saved here. Waiting for your Mac to connect.'),'feedback'));
    const row=el('div',null,'answerNav');
    row.append(btn('All notes',historyView));
    if(item.error)row.append(btn('Retry',()=>{submit(item.kind,focus,item.number,item)}));
    else row.append(btn('Ask about this',()=>compose(focus,item.number)));
    area.append(row);
  }
  function historyView(){
    selected=null;show('previous','Questions and answers');
    const list=$('previous');list.replaceChildren();
    for(const q of items){
      const summary=(q.text||q.answer||q.error||'Waiting for an answer…').slice(0,70);
      const label=q.title+(q.answer?'':q.error?' · Retry':' · Pending');
      list.append(btn(label+' — '+summary,()=>{
        const obj=pages.find(p=>p.id===q.page);
        if(obj&&observed().id!==obj.id)jump(obj.doc,obj.num);
        showItem(q);
      }));
    }
  }
  function compose(obj,number=null){
    if(mustPair())return;
    finish();choose(obj);focus=obj;selected=null;
    const name=titleFor(obj,number);
    show('compose','Ask · '+name);$('send').dataset.num=number||'';
    $('willSend').textContent='Sends this page and all pages with handwriting to your chat. Replies stay in your notes.';
  }
  function submit(kind,obj,number=null,retry=null){
    if(mustPair()||!obj)return;
    if(recorder||stream){error('Finish dictating first.');return}
    finish();choose(obj);
    const drawing=kind==='check'?[]:retry?.drawing||pad.get();
    const text=kind==='check'?'':retry?.text||clean($('words').value);
    if(kind==='ask'&&!drawing.length&&!text){error('Write or dictate a question first.');return}
    const matching=items.find(t=>t.number===number&&t.kind==='check'&&!t.answer&&!t.error);
    if(kind==='check'&&matching){showItem(matching);return}
    const id=token(),work={};
    for(const p of pages)if(p.journal.strokes.length)work[p.id]=p.journal.strokes;
    const item={id,kind,title:titleFor(obj,number)+(kind==='check'?' · Check':''),number,page:obj.id,drawing,text};
    const packet={type:'request',kind,id,focus:obj.id,number,text,drawing,work};
    pending.set(id,{packet,last:0});
    if(retry)items=items.filter(old=>old.id!==retry.id);
    items.unshift(item);saveItems();
    if(kind==='ask'){pad.clear();$('words').value=''}
    showItem(item);dispatch(id);
  }
  for(const obj of pages.filter(p=>p.doc==='practice')){
    for(const [num,y,other] of layout[obj.num-1]){
      const b=el('button',null,'check'+(other?' right':''));
      b.style.top=((y-4.2)/792*100)+'%';
      b.setAttribute('aria-label','Check problem '+num);
      b.title='Check problem '+num;
      b.append(el('span','Check','wide'),el('span','✓','short'));
      b.onclick=()=>{if(!voiceMode)submit('check',obj,num)};
      buttons.set(num,b);obj.el.append(b);
    }
  }
  saveItems();
  $('ask').onclick=()=>{if(!voiceMode)compose(observed())};
  $('notes').onclick=()=>{if(!voiceMode)historyView()};
  $('send').onclick=()=>submit('ask',focus,Number($('send').dataset.num)||null);
  $('hideCard').onclick=()=>{
    if(voiceMode){$('discard').click();return}
    container.hidden=true;
  };


  function closeMic(){
    clearInterval(recordTimer);
    stream?.getTracks().forEach(t=>t.stop());stream=null;recorder=null;voiceMode=false;
    $('hideCard').textContent='Minimize';
  }
  function endVoice(send){
    clearInterval(recordTimer);
    if(!send){
      session++;if(recorder?.state==='recording')recorder.stop();
      closeMic();compose(focus);return;
    }
    if(recorder?.state==='recording'){
      $('finishVoice').disabled=true;
      $('listen').textContent='Transcribing…';
      recorder.stop();
    }
  }
  async function speak(auto=true){
    if(voiceMode||mustPair())return;
    if(auto)compose(observed());
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
      $('words').focus();error('Use the microphone on your keyboard to dictate in this browser.');return;
    }
    const turn=++session;voiceMode=true;
    show('recording','Dictate · '+titleFor(focus));
    $('hideCard').textContent='Cancel';
    $('finishVoice').disabled=true;$('finishVoice').textContent=auto?'Stop & send':'Transcribe';
    $('voiceHint').textContent=auto?'Stop & send asks your question with this page and every marked page. Your Mac transcribes the audio.':'Your Mac transcribes the audio. You can edit the words before sending.';
    $('listen').textContent='Allow microphone access to begin.';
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
          pending.set(id,{packet:{type:'request',kind:'voice',id,audio},voice:true,send:auto,number:Number($('send').dataset.num)||null,obj:focus,last:0});
          $('listen').textContent='Transcribing on your Mac…';
          $('discard').onclick=()=>{pending.delete(id);voiceMode=false;compose(focus);$('discard').onclick=()=>endVoice(false)};
          await dispatch(id);
        }catch(e){voiceMode=false;compose(focus);error(e.message)}
      };
      recorder.onerror=()=>{session++;closeMic();compose(focus);error('Recording failed. Try the keyboard microphone.')};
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
      closeMic();compose(focus);$('words').focus();
      error('Microphone unavailable. Allow microphone access or use keyboard dictation.');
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
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&shown())$('hideCard').click()});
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
  return {close(){session++;closeMic();link?.close();bootstrap?.close();clearInterval(watchdog);clearInterval(pairTimer)}};
}
