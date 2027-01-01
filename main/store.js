'use strict'

const fs = require('fs'), path = require('path')
let directory = path.join(__dirname,'..','data')
function setRoot(dir){
  directory=dir
  fs.mkdirSync(dir,{recursive:true})
  for(const entry of fs.readdirSync(directory)){
    if(!/[.]\d+[.]tmp$/.test(entry)) continue
    const file=path.join(directory,entry)
    try{
      if(Date.now()-fs.statSync(file).mtimeMs>=3600000) fs.unlinkSync(file)
    }catch{}
  }
}
function readJson(file,otherwise){
  try{return JSON.parse(fs.readFileSync(file,'utf8'))}
  catch{return otherwise}
}
function writeJson(file,data,{pretty=true}={}){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const staging=file+"."+process.pid+".tmp"
  try{
    fs.writeFileSync(staging,JSON.stringify(data,null,pretty?2:0))
    fs.renameSync(staging,file)
  }catch(error){
    try{fs.unlinkSync(staging)}catch{}
    throw error
  }
}

module.exports={
  setRoot,readJson,writeJson,
  get root(){return directory}
}
