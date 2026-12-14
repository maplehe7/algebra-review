// Realtime Broadcast over TLS, no tables, history, or replay.
// Only a publishable browser key belongs here.
const address='wss://zmaxfhilfmldulravjtw.supabase.co/realtime/v1/websocket?apikey=sb_publishable_jNktCAufXcr4hk79OQierg_N_DVldky&vsn=1.0.0';
export function token(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
}
// Reassemble bounded messages larger than a single frame. A missed chunk
// expires, and the next viewer heartbeat will request a fresh full page.
export function relay(name,onMessage,onStatus){
  const topic='realtime:'+name,parts=new Map();
  let ws,dead=false,online=false,retry,beat,opening,ref=0,last=0,failures=0,hiddenSince=0;
  let packets=[],flushing;
  const update=x=>{if(x!==online){online=x;onStatus(x)}};
  function emit(event,payload,channel=topic){
    if(!ws||ws.readyState!==1)return false;
    ws.send(JSON.stringify({topic:channel,event,payload,ref:String(++ref),join_ref:channel===topic?'1':null}));
    return true;
  }
  function flush(){
    flushing=null;
    if(!online||!packets.length)return;
    if(ws?.bufferedAmount<600000){
      for(let k=0;k<3&&packets.length;k++){
        if(!emit('broadcast',{type:'broadcast',event:'sheet',payload:packets.shift()}))break;
      }
    }
    if(packets.length)flushing=setTimeout(flush,90);
  }
  function send(data,optional=false){
    if(!online||dead)return false;
    if(optional&&(packets.length||ws.bufferedAmount>80000))return false;
    const s=JSON.stringify(data),len=120000;
    if(s.length>len*60||packets.length>160)return false;
    if(s.length<len)packets.push({data});
    else{
      const id=token();
      for(let i=0;i<s.length;i+=len)packets.push({id,num:i/len,total:Math.ceil(s.length/len),chunk:s.slice(i,i+len)});
    }
    if(!flushing)flush();
    return true;
  }
  function receive(p){
    if(!p||typeof p!=='object')return;
    if(p.data&&typeof p.data==='object'){onMessage(p.data);return}
    const {id,num,total,chunk}=p;
    if(!/^[0-9a-f]{32}$/.test(id)||!Number.isInteger(total)||total<1||total>60||
       !Number.isInteger(num)||num<0||num>=total||typeof chunk!=='string'||chunk.length>120000)return;
    let group=parts.get(id);
    if(!group){
      if(parts.size>3)parts.delete(parts.keys().next().value);
      group={items:Array(total),count:0,time:Date.now()};parts.set(id,group);
    }
    if(group.items.length!==total||group.items[num]!==undefined)return;
    group.items[num]=chunk;
    if(++group.count===total){
      parts.delete(id);
      let data;try{data=JSON.parse(group.items.join(''))}catch{return}
      if(data&&typeof data==='object')onMessage(data);
    }
  }
  function disconnect(){
    const previous=ws;ws=null;
    clearInterval(beat);clearTimeout(opening);clearTimeout(flushing);clearTimeout(retry);
    flushing=null;packets=[];parts.clear();
    if(previous)try{previous.close()}catch{}
    update(false);
  }
  function lost(){
    disconnect();
    if(!dead)retry=setTimeout(connect,Math.min(8000,700*2**Math.min(failures++,4))+Math.random()*500);
  }
  function connect(){
    if(dead)return;
    disconnect();ref=0;
    try{ws=new WebSocket(address)}catch{lost();return}
    const socket=ws;
    opening=setTimeout(()=>{if(socket===ws&&!online)lost()},10000);
    socket.onopen=()=>{
      if(ws!==socket)return;
      emit('phx_join',{config:{broadcast:{self:false,ack:false},presence:{enabled:false},private:false}});
    };
    socket.onmessage=({data})=>{
      if(ws!==socket||typeof data!=='string'||data.length>1000000)return;
      let m;try{m=JSON.parse(data)}catch{return}
      last=Date.now();
      if(m.topic==='phoenix')return;
      if(m.topic!==topic)return;
      if(m.event==='phx_reply'&&m.ref==='1'&&!online){
        if(m.payload?.status!=='ok'){lost();return}
        failures=0;clearTimeout(opening);
        beat=setInterval(()=>{
          const now=Date.now();
          for(const [n,g] of parts)if(now-g.time>18000)parts.delete(n);
          if(now-last>33000){lost();return}
          emit('heartbeat',{},'phoenix');
        },12000);
        update(true);
      }else if(m.event==='broadcast'&&m.payload?.event==='sheet'&&online)receive(m.payload.payload);
      else if(m.event==='phx_close'||m.event==='phx_error'||m.event==='system'&&m.payload?.status==='error')lost();
    };
    socket.onclose=socket.onerror=()=>{if(socket===ws)lost()};
  }
  const resume=()=>{
    if(globalThis.document?.hidden){hiddenSince=Date.now();return}
    if(!online||Date.now()-last>17000||hiddenSince&&Date.now()-hiddenSince>12000)connect();
    else emit('heartbeat',{},'phoenix');
    hiddenSince=0;
  };
  globalThis.addEventListener?.('online',resume);
  globalThis.document?.addEventListener('visibilitychange',resume);
  connect();
  return {send,ready:()=>online,close(){
    if(dead)return;dead=true;
    clearTimeout(retry);globalThis.removeEventListener?.('online',resume);
    globalThis.document?.removeEventListener('visibilitychange',resume);
    disconnect();
  }};
}
