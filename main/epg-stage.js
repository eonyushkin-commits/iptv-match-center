'use strict'

const db=require('./store'), index=require('./epg/index'), matcher=require('./link')
const tv=require('./broadcasters'), {formsFor}=require('./teams')
const width=matcher.WINDOW_MS

function reconcile(claims,games,confirmed,programmes,names){
  const slots=new Map(), starts=new Map()
  for(const game of games){
    starts.set(game.id,game.start)
  }
  for(const p of programmes){
    if(!slots.has(p.channelId)) slots.set(p.channelId,[])
    slots.get(p.channelId).push(p)
  }
  function conflict(id,channel){
    const start=starts.get(id), list=slots.get(channel)
    if(!starts.has(id)||!list) return false
    const relevant=[]
    let sport=false
    for(let i=index.firstAtOrAfter(list,start-width);i<list.length;i++){
      const p=list[i]
      if(p.start>start+width) break
      relevant.push(p)
      if(matcher.isOtherSport(p.title)){
        if(p.start<=start&&(p.stop??p.start+width)>start) sport=true
        if(p.start>start&&p.start<start+width) sport=true
      }
    }
    if(!relevant.length||sport) return sport
    for(const g of games){
      if(g.id!==id&&matcher.fromEpg(relevant,{...g,start},names.get(g.id)).length) return true
    }
    return false
  }
  tv.dropUnsound(claims,games,(id,ch)=>confirmed.get(String(id))?.has(ch)||false,conflict)
}
exports.run=async(input,progress=()=>{})=>{
  const {epgUrl,channels,fixtures,aliases,cachedLinks:cache,stationsByCountry:stations}=input
  db.setRoot(input.cacheRoot)
  let data
  if(epgUrl){
    try{data=await index.get(epgUrl,channels,progress)}
    catch(e){if(!stations?.size) throw e}
  }
  const candidates=new Map(), links={}
  if(!data){
    const extraBroadcasts=tv.claimsFromStations(stations||new Map(),channels,fixtures)
    const none=()=>false
    tv.dropUnsound(extraBroadcasts,fixtures,none,none)
    if(fixtures.length&&!extraBroadcasts.size) throw Error('EPG недоступен, в ТВ-гиде не нашлось каналов плейлиста')
    const stats={epgUnavailable:true,warning:'EPG недоступен, каналы только по LiveOnSat'}
    return {links,extraBroadcasts,candidates,stats}
  }
  const {feedVersion,channelsKey,rows,stats:{total:epgProgrammes,reused:indexReused}}=data
  let warning=null
  if(!epgProgrammes){
    warning='в EPG нет ни одного канала плейлиста — похоже, фид не от этого плейлиста'
    progress(warning)
  }
  const programmes=index.window(rows,fixtures.map(x=>x.start),width)
  const names=new Map()
  for(const f of fixtures) names.set(f.id,{
    home:formsFor(aliases,f.home,f.homeShort),away:formsFor(aliases,f.away,f.awayShort)
  })
  const matcherKey=matcher.matcherKey(aliases)
  const valid=cache&&cache.matcherKey===matcherKey&&cache.channelsKey===channelsKey&&cache.feedVersion===feedVersion
  const stats={epgProgrammes,indexReused,matched:0,reusedLinks:0,warning}
  for(const game of fixtures){
    const {id,start}=game
    const old=valid&&cache.byFixture?.[id]
    if(old&&old.start===start){
      links[id]=old
      stats.reusedLinks++
    }else{
      const epg=matcher.fromEpg(programmes,game,names.get(id),candidates)
      links[id]={start,epg}
      if(++stats.matched%25===0) progress('Сопоставляю с каналами… '+stats.matched)
    }
  }
  const confirmed=new Map()
  for(const id of Object.keys(links)){
    const channels=new Set(links[id].epg.map(programme=>programme.channelId))
    confirmed.set(id,channels)
  }
  let extraBroadcasts=new Map()
  if(stations?.size){
    extraBroadcasts=tv.claimsFromStations(stations,channels,fixtures)
    reconcile(extraBroadcasts,fixtures,confirmed,programmes,names)
  }
  return {links,feedVersion,channelsKey,matcherKey,extraBroadcasts,candidates,stats}
}
