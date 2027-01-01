'use strict'

const store=require('../store'),feed=require('./feed'),fs=require('fs'),{join}=require('path')
const symbols={lt:'<',gt:'>',amp:'&',apos:"'",quot:'"'}
function entity(raw,key){
  if(key[0]!=='#') return symbols[key.toLowerCase()]??raw
  return String.fromCodePoint(key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):+key.slice(1))
}
exports.decodeEntities=s=>s.replace(/&(\w+|#\d+|#x[\da-f]+);/gi,entity)
function parseTime(s){
  const m=/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*(?:([+-])(\d\d)(\d\d))?/.exec(s)
  if(!m) return null
  let time=Date.UTC(+m[1],m[2]-1,+m[3],+m[4],+m[5],+m[6])
  if(m[7]) time+=(m[8]*60+Number(m[9]))*(m[7]==='-'?60000:-60000)
  return time
}
exports.parseTime=parseTime
const opening=Buffer.from('<programme'), closing=Buffer.from('</programme>')
const boundaries=new Set([9,10,13,32,62])
exports.build=(source,channelIds)=>{
  const data=Buffer.isBuffer(source)?source:Buffer.from(source,'utf8')
  const ids=channelIds instanceof Set?channelIds:new Set(channelIds), rows=[]
  let total=0,cursor=0
  while(cursor<data.length){
    const offset=data.indexOf(opening,cursor)
    if(offset<0) break
    cursor=data.indexOf(62,offset)+1
    if(!cursor) break
    const begin=offset+opening.length
    if(!boundaries.has(data[begin])) continue
    const header=data.toString('utf8',begin,cursor-1)
    const id=/channel="([^"]*)"/.exec(header)?.[1]||''
    if(!ids.has(id)) continue
    const start=parseTime(/start="([^"]*)"/.exec(header)?.[1]||'')
    if(start===null) continue
    total++
    const end=data.indexOf(closing,cursor)
    if(end<0) break
    const body=data.toString('utf8',cursor,end)
    cursor=end+closing.length
    const text=/<title[^>]*>([\s\S]*?)<\/title>/.exec(body)?.[1]?.replace(/\s+/g,' ').trim()
    if(!text) continue
    const stop=parseTime(/stop="([^"]*)"/.exec(header)?.[1]||'')
    rows.push([id,start,stop,exports.decodeEntities(text)])
  }
  return {rows:rows.sort((x,y)=>x[1]-y[1]),total,channelCount:ids.size}
}
exports.channelsKey=ids=>feed.key(Array.from(ids).sort().join('\n'))
exports.indexPath=url=>join(store.root,'epg-index-'+feed.key(url)+'.json')
exports.pruneIndexes=keep=>{
  let entries
  try{entries=fs.readdirSync(store.root)}catch{return}
  for(const entry of entries){
    const key=/^epg-index-([a-f0-9]+)\.json$/.exec(entry)?.[1]
    if(!key) continue
    const file=join(store.root,entry)
    if(file!==keep&&!fs.existsSync(feed.pathForKey(key))) try{fs.unlinkSync(file)}catch{}
  }
}
exports.get=async(url,channels,progress=()=>{})=>{
  const ids=new Set()
  for(const ch of channels) if(ch.id) ids.add(ch.id)
  const channelsKey=exports.channelsKey(ids), path=exports.indexPath(url)
  exports.pruneIndexes(path)
  const version=feed.cachedVersion(url)
  let index=version&&store.readJson(path,null)
  const reused=index?.v===1&&index.channelsKey===channelsKey&&index.feedVersion===version
  if(reused) progress('Беру разобранный EPG из индекса…')
  else{
    progress('Скачиваю EPG…')
    const data=await feed.load(url)
    progress('Разбираю фид…')
    const {rows,total,channelCount}=exports.build(data.xml,ids)
    index={v:1,feedVersion:data.version,channelsKey,builtAt:Date.now(),channels:channelCount,total,rows}
    store.writeJson(path,index,{pretty:false})
  }
  const {rows,feedVersion,total}=index
  return {rows,feedVersion,channelsKey,stats:{channels:index.channels,total,reused}}
}
function lower(list,target,startOf=p=>p.start){
  let base=0,n=list.length
  while(n){
    const half=n>>>1, i=base+half
    if(startOf(list[i])<target){
      base=i+1
      n-=half+1
    }else n=half
  }
  return base
}
exports.firstAtOrAfter=lower
const time=row=>row[1]
exports.window=(rows,kickoffs,width)=>{
  const result=[]
  let next=0
  for(const t of Array.from(kickoffs).filter(Number.isFinite).sort((a,b)=>a-b)){
    if(next===rows.length) break
    if(rows[next][1]<t-width) next=lower(rows,t-width,time)
    while(next<rows.length&&rows[next][1]<=t+width){
      const row=rows[next++]
      result.push({channelId:row[0],start:row[1],stop:row[2],title:row[3]})
    }
  }
  return result
}
