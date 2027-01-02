'use strict'

const {tokens}=require('./normalize'), {firstAtOrAfter}=require('./epg/index')
const hash=()=>require('crypto').createHash('sha1')
let code
exports.matcherKey=aliases=>{
  if(!code){
    const digest=hash()
    for(const file of [__filename,require('path').join(__dirname,'normalize.js')]){
      try{digest.update(require('fs').readFileSync(file))}
      catch{digest.update('нечитаемо-'+Date.now()+'-'+Math.random())}
    }
    code=digest.digest('hex').substring(0,12)
  }
  const pairs=Object.keys(aliases||{}).sort().map(key=>[key,aliases[key]])
  return hash().update(code).update(JSON.stringify(pairs)).digest('hex').substring(0,16)
}
const sports=[
  'баскетбол|хоккей|теннис|волейбол|гандбол|автоспорт|мотоспорт|биатлон|бокс|регби|гольф|крикет|дартс|снукер|формула|хокей',
  'siatk[óo]wka|koszyk[óo]wka|hokej|żużel|zuzel|tenis|volleyball|basketball|eishockey|handball|volei|baschet',
  'hochei|handbal|pallavolo|pallamano|basket|voleibol|baloncesto|balonmano|basquetebol|h[óo]quei|andebol|ténis',
  'voleybol|basketbol|hentbol|hokey|volejbal|basketbal|házená|hazena|volleybal|ijshockey|volleyboll|ishockey',
  'handboll|hockey|tennis|motorsport|biathlon|boxing|rugby|golf|cricket|darts|snooker|nba|nhl|mlb|ufc'
]
const unrelated=new RegExp('(?<!\\p{L})(?:'+sports.join('|')+')(?!\\p{L})','iu')
exports.isOtherSport=text=>unrelated.test(text)
const cups=Object.entries({
  'English League Cup':/\b(?:carabao|efl|english league) cup\b|кубок английской лиги/i,
  'English FA Cup':/\bfa cup\b|кубок англии/i,
  'English Championship':/(?:efl|english) championship|английский чемпионшип/i,
  'English Premier League':/\bepl\b|english premier league|(?<!\p{L})апл(?!\p{L})|английская премьер[ -]лига/iu
})
const equivalents=new Map(Object.entries({
  man:'manchester',siti:'city',utd:'united',yunaited:'united',taun:'town',atletik:'athletic',
  sheffild:'sheffield',kaunti:'county',reindzhers:'rangers',uonderers:'wanderers'
}))
function words(s){
  const list=tokens(s)
  for(let i=0;i<list.length;i++) list[i]=equivalents.get(list[i])||list[i]
  return list
}
const clubs=new Set('fc cf sc afc cfc fk ac sk club'.split(' '))
// U-23 разбивается на «u» и «23». Ни возраст, ни отдельное число
// не опознают клуб, но могут уточнять полное название.
const qualifier=/^(?:\d+|u\d{0,2})$/
const common=new Set(('united city town athletic albion wanderers rangers county rovers west '+
  'manchester sheffield bristol').split(' '))
function prepare(names,rivals){
  const skip=new Set([...common,...rivals.flat()]), result=[]
  for(const [i,parts] of names.entries()){
    const full=parts.filter(t=>!clubs.has(t))
    const name=full.filter(t=>!qualifier.test(t))
    const keys=name.filter(t=>!skip.has(t))
    if(name.length&&(keys.length||!i||full.length>1)) result.push({full,keys})
  }
  return result
}
let row=new Uint32Array(64)
function near(a,b){
  const limit=Math.floor(a.length/3)
  if(row.length<=b.length) row=new Uint32Array(b.length+1)
  row[0]=0
  for(let j=1;j<=b.length;j++) row[j]=j
  for(let i=0;i<a.length;i++){
    let diagonal=i,min=i+1
    row[0]=min
    for(let j=0;j<b.length;j++){
      const above=row[j+1]
      const cost=a[i]===b[j]?diagonal:1+Math.min(diagonal,above,row[j])
      diagonal=above
      row[j+1]=cost
      if(cost<min) min=cost
    }
    if(min>limit) return false
  }
  return row[b.length]<=limit
}
const plain=t=>t.normalize('NFD').replace(/\p{M}/gu,'')
// A string records an approximate hit for the suggestions file, true is exact.
function hit(forms,set,cyr){
  outer: for(const form of forms){
    if(!form.keys.length){
      for(const token of form.full) if(!set.has(token)) continue outer
      return true
    }
    for(const t of form.keys) if(set.has(t)) return true
    for(const t of form.keys){
      if(cyr&&t.length<5) continue
      for(const word of set){
        if(cyr){
          if(Math.abs(word.length-t.length)<=2&&near(t,word)) return word
        }else if(word.length===t.length&&plain(word)===plain(t)) return word
      }
    }
  }
  return false
}
function suggest(map,club,result){
  if(result===true||!result) return
  if(!map.has(club)) map.set(club,new Set())
  map.get(club).add(result)
}
const radius=exports.WINDOW_MS=5400000
exports.fromEpg=(programmes,game,forms,candidates=new Map())=>{
  const left=forms.home.map(words),right=forms.away.map(words)
  const home=prepare(left,right),away=prepare(right,left)
  if(!home.length||!away.length) return []
  const conflicts=cups.some(([key])=>key===game.competition)?cups.filter(([key])=>key!==game.competition):[]
  const best=new Map()
  events: for(let i=firstAtOrAfter(programmes,game.start-radius);i<programmes.length;i++){
    const p=programmes[i]
    if(p.start>game.start+radius) break
    const {title,channelId,start,stop}=p
    const set=p._tok??=new Set(words(title))
    const cyr=p._cyr??=/\p{Script=Cyrillic}/u.test(title)
    let h=hit(home,set,cyr)
    if(!h) continue
    let a=hit(away,set,cyr)
    if(!a||unrelated.test(title)) continue
    for(const entry of conflicts) if(entry[1].test(title)) continue events
    for(const segment of title.split('|')){
      const pair=segment.split(/\s+(?:против|vs?\.?|[xх×–—\/-])\s+/i)
      if(pair.length!==2) continue
      const one=new Set(words(pair[0])),two=new Set(words(pair[1]))
      h=hit(home,one,cyr)
      a=h&&hit(away,two,cyr)
      if(!a){
        h=hit(home,two,cyr)
        a=h&&hit(away,one,cyr)
      }
      if(!a) continue events
      break
    }
    suggest(candidates,game.home,h)
    suggest(candidates,game.away,a)
    const old=best.get(channelId)
    if(!old||Math.abs(start-game.start)<Math.abs(old.start-game.start))
      best.set(channelId,{channelId,title,start,stop,exact:h===true&&a===true})
  }
  return Array.from(best.values())
}
