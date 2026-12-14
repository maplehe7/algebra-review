// Explicit, one-way screen for this worksheet only. No camera, microphone or display capture.
// A private BroadcastChannel handles two tabs; an authenticated PeerJS data channel handles remote viewers.
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(20)),n=>n.toString(16).padStart(2,'0')).join('');
const roomName=room=>'alg-review-3-'+room;
export const isView=location.hash.startsWith('#view=');
function localPipe(name){
  try{return new BroadcastChannel('algebra-view-'+name)}catch{return null}
}
function connect(id){
  return new window.Peer(id,{secure:true,host:'0.peerjs.com',port:443,path:'/',debug:0});
}
export function broadcast(snapshot,report){
  const room=token(),secret=token();
  const url=new URL(location.pathname,location.origin);
  url.hash='view='+room+'.'+secret;
  const bus=localPipe(secret),locals=new Map(),subscribers=new Set();
  let peer,started=false,stopped=false,timer,delay,remote=false;
  const count=()=>report({viewers:subscribers.size+locals.size,ready:remote,started});
  function send(message){
    if(stopped)return;
    if(locals.size)bus?.postMessage(message);
    for(const c of subscribers)if(c.open)c.send(message);
  }
  if(bus)bus.onmessage=({data})=>{
    if(!data||stopped||!data.who)return;
    if(data.type==='leave'){locals.delete(data.who);count();return}
    if(data.type!=='here')return;
    const fresh=!locals.has(data.who);
    locals.set(data.who,Date.now());
    if(fresh||data.sync){bus.postMessage(snapshot());count()}
  };
  function retry(){
    remote=false;
    if(stopped)return;
    count();clearTimeout(delay);delay=setTimeout(boot,5000);
  }
  function boot(){
    if(stopped)return;
    if(peer&&!peer.destroyed)peer.destroy();
    if(!window.Peer){retry();return}
    const self=peer=connect(roomName(room));
    self.on('open',()=>{if(self!==peer||stopped)return;started=remote=true;clearTimeout(delay);count()});
    self.on('connection',c=>{
      if(stopped||self!==peer||subscribers.size>=8){c.close();return}
      let auth=setTimeout(()=>c.close(),9000);
      c.on('data',data=>{
        if(stopped||!c.open)return;
        if(!subscribers.has(c)){
          // Only a holder of the fragment knows the second, independent token.
          if(data?.type!=='watch'||data.secret!==secret){c.close();return}
          clearTimeout(auth);subscribers.add(c);count();c.send(snapshot());
        }else if(data?.type==='resync')c.send(snapshot());
      });
      function drop(){clearTimeout(auth);subscribers.delete(c);if(!stopped)count()}
      c.on('close',drop);c.on('error',drop);
    });
    self.on('disconnected',()=>{if(self===peer)retry()});
    self.on('error',err=>{if(self===peer&&!stopped&&err.type!=='peer-unavailable')retry()});
  }
  boot();
  timer=setInterval(()=>{
    for(const [k,t] of locals)if(Date.now()-t>14000)locals.delete(k);
    send({type:'pulse'});count();
  },3000);
  return {url:String(url),send,active:()=>!!(locals.size+subscribers.size),
    close(){
      if(stopped)return;
      send({type:'end'});stopped=true;clearTimeout(delay);clearInterval(timer);
      bus?.close();const previous=peer;
      setTimeout(()=>previous?.destroy(),150);
    }};
}

export function watch(consume,state){
  const parts=/^#view=([a-f0-9]{40})\.([a-f0-9]{40})$/.exec(location.hash);
  if(!parts){state('Invalid viewer link',true);return {close(){}}}
  const [,room,secret]=parts,who=token(),bus=localPipe(secret);
  let peer,c,stop=false,source=null,last=0,retry,heartbeat,attempt,deadline;
  function close(){
    if(stop)return;
    stop=true;
    bus?.postMessage({type:'leave',who});
    bus?.close();clearTimeout(retry);clearInterval(heartbeat);clearTimeout(attempt);clearTimeout(deadline);
    c?.close();peer?.destroy();
  }
  function ingest(msg,via){
    if(stop||!msg||(source&&source!==via))return;
    if(msg.type==='end'){close();state('Sharing ended',true);return}
    if(!source&&msg.type!=='page')return;
    if(!source){
      source=via;clearTimeout(retry);clearTimeout(attempt);clearTimeout(deadline);
      if(via==='local')peer?.destroy();
      state('Live · View only');
    }
    last=Date.now();
    if(msg.type==='pulse')return;
    if(consume(msg)===false){
      if(via==='local')bus?.postMessage({type:'here',who,sync:true});
      else if(c?.open)c.send({type:'resync'});
    }
  }
  if(bus)bus.onmessage=e=>ingest(e.data,'local');
  function local(sync=false){
    if(!stop&&source!=='remote')bus?.postMessage({type:'here',who,sync});
  }
  function again(){
    if(stop||source==='local')return;
    if(source){state('Reconnecting…',true);source=null}
    clearTimeout(attempt);clearTimeout(retry);retry=setTimeout(remote,3000);
  }
  function remote(){
    if(stop||source)return;
    if(!window.Peer){again();return}
    const old=peer;
    const self=peer=connect('ar-v-'+token());
    old?.destroy();
    clearTimeout(attempt);
    attempt=setTimeout(()=>{if(self===peer&&!source)again()},11000);
    self.on('open',()=>{
      if(stop||self!==peer||source==='local')return;
      const pipe=c=self.connect(roomName(room),{reliable:true});
      pipe.on('open',()=>pipe.send({type:'watch',secret}));
      pipe.on('data',msg=>{if(c===pipe&&self===peer)ingest(msg,'remote')});
      pipe.on('close',()=>{if(self===peer)again()});
      pipe.on('error',()=>{if(self===peer)again()});
    });
    self.on('error',()=>{if(self===peer)again()});
  }
  local(true);
  retry=setTimeout(remote,450);
  deadline=setTimeout(()=>{if(!source&&!stop)state('Waiting for the writer…',true)},11000);
  heartbeat=setInterval(()=>{
    if(source&&Date.now()-last>16500){
      source=null;state('Reconnecting…',true);local(true);again()
    }else local();
  },3000);
  return {close};
}
