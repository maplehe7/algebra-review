import {relay,token} from './relay.js';
import {valid} from './ink.js';
const channel='algebra-live-one';
const isId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id);
const now=()=>Date.now();
export function broadcast(snapshot,status,conflict){
  const writer=token(),guests=new Map();
  let ready=false,closed=false,active=false,previous=null,delayed=null,coalesce,lastFrame=0,lastSnapshot=0;
  const update=()=>status({ready:active&&ready,viewers:guests.size});
  function state(){
    if(ready&&active)socket.send({type:'live',writer,seq:snapshot().seq});
  }
  function full(){
    if(!active||!ready||!guests.size)return;
    clearTimeout(coalesce);coalesce=null;delayed=null;
    const page=snapshot();
    if(socket.send({...page,writer})){previous=page;lastSnapshot=now()}
  }
  function deliver(){
    coalesce=null;
    if(!active||!ready||!guests.size||!delayed)return;
    const page=delayed;delayed=null;
    if(!previous||previous.doc!==page.doc||previous.page!==page.page){full();return}
    let i=0;
    while(i<page.strokes.length&&i<previous.strokes.length&&page.strokes[i]===previous.strokes[i])i++;
    const sent=socket.send({type:'tail',writer,base:previous.seq,seq:page.seq,keep:i,add:page.strokes.slice(i)});
    previous=sent?page:null;
  }
  function send(m){
    if(!active||!ready||!guests.size)return;
    if(m.type==='ink'){
      if(now()-lastFrame>=90&&!delayed&&m.stroke?.[2]?.length<=4000){
        lastFrame=now();socket.send({...m,writer},true);
      }
      return;
    }
    if(m.type!=='page')return;
    delayed=m;
    if(!coalesce)coalesce=setTimeout(deliver,45);
  }
  function close(){
    if(closed)return;
    closed=true;
    if(active)socket.send({type:'end',writer});
    clearInterval(tick);clearTimeout(coalesce);clearTimeout(admit);
    active=false;guests.clear();setTimeout(()=>socket.close(),180);
  }
  let admit;
  const socket=relay(channel,m=>{
    if(closed)return;
    if(m.type==='probe'&&active){state();return}
    if(m.type==='live'&&isId(m.writer)&&m.writer!==writer){
      if(!active||writer>m.writer){close();conflict()}
      else state();
      return;
    }
    if(!active||!isId(m.viewer))return;
    if(m.type==='leave'){guests.delete(m.viewer);update();return}
    if(m.type!=='here'||(!guests.has(m.viewer)&&guests.size>=16))return;
    const first=!guests.has(m.viewer);
    guests.set(m.viewer,now());update();
    if(first||m.sync||m.seq!==snapshot().seq){
      if(now()-lastSnapshot>220)full();else if(first)setTimeout(full,240);
    }
  },ok=>{
    if(closed)return;
    clearTimeout(admit);ready=ok;previous=null;guests.clear();active=false;update();
    if(!ok)return;
    socket.send({type:'probe',writer});
    admit=setTimeout(()=>{if(!closed&&ready){active=true;update();state()}},620);
  });
  const tick=setInterval(()=>{
    for(const [id,t] of guests)if(now()-t>15500)guests.delete(id);
    if(active){state();update()}
  },4200);
  return {close,send,active:()=>active&&!!guests.size};
}
export function watch(consume,state){
  const viewer=token();
  let source=null,last=0,page=null,stopped=false,connected=false,lastAsk=0;
  function reset(label){source=null;page=null;last=0;state(label,true)}
  function ask(sync=false){
    if(!connected||stopped)return;
    if(sync&&now()-lastAsk<160)return;
    lastAsk=now();socket.send({type:'here',viewer,seq:page?.seq??-1,sync});
  }
  function consumePage(m){
    if(!Number.isSafeInteger(m.seq)||!['practice','review'].includes(m.doc)||!Number.isInteger(m.page)||m.page<1||m.page>(m.doc==='practice'?15:5)||!valid(m.strokes))return;
    if(consume(m)!==true)return;
    last=now();source=m.writer;page=m;
  }
  const socket=relay(channel,m=>{
    if(stopped||!isId(m.writer)||source&&m.writer!==source)return;
    if(m.type==='live'){
      if(!source||m.seq!==page?.seq)ask(true);
      if(source)last=now();
    }else if(m.type==='page')consumePage(m);
    else if(source&&m.type==='end')reset('Sharing stopped');
    else if(source&&m.type==='ink'&&page?.seq===m.seq&&valid([m.stroke])){last=now();consume(m)}
    else if(source&&m.type==='tail'){
      if(!page||page.seq!==m.base||!Number.isInteger(m.keep)||m.keep<0||m.keep>page.strokes.length||!valid(m.add)){ask(true);return}
      consumePage({...page,seq:m.seq,strokes:page.strokes.slice(0,m.keep).concat(m.add)});
    }
  },ready=>{
    if(stopped)return;
    connected=ready;
    reset(ready?'Waiting for Go live…':'Reconnecting…');if(ready)ask(true);
  });
  const tick=setInterval(()=>{
    if(source&&now()-last>13500)reset('Waiting for the worksheet to resume…');
    ask();
  },4000);
  return {close(){if(stopped)return;stopped=true;clearInterval(tick);socket.send({type:'leave',viewer});socket.close()}};
}
