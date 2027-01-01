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
      const file=folder+'/'+names[0]
      for(const alias of names){
        const id=clean(alias)
        const old=table.get(id)
        table.set(id,old===undefined||old===file?file:null)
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
function regionFor(league,club){
  let region=leagues.get(league)
  if(!region){
    region=regions.find(([word])=>league.startsWith(word+' '))?.[1]
    if(region==='australia'&&clean(club)==='wellington phoenix') region='new-zealand'
  }
  return region
}
function clubFile(league,club){
  return indexes.get(regionFor(league,club))?.get(clean(club))??null
}
const svg=file=>file?cdn+file.split('/').map(encodeURIComponent).join('/')+'.svg':null
const crestUrl=(league,club)=>svg(clubFile(league,club))
module.exports={clean,regionFor,clubFile,svg,crestUrl}
