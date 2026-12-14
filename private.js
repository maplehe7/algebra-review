import {token,relay} from './relay.js';
export const encoder=new TextEncoder();
export const deviceKey=()=>token()+token();
export const isKey=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
export function pack(bytes){
  let s='';
  for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
const unpack=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const hex=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
async function zip(data,decompress=false){
  const s=decompress?new DecompressionStream('gzip'):new CompressionStream('gzip');
  const reader=new Blob([data]).stream().pipeThrough(s).getReader();
  const chunks=[];let total=0;
  for(;;){
    const {value,done}=await reader.read();if(done)break;
    if((total+=value.length)>26000000){reader.cancel();throw new Error('Oversize message')}
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
// Realtime transports encrypted messages. The private key never appears in a room name or in a server request.
export async function privateChannel(secret,role,incoming,report){
  if(!isKey(secret))throw Error('Invalid key');
  const key=await crypto.subtle.importKey('raw',hex(secret),'AES-GCM',false,['encrypt','decrypt']);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode('study-room-2-'+secret)));
  const name='study-'+Array.from(digest.slice(0,20),c=>c.toString(16).padStart(2,'0')).join('');
  const seen=new Set(),remote=role==='paper'?'desk':'paper';
  const aad=(side,z)=>encoder.encode(name+'/'+side+'/'+z);
  const socket=relay(name,async packet=>{
    try{
      const {iv,box,z}=packet;
      if(typeof iv!=='string'||iv.length!==16||typeof box!=='string'||box.length>6300000||seen.has(iv)||![0,1].includes(z))return;
      let clear=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(iv),additionalData:aad(remote,z)},key,unpack(box)));
      if(seen.has(iv))return;
      seen.add(iv);if(seen.size>1500)seen.delete(seen.values().next().value);
      if(z)clear=await zip(clear,true);
      const msg=JSON.parse(new TextDecoder().decode(clear));
      if(!Number.isFinite(msg?.time)||Math.abs(Date.now()-msg.time)>180000||!msg.data)return;
      incoming(msg.data);
    }catch{}
  },report);
  return {
    ready:socket.ready,close:socket.close,
    async send(data){
      if(!socket.ready())return false;
      let body=encoder.encode(JSON.stringify({time:Date.now(),data}));
      if(body.length>26000000)throw Error('The work is too large to send in one question.');
      const z=body.length>9000&&typeof CompressionStream!=='undefined'&&role==='paper'?1:0;
      if(z)body=await zip(body);
      if(body.length>4500000)throw Error('The work is too large to send in one question.');
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(role,z)},key,body));
      return socket.send({iv:pack(iv),box:pack(cipher),z});
    }
  };
}
