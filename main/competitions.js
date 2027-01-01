'use strict'

const groups=exports.competitionGroups={
  International:['Champions','Europa','Conference'].flatMap(x=>{
    const league='UEFA '+x+' League'
    return [league,league+' Qualification']
  }).concat('CONMEBOL Copa Libertadores'),
  Argentina:['Argentinean Primera División'],
  Belgium:['Belgian Pro League'],
  Brazil:['Brazilian Série A'],
  England:['Premier League','Championship','FA Cup','League Cup','FA Community Shield'].map(x=>'English '+x),
  France:['Ligue 1','Ligue 1 Play-Off','Cup (Coupe de France)','Super Cup (Trophée des Champions)'].map(x=>'French '+x),
  Germany:['1. Bundesliga','1. Bundesliga Play-Off','Cup (DFB-Pokal)','Super Cup'].map(x=>'German '+x),
  Italy:['Serie A','Cup (Coppa Italia)','Super Cup (Supercoppa)'].map(x=>'Italian '+x),
  Netherlands:['Dutch Eredivisie'],
  Portugal:['Portuguese Liga 1'],
  Russia:['Premier League','Premier League Play-Off','FNL','Cup (Kubok Rossii)','Super Cup'].map(x=>'Russian '+x),
  Scotland:['Scottish Premiership'],
  Spain:['La Liga (Primera)','Cup (Copa del Rey)','Super Cup'].map(x=>'Spanish '+x),
  Türkiye:['Süper Lig','Cup','Super Cup'].map(x=>'Türkiye '+x),
  'United States':['Major League Soccer (MLS)']
}
const canonical=new Map()
const fold=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/\s+/g,' ').trim()
exports.competitionNames=Object.values(groups).flat()
for(const full of exports.competitionNames){
  canonical.set(fold(full),full)
  canonical.set(fold(full.split(' (')[0]),full)
}
exports.competitionFor=(heading,start)=>{
  const s=heading.replace(/&nbsp;/gi,' ').trim().replace(/\s+/g,' ')
  if(/\b(?:cancelled|canceled|draw|delayed|postponed|abandoned)\b/i.test(s)) return null
  const [title,...parts]=s.split(/ [-–—] /)
  if(!title||/[<>]/.test(title)) return null
  const name=canonical.get(fold(title).replace(/^(spanish super cup) \(.+\)$/,'$1'))
  if(!name) return title
  const phase=fold(parts.join(' ')), playoff=/play[ -]?off/.test(phase)
  if(/^UEFA .*League$/.test(name)){
    const summer=[5,6,7].includes(new Date(start).getUTCMonth())
    if(/preliminary|qualif/.test(phase)||summer&&playoff) return name+' Qualification'
  }
  if(playoff||/promotion|relegation/.test(phase)) return canonical.get(fold(name)+' play-off')||name
  return name
}
