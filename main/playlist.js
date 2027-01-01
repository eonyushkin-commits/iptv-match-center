'use strict'

const fs=require('fs')
const codes='DE DE PL CZ UA BY ES IT FR LT LV EE RO MD GB US CA IL AM GE KZ UZ KG AZ TR'.split(' ')
const countries={
  UK:'GB',ENGLAND:'GB',BRITAIN:'GB',USA:'US',US:'US',GERMANY:'DE',DEUTSCHLAND:'DE',
  SPAIN:'ES',ESPANA:'ES',ESPAÑA:'ES',ITALY:'IT',ITALIA:'IT',FRANCE:'FR',POLAND:'PL',
  POLSKA:'PL',RUSSIA:'RU',РОССИЯ:'RU',PORTUGAL:'PT',TURKEY:'TR',TURKIYE:'TR'
}
function region(tag,{name,group}){
  if(tag) return tag.trim().toUpperCase()||null
  const prefix=/^([A-Z]{2,3}):\s/.exec(name)?.[1]
  if(prefix==='INT') return null
  if(prefix) return ({UK:'GB',SR:'RS'})[prefix]||prefix
  const n=Number(/^(\d+)\./.exec(group)?.[1])
  if(n) return n<14?'RU':codes[n-14]||null
  for(const part of group?.toUpperCase().match(/[A-ZÀ-ÖЀ-ӿ]+/gu)||[])
    if(countries[part]) return countries[part]
  return null
}
function score(name){
  const s=name.toLowerCase()
  let q=2
  if(/\b(4k|uhd)\b/.test(s)) q=4
  else if(/\bfhd\b/.test(s)) q=3.5
  else if(/\bhd\b/.test(s)) q=3
  else if(/\bsd\b/.test(s)) q=1
  if(/\bhdr\b/.test(s)) q+=.3
  if(/50fps/.test(s)) q+=.2
  if(/\b(backup|rez|double)\b/.test(s)) q-=1.5
  if(/\+\d+\b/.test(s)) q-=3
  return q
}
const isUrl=s=>/^https?:\/\//i.test(s)
async function load(source){
  let text
  if(isUrl(source)){
    const response=await fetch(source,{signal:AbortSignal.timeout(30000)})
    if(!response.ok) throw Error('HTTP '+response.status+' '+source)
    text=await response.text()
  }else text=fs.readFileSync(source,'utf8')
  const channels=[]
  let epgUrl=null,row,tag
  for(const raw of text.split('\n')){
    const line=raw.trim()
    if(!line) continue
    if(line.startsWith('#EXTM3U')){
      const feed=/(?:url-tvg|x-tvg-url|tvg-url)="([^"]*)"/.exec(line)?.[1]
      epgUrl=feed?.split(",",1)[0].trim()||null
    }else if(line.startsWith('#EXTINF')){
      const a={}
      for(const [,key,value] of line.matchAll(/([\w-]+)="([^"]*)"/g)) a[key]=value
      const comma=line.indexOf(',')
      const name=a['tvg-name']||(comma<0?'':line.substring(comma+1).trim())
      tag=a['tvg-country']
      row={id:a['tvg-id']||null,name,quality:score(name),group:a['group-title']||null}
    }else if(row && line.startsWith('#EXTGRP:')) row.group=line.substring(8).trim()
    else if(row && line[0]!=='#'){
      row.url=line
      row.country=region(tag,row)
      channels.push(row)
      row=null
    }
  }
  return {channels,epgUrl}
}

module.exports={load,isUrl}
