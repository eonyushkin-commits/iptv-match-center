'use strict'

const fs=require('fs'), path=require('path'), zlib=require('zlib'), store=require('../store')
const expand=require('util').promisify(zlib.gunzip)
const ttl=21600000
exports.key=value=>require('crypto').createHash('sha1').update(value).digest('hex').substring(0,16)
exports.pathForKey=id=>path.join(store.root,'epg-'+id+'.xml.gz')
exports.cachePath=url=>exports.pathForKey(exports.key(url))
exports.cachedVersion=url=>{
  try{
    const {mtimeMs}=fs.statSync(exports.cachePath(url))
    if(Date.now()-mtimeMs<ttl) return String(mtimeMs)
  }catch{}
  return null
}
async function extract(data){
  const bytes=await expand(data)
  if(bytes[0]===60) return bytes
  for(let pos=0;pos+512<=bytes.length;){
    const header=bytes.subarray(pos,pos+512)
    if(!header.some(Boolean)) break
    const length=parseInt(header.toString('ascii',124,136).split('\0')[0],8)||0
    pos+=512
    if(length<0) break
    if(length&&(header[156]===48||!header[156])) return bytes.subarray(pos,pos+length)
    pos+=512*Math.ceil(length/512)
  }
  throw Error('Не удалось распаковать EPG-фид (неизвестный формат архива)')
}
async function download(url){
  const abort=new AbortController()
  let timer=setTimeout(()=>abort.abort(Error('EPG-фид не отвечает 45 с: '+url)),45000)
  let response
  try{response=await fetch(url,{signal:abort.signal,redirect:'follow'})}
  finally{clearTimeout(timer)}
  if(!response.ok) throw Error('HTTP '+response.status+' '+url)
  const stream=response.body.getReader(), parts=[]
  try{
    while(true){
      const timeout=new Promise((_,fail)=>{
        timer=setTimeout(()=>fail(Error('EPG-фид молчит дольше 45 с: '+url)),45000)
      })
      try{
        const part=await Promise.race([stream.read(),timeout])
        if(part.done) break
        parts.push(part.value)
      }finally{clearTimeout(timer)}
    }
  }catch(e){
    try{await stream.cancel()}catch{}
    throw e
  }
  return Buffer.concat(parts)
}
exports.load=async url=>{
  const target=exports.cachePath(url)
  try{
    for(const entry of fs.readdirSync(store.root)){
      if(!/^epg-[a-f0-9]+\.xml\.gz$/.test(entry)) continue
      const old=path.join(store.root,entry)
      try{
        if(old!==target&&Date.now()-fs.statSync(old).mtimeMs>=ttl) fs.unlinkSync(old)
      }catch{}
    }
  }catch{}
  const version=exports.cachedVersion(url)
  if(version){
    try{return {version,xml:await extract(fs.readFileSync(target))}}
    catch{try{fs.unlinkSync(target)}catch{}}
  }
  const bytes=await download(url)
  const data=bytes[0]===31&&bytes[1]===139?bytes:zlib.gzipSync(bytes)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.writeFileSync(target,data)
  const xml=await extract(data)
  return {xml,version:String(fs.statSync(target).mtimeMs)}
}
