'use strict'

const db=require('./store'), {join}=require('path')
const {competitionGroups,competitionNames,competitionFor}=require('./competitions')
const {decodeEntities}=require('./epg/index')
const markets={
  UK:'GB',USA:'US',Canada:'CA',NZ:'NZ',HK:'HK',Brazil:'BR',Argentina:'AR',
  Polska:'PL',Czech:'CZ',Cesko:'CZ',Deutschland:'DE',Deutsch:'DE',France:'FR',Italia:'IT',
  Portugal:'PT',España:'ES',Espana:'ES',Belgium:'BE',Nederland:'NL',Sverige:'SE',Suomi:'FI',
  Danmark:'DK',Norge:'NO',Hrvatska:'HR',Srbija:'RS',Slovenija:'SI',Albania:'AL',Türkiye:'TR',
  Israel:'IL',Romania:'RO',Hungary:'HU',Hellas:'GR',Georgia:'GE',Qazaqstan:'KZ',Ukraine:'UA',
  Belarus:'BY',Russia:'RU'
}
const brands=Object.entries({
  GB:/^(?:Sky Sports|TNT Sports|BBC One|BBC Two|ITV[14])\b/i,
  RU:/^(?:Матч!|Match(?:!| TV| Premier| Football))/i,
  BG:/^Diema Sport\b/i,ES:/^Movistar\b/i,AZ:/^Idman TV\b/i,FR:/^Canal\+ Sport 360\b/i,
  SE:/^V Sport Premium\b/i,US:/^NBC Sports Network\b/i,PT:/^Benfica TV\b/i
})
function addStation(list,raw){
  let name=decodeEntities(raw).replaceAll('📺','').trim()
  if(/\$|\b(?:OTT|online|streaming|digital exclusive|app)\b/i.test(name)) return
  let country='US'
  if(!/^USA Network\b/i.test(name)){
    const parts=name.split(/\s+/)
    const at=parts.findIndex(x=>Object.hasOwn(markets,x))
    if(at<0) country=brands.find(([,pattern])=>pattern.test(name))?.[0]
    else country=markets[parts.splice(at,1)[0]]
    if(!country) return
    name=parts.join(' ').replace(/^Sport TV(?=\d)/i,'Sport TV ')
      .replace(/^Arena Premium (?=\d)/i,'Arena Sport Premium ')
  }
  if(!list.some(s=>s.name===name&&s.country===country)) list.push({country,name})
}
function parse(html){
  const found=new Map()
  const chunks=html.split(/<span\s+class\s*=\s*['"]?comp_head['"]?\s*>/i)
  for(let i=1;i<chunks.length;i++){
    const block=chunks[i]
    const stamp=/class=['"]fLeft_time_live dynamic-time['"]\s+data-timestamp=['"](\d{10})['"]/i.exec(block)
    if(!stamp) continue
    const start=+stamp[1]*1000
    const competition=competitionFor(decodeEntities(block.split('</span>')[0].trim()),start)
    const match=/<div\s+class\s*=\s*['"]?fLeft\b[^>]*>([^<>]+)<\/div>/i.exec(block)
    if(!competition||!match) continue
    const sides=decodeEntities(match[1]).replace(/&nbsp;|\s+/gi,' ').trim().split(/\s+v(?:s\.?)?\s+/i)
    const [home,away]=sides
    if(!home||!away||sides.length!==2) continue
    const id=JSON.stringify([competition,start,home,away])
    if(!found.has(id)) found.set(id,{id,competition,start,home,away,stations:[]})
    const section=block.substring(stamp.index)
    const end=section.search(/class="fLeft_time_(?!live)|<!--\s*around all tables of a channel type [^>]*ENDS/)
    const live=end<0?section:section.slice(0,end)
    for(const [,label] of live.matchAll(/onmouseout="return nd\(\);">\s*([^<>]+)<\/a>/gi))
      addStation(found.get(id).stations,label)
  }
  if(!found.size) throw Error('не распознано расписание турниров')
  return Array.from(found.values())
}
exports.parse=parse
const site='https://liveonsat.com/'
function dateQuery(prefix,time){
  const [y,m,d]=new Date(time).toISOString().substring(0,10).split('-')
  return prefix+'_dd='+d+'&'+prefix+'_mm='+m+'&'+prefix+'_yyyy='+y
}
exports.scheduleUrl=(a,b)=>site+'2day.php?'+dateQuery('start',a)+'&'+dateQuery('end',b)+'&postponed=0'
const span=exports.MATCH_MAX_MS=9000000, day=86400000, ttl=day/8
const categories=Object.entries({
  'womens-televised-football':'Женские турниры',
  'international-underage-all-football':'Молодёжные турниры'
})
const file=key=>join(db.root,key+'.json')
const read=key=>db.readJson(file(key),null)
const nonempty=x=>typeof x==='string'&&x.trim()
const known=x=>Array.isArray(x?.competitions)?x.competitions:[]
function category(key){
  const data=read(key)
  if(Number.isFinite(data?.at)&&Array.isArray(data.names)&&data.names.length&&data.names.every(nonempty))
    return data
  return {names:[]}
}
exports.cachedExclusions=()=>new Set(categories.flatMap(([k])=>category(k).names))
exports.settingsGroups=(disabled=[])=>{
  const omit=exports.cachedExclusions()
  const result={}
  for(const [key,names] of Object.entries(competitionGroups)){
    const show=names.filter(x=>!omit.has(x))
    if(show.length) result[key]=show
  }
  const additional=new Set([...known(read('stations')),...disabled])
  const other=[...additional].filter(x=>nonempty(x)&&!omit.has(x)&&!competitionNames.includes(x))
  if(other.length) result['Другие турниры']=other.sort((x,y)=>x.localeCompare(y,'en'))
  return result
}
async function request(url,timeout=25000){
  const response=await fetch(url,{signal:AbortSignal.timeout(timeout)})
  if(!response.ok) throw Error('HTTP '+response.status)
  return parse(await response.text())
}
const union=(old,rows)=>Array.from(new Set(old.concat(rows.map(x=>x.competition))))
async function refresh([key,label],at){
  const prev=category(key)
  if(at>=prev.at&&at-prev.at<ttl) return prev
  let names=prev.names
  const prefix=label+' — '
  try{names=union(names,await request(site+key+'.php'))}
  catch{return {names,warning:prefix+(names.length?'список из кэша':'фильтр временно недоступен')}}
  try{db.writeJson(file(key),{at,names})}
  catch{return {names,warning:prefix+'не удалось сохранить список'}}
  return {names}
}
function valid(row){
  return Number.isFinite(row?.start)&&['id','competition','home','away'].every(k=>typeof row[k]==='string')
    &&Array.isArray(row.stations)&&row.stations.every(x=>typeof x?.name==='string'&&typeof x.country==='string')
}
const timedOut=e=>e?.name==='TimeoutError'||e?.cause?.code==='UND_ERR_CONNECT_TIMEOUT'
async function guide(at,end,progress){
  const path=file('stations')
  const saved=db.readJson(path,null), source='LiveOnSat', v=3
  const good=saved?.source===source&&saved.v===v&&Number.isFinite(saved.at)&&saved.at<=at
    &&Array.isArray(saved.rows)&&saved.rows.length&&saved.rows.every(valid)
  const age=good?at-saved.at:Infinity
  if(age<ttl) return {rows:saved.rows}
  let rows
  const from=at-span
  const url=exports.scheduleUrl(from,end+18000000)
  const canReuse=age<day&&saved.rows.some(r=>r.start>from)
  try{
    try{rows=await request(url)}
    catch(e){
      if(canReuse||!timedOut(e)) throw e
      progress('LiveOnSat не ответил вовремя. Повторно загружаю расписание…')
      rows=await request(url,45000)
    }
    if(!rows.some(r=>r.start>from&&r.start<=end+ttl+day)) throw Error('нет матчей в запрошенном периоде')
  }catch(e){
    if(canReuse)
      return {rows:saved.rows,warning:'LiveOnSat недоступен, расписание из кэша'}
    if(timedOut(e)) throw Error('LiveOnSat не ответил вовремя после двух попыток. Проверьте, открывается ли liveonsat.com в браузере.')
    throw Error('LiveOnSat: '+e.message)
  }
  try{
    const competitions=union(known(saved),rows)
    db.writeJson(path,{v,source,at,competitions,rows},{pretty:false})
  }catch{return {rows,warning:'Не удалось сохранить расписание ТВ'}}
  return {rows}
}
exports.schedule=async(daysForward,disabledCompetitions=[],progress=()=>{})=>{
  const now=Date.now(), end=now+daysForward*day
  const omit=new Set(disabledCompetitions), stationsByCountry=new Map(), fixtures=[]
  const all=await Promise.all([guide(now,end,progress),...categories.map(c=>refresh(c,now))])
  for(const list of all.slice(1)) for(const name of list.names) omit.add(name)
  for(const {start,id,home,away,competition,stations} of all[0].rows){
    if(start>end||start<=now-span||omit.has(competition)) continue
    fixtures.push({id,competition,home,away,start})
    for(const s of stations){
      let games=stationsByCountry.get(s.country)
      if(!games) stationsByCountry.set(s.country,games=new Map())
      if(!games.has(id)) games.set(id,[])
      games.get(id).push(s.name)
    }
  }
  const warning=all.map(x=>x.warning).filter(Boolean).join(' · ')||undefined
  return {fixtures:fixtures.sort((a,b)=>a.start-b.start),stationsByCountry,warning}
}
