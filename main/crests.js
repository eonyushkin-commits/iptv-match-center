'use strict'

const {competitionGroups}=require('./competitions')
const cdn='https://cdn.jsdelivr.net/gh/JoseArroyave/football-logos@5ab11fed47427b3003f4b276554491fe683387b1/logos/'
const indexes=new Map()
const overseas='argentina australia brazil egypt malaysia new-zealand saudi-arabia south-africa uae usa'.split(' ')
const clean=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/[_.\s-]+/g,' ').trim()
for(const [folder,clubs] of Object.entries(require('./crests.json'))){
  const areas=[folder,'world']
  if(!overseas.includes(folder)) areas.push('eu')
  for(const area of areas){
    if(!indexes.has(area)) indexes.set(area,new Map())
    const table=indexes.get(area)
    for(const names of clubs){
      const url=cdn+folder+'/'+encodeURIComponent(names[0])+'.svg'
      for(const alias of names){
        const id=clean(alias)
        const old=table.get(id)
        table.set(id,old===undefined||old===url?url:null)
      }
    }
  }
}
const leagues=new Map([['Friendly Club Match','world']])
for(const [nation,names] of Object.entries(competitionGroups)){
  const slug=({'United States':'usa',Türkiye:'turkey'})[nation]||nation.toLowerCase()
  for(const name of names) leagues.set(name,name.startsWith('UEFA ')?'eu':slug)
}
const regions=Object.entries({
  English:'england',Cymru:'wales',Scottish:'scotland','Northern Ireland':'northern-ireland',
  Irish:'ireland',Dutch:'netherlands',Belgian:'belgium',French:'france',Spanish:'spain',
  Portuguese:'portugal',Italian:'italy',German:'germany',Austrian:'austria',Swiss:'switzerland',
  Russian:'russia',Ukrainian:'ukraine',Polish:'poland',Czech:'czech-republic',Slovak:'slovakia',
  Croatian:'croatia',Serbian:'serbia',Slovenian:'slovenia',Romanian:'romania',Hungarian:'hungary',
  Bulgarian:'bulgaria',Greek:'greece',Cypriot:'cyprus',Türkiye:'turkey',Israeli:'israel',
  Swedish:'sweden',Danish:'denmark',Norwegian:'norway',Icelandic:'iceland',Finnish:'finland',
  Argentinean:'argentina',Brazilian:'brazil',Saudi:'saudi-arabia',UAE:'uae',Malaysian:'malaysia',
  Australian:'australia',Egyptian:'egypt','South African':'south-africa'
})
exports.crestUrl=(league,club)=>{
  const id=clean(club)
  let region=leagues.get(league)
  if(!region){
    region=regions.find(([word])=>league.startsWith(word+' '))?.[1]
    if(region==='australia'&&id==='wellington phoenix') region='new-zealand'
  }
  return indexes.get(region)?.get(id)??null
}
