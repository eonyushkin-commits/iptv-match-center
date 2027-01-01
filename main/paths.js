'use strict'

const {app}=require('electron'), fs=require('fs'), path=require('path')
const {isUrl}=require('./playlist')
const ROOT=path.join(__dirname,'..')
const dir=app.isPackaged?app.getPath('userData'):ROOT
const template=path.join(ROOT,'config.example.json')
const configPath=path.join(dir,'config.json')
const dataRoot=path.join(dir,'data')
function ensureConfig(){
  if(fs.existsSync(configPath)) return
  fs.mkdirSync(dir,{recursive:true})
  fs.copyFileSync(template,configPath)
}
function resolvePlaylist(value){
  if(!value) return null
  return isUrl(value)||path.isAbsolute(value)?value:path.join(dir,value)
}

module.exports={ROOT,configPath,dataRoot,ensureConfig,resolvePlaylist}
