'use strict'

const letters={
  а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ж:'zh',з:'z',и:'i',й:'i',к:'k',л:'l',
  м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'c',ч:'ch',
  ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',ї:'i',і:'i',є:'e',ґ:'g'
}
const vocab=new Map()
for(const [key,words] of Object.entries({
  match:'матч матчь',football:'футбол футбольный fussball calcio futbol',
  sport:'спорт спорта спортивный sports spor sportas',hockey:'хоккей хоккея',
  basketball:'баскетбол баскетбола basket',tennis:'теннис',volleyball:'волейбол',
  box:'бокс boxing',premier:'премьер премьера premiership',fight:'борьба fighting fightbox',
  eurosport:'евроспорт'
})) for(const word of words.split(' ')) vocab.set(word,key)
const ignore=new Set('tv hd fhd uhd sd hdr 4k 50fps double backup rez канал channel kanal the sat bar'.split(' '))
function tokens(s){
  const words=s.replace(/^[A-Z]{2,3}:\s*/,'').toLowerCase().replaceAll('ё','е')
    .replace(/\[.*?\]|\(.*?\)/g,' ').match(/[\p{L}\p{N}+]+/gu)
  const result=[]
  for(const word of words||[]){
    let t=vocab.get(word)||word
    if(/\p{Script=Cyrillic}/u.test(t)){
      let value=''
      for(const c of t) value+=letters[c]??c
      t=value
    }
    if(!ignore.has(t)) result.push(t)
  }
  return result
}
function numbers(words){
  const a=[]
  for(const word of words) if(/^\d+$/.test(word)) a.push(word)
  return a.sort().join(',')
}
function similarityTokens(a,b){
  if(!a.length||!b.length||numbers(a)!==numbers(b)) return 0
  if(a.join(' ')===b.join(' ')) return 100
  const x=new Set(a), y=new Set(b)
  let n=0
  for(const item of x) if(y.has(item)) n++
  const value=n*200/(x.size+y.size)
  return n>=2&&x.size+y.size-2*n<=1?Math.max(88,value):value
}
exports.tokens=tokens
exports.similarityTokens=similarityTokens
exports.similarity=(a,b)=>similarityTokens(tokens(a),tokens(b))
