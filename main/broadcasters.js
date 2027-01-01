'use strict'

const {tokens,similarityTokens}=require('./normalize')
exports.prepareChannels=channels=>{
  const out=[]
  for(const {id,name} of channels) if(id) out.push({id,tokens:tokens(name.replace(/\b0+(?=\d+\b)/g,''))})
  return out
}
exports.matchingIds=(words,channels)=>{
  const found=new Set()
  for(const channel of channels) if(similarityTokens(words,channel.tokens)===100) found.add(channel.id)
  return found
}
exports.claimsFromStations=(stations,channels,fixtures)=>{
  const ids=new Map(fixtures.map(x=>[String(x.id),x.id])), claims=new Map(), markets=new Map()
  for(const c of channels){
    if(!c.country) continue
    if(!markets.has(c.country)) markets.set(c.country,[])
    markets.get(c.country).push(c)
  }
  for(const [country,events] of stations){
    if(!markets.has(country)) continue
    const available=exports.prepareChannels(markets.get(country)), memo=new Map()
    for(const [key,names] of events){
      const game=ids.get(key)
      if(game===undefined) continue
      for(const station of names){
        if(!memo.has(station)){
          const hits=exports.matchingIds(tokens(station),available)
          const alt=station.replace(/^Sky Sports\+ TV\b/i,'Sky Sports Plus')
            .replace(/^NOW Premier League\b/i,'Now Sports PL')
          if(alt!==station) for(const id of exports.matchingIds(tokens(alt),available)) hits.add(id)
          memo.set(station,hits)
        }
        for(const channel of memo.get(station)){
          if(!claims.has(game)) claims.set(game,new Map())
          claims.get(game).set(channel,{station,country,source:'LiveOnSat'})
        }
      }
    }
  }
  return claims
}
exports.dropUnsound=(claims,fixtures,confirmed,other)=>{
  const times=new Map(fixtures.map(x=>[x.id,x.start])), schedule=new Map(), remove=new Set()
  for(const [game,channels] of claims) for(const id of channels.keys()){
    if(!schedule.has(id)) schedule.set(id,[])
    schedule.get(id).push(game)
  }
  for(const [id,games] of schedule){
    games.sort((a,b)=>times.get(a)-times.get(b))
    for(let i=0;i<games.length;i++){
      const a=games[i]
      for(let j=i+1;j<games.length;j++){
        const b=games[j]
        if(times.get(b)-times.get(a)>=6300000) break
        if(!confirmed(a,id)) remove.add(a+'|'+id)
        if(!confirmed(b,id)) remove.add(b+'|'+id)
      }
    }
  }
  for(const [game,channels] of claims) for(const id of channels.keys())
    if(!confirmed(game,id)&&other(game,id)) remove.add(game+'|'+id)
  for(const [game,channels] of claims){
    for(const id of channels.keys()) if(remove.has(game+'|'+id)) channels.delete(id)
    if(!channels.size) claims.delete(game)
  }
  return claims
}
