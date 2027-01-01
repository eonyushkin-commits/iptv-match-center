'use strict'

const {Worker}=require('worker_threads'),{join}=require('path')
const db=require('./store'), teams=require('./teams'), guide=require('./liveonsat'), playlist=require('./playlist')
const file=kind=>join(db.root,kind+'.json')
const read=kind=>db.readJson(file(kind),null)
const totals=events=>({events:events.length,broadcasts:events.reduce((sum,e)=>sum+e.broadcasts.length,0)})
function cached(){
  const data=read('guide')
  if(data?.v!==2||!Array.isArray(data.events)) return null
  const hide=guide.cachedExclusions()
  const events=data.events.filter(game=>!hide.has(game.tournament))
  if(events.length===data.events.length) return data
  return {...data,events,stats:{...data.stats,...totals(events)}}
}
function estimatedEnd(start,broadcasts){
  let latest=-Infinity
  for(const b of broadcasts){
    const stop=b.epg?.stop
    if(stop>=start+6300000&&stop<=start+guide.MATCH_MAX_MS) latest=Math.max(latest,stop)
  }
  return latest===-Infinity?start+7200000:latest
}
async function match(workerData,progress){
  const worker=new Worker(join(__dirname,'stage-worker.js'),{workerData})
  try{
    return await new Promise((resolve,reject)=>{
      worker.on('error',reject)
      worker.on('exit',code=>reject(Error('рабочий поток завершился с кодом '+code)))
      worker.on('message',msg=>{
        switch(msg.type){
          case 'progress':return progress(msg.text)
          case 'done':return resolve(msg.result)
          case 'error':return reject(Error(msg.message))
        }
      })
    })
  }finally{
    try{await worker.terminate()}catch{}
  }
}
function eventsFor(fixtures,channels,{links,extraBroadcasts}){
  const options=new Map(), events=[]
  for(const ch of channels){
    if(!ch.id) continue
    if(!options.has(ch.id)) options.set(ch.id,[])
    options.get(ch.id).push(ch)
  }
  for(const group of options.values()) group.sort((a,b)=>b.quality-a.quality)
  for(const {id,competition:tournament,home,away,start} of fixtures){
    const listings=new Map(), claims=extraBroadcasts.get(id)
    for(const e of links[id]?.epg||[]){
      const {title,start,stop,exact}=e
      listings.set(e.channelId,{title,start,stop,exact})
    }
    if(claims) for(const key of claims.keys()) if(!listings.has(key)) listings.set(key,null)
    if(!listings.size) continue
    const both=[],onlyEpg=[],onlyTv=[]
    for(const [channelId,epg] of listings){
      const claimed=claims?.has(channelId)
      const broadcaster=claimed?claims.get(channelId):null
      const sources=[]
      if(epg) sources.push('epg')
      if(claimed) sources.push('broadcaster')
      const list=options.get(channelId)||[]
      const name=list[0]?.name||channelId, streams=list.map(({name,url})=>({name,url}))
      const group=!epg?onlyTv:(claimed?both:onlyEpg)
      group.push({channelId,sources,epg,broadcaster,name,streams})
    }
    const broadcasts=both.concat(onlyEpg,onlyTv),end=estimatedEnd(start,broadcasts)
    if(end<=Date.now()) continue
    events.push({id,tournament,home,away,start,end,broadcasts})
  }
  return events.sort((a,b)=>a.start-b.start)
}
function save(fixtures,events,details){
  const stats={fixtures:fixtures.length,...totals(events),...details}
  const data={v:2,generatedAt:Date.now()}
  Object.assign(data,details.epgSkipped?{events,stats}:{stats,events})
  db.writeJson(file('guide'),data)
  return data
}
async function run(config,progress=()=>{}){
  const {channels,epgUrl:feed}=await playlist.load(config.playlistPath)
  const epgUrl=config.epgUrl||feed
  teams.ensureFile()
  progress('Загружаю матчи и телеканалы с LiveOnSat…')
  const {fixtures,stationsByCountry,warning}=await guide.schedule(6,config.disabledCompetitions,progress)
  if(!fixtures.length&&!warning) return save(fixtures,[],{epgSkipped:true})
  const aliases=teams.load(), saved=read('links')
  const stage=await match({
    epgUrl,cacheRoot:db.root,channels,fixtures,
    cachedLinks:saved?.v===2?saved:null,stationsByCountry,aliases
  },progress)
  const events=eventsFor(fixtures,channels,stage)
  const {stats,feedVersion,channelsKey,matcherKey,links:byFixture}=stage
  const message=[warning,stats.warning].filter(Boolean).join(' · ')
  const cutoff=Date.now()-guide.MATCH_MAX_MS
  if(!events.length&&message&&cached()?.events.some(x=>x.start>cutoff)) throw Error(message)
  if(!stats.epgUnavailable)
    db.writeJson(file('links'),{v:2,feedVersion,channelsKey,matcherKey,savedAt:Date.now(),byFixture})
  teams.recordCandidates(stage.candidates)
  return save(fixtures,events,{...stats,warning:message||null})
}

module.exports={run,cached,estimatedEnd}
