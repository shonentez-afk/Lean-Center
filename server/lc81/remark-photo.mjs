// Narrow, bounded RGB/RGBA PNG; strip metadata and rebuild validated chunks.
import {inflateSync,deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PilotError} from '../lc74-store.mjs';
export const REMARK_PHOTO_MAX=256*1024,REMARK_PHOTO_TOTAL=4*1024*1024;
const signature=Buffer.from('89504e470d0a1a0a','hex');
const invalid=()=>new PilotError(422,'Фото не подтверждено: требуется безопасный PNG до 256 КБ');
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crc(b){let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function chunk(type,data){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,b.length-4)),b.length-4);return b}
export const photoDigest=b=>createHash('sha256').update(b).digest('hex');
export function sanitizeRemarkPhoto(value){
 if(value===null)return null;
 if(typeof value!=='string'||value.length>Math.ceil(REMARK_PHOTO_MAX/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/).test(value))throw invalid();
 const b=Buffer.from(value,'base64');
 if(b.length>REMARK_PHOTO_MAX||b.toString('base64')!==value||!b.subarray(0,8).equals(signature))throw invalid();
 let offset=8,header=null,end=false,seenData=false,closedData=false,width=0,height=0,channels=0;
 const compressed=[];
 while(offset<b.length){
  if(offset+12>b.length)throw invalid();
  const length=b.readUInt32BE(offset),next=offset+12+length;
  if(next>b.length)throw invalid();
  const type=b.toString('ascii',offset+4,offset+8),data=b.subarray(offset+8,next-4);
  if(!/^[A-Za-z]{4}$/.test(type)||crc(b.subarray(offset+4,next-4))!==b.readUInt32BE(next-4))throw invalid();
  if(!header&&type!=='IHDR')throw invalid();
  if(type==='IHDR'){
   if(header||length!==13)throw invalid();
   width=data.readUInt32BE(0);height=data.readUInt32BE(4);channels=data[9]===2?3:data[9]===6?4:0;
   if(!width||!height||width>640||height>640||data[8]!==8||!channels||data[10]||data[11]||data[12])throw invalid();
   header=Buffer.from(data);
  }else if(type==='IDAT'){
   if(closedData)throw invalid();seenData=true;compressed.push(data);
  }else if(type==='IEND'){
   if(length||!seenData||next!==b.length)throw invalid();end=true;
  }else{
   if(type[0]===type[0].toUpperCase()||['acTL','fcTL','fdAT'].includes(type))throw invalid();
   if(seenData)closedData=true;
  }
  offset=next;
 }
 if(!header||!end)throw invalid();
 const stride=1+width*channels,size=stride*height;
 let raw;try{raw=inflateSync(Buffer.concat(compressed),{maxOutputLength:size})}catch{throw invalid()}
 if(raw.length!==size)throw invalid();
 for(let i=0;i<raw.length;i+=stride)if(raw[i]>4)throw invalid();
 const bytes=Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
 if(bytes.length>REMARK_PHOTO_MAX)throw invalid();
 return {bytes,sha256:photoDigest(bytes),size:bytes.length};
}
