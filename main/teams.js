'use strict'

const db=require('./store'), {join}=require('path')
const seed=exports.SEED={
  'Bayern München':['Бавария'],'Paris Saint-Germain':['ПСЖ'],'1. FC Köln':['Кёльн'],
  Beşiktaş:['Бешикташ'],'FC København':['Копенгаген'],Başakşehir:['Башакшехир','Истанбул'],
  'Raków Częstochowa':['Ракув Ченстохова'],Huracán:['Уракан'],'Çorum FK':['Чорум'],
  'Go Ahead Eagles':['Гоу Эхед Иглс'],'Newcastle United':['Ньюкасл'],'West Ham United':['Вест Хэм']
}
const legacy={
  'Brighton H.A.':'Brighton & Hove Albion','Preston N.E.':'Preston North End',
  'Athletic Bilbao':'Athletic Club',Alavés:'Deportivo Alavés','AC Milan':'Milan',
  'Inter Milan':'Inter','Como 1907':'Como','Paris St Germain':'Paris Saint-Germain',
  'Sporting Lisbon':'Sporting CP','Vitória Guimarães':'Vitória de Guimarães',
  'Bayern Munich':'Bayern München','FC Köln':'1. FC Köln',Besiktas:'Beşiktaş',Bournemouth:'AFC Bournemouth'
}
exports.filePath=()=>join(db.root,'teams.json')
exports.candidatesPath=()=>join(db.root,'teams-candidates.json')
exports.ensureFile=()=>{
  const file=exports.filePath()
  if(!db.readJson(file,null)) db.writeJson(file,{
    v:1,
    _:'Имя команды у LiveOnSat -> как её называют в заголовках EPG. Правьте свободно, перезапуск не нужен — файл читается на каждом синке.',
    aliases:seed
  })
}
exports.load=()=>{
  const data=db.readJson(exports.filePath(),null), result={...seed}
  if(data?.v===1) for(const [club,list] of Object.entries(data.aliases||{}))
    if(Array.isArray(list)) result[club]=list
  for(const [club,old] of Object.entries(legacy)) if(result[old]) result[club]??=result[old]
  return result
}
exports.formsFor=(map,club,short)=>Array.from(new Set([club,short,...(map[club]||[])].filter(Boolean)))
exports.recordCandidates=found=>{
  if(!found.size) return
  const path=exports.candidatesPath(), candidates=db.readJson(path,{}).candidates||{}
  for(const [club,words] of found){
    const unique=new Set(candidates[club]||[])
    for(const word of words) unique.add(word)
    candidates[club]=Array.from(unique).slice(0,12)
  }
  db.writeJson(path,{
    v:1,_:'Что нечёткое сравнение приняло за имя команды. Не применяется само: перенесите проверенное в teams.json.',
    updatedAt:Date.now(),candidates
  })
}
