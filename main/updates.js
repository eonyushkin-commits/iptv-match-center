'use strict'

exports.createUpdates=(client,currentVersion,notify)=>{
  let state={currentVersion,status:client?'idle':'disabled'}
  function publish(status,fields){
    state={currentVersion,status,...fields}
    notify(state)
  }
  function failed(){
    const {status,version}=state
    const failure={
      downloading:{retry:'download',message:'Не удалось скачать обновление'},
      installing:{retry:'install',message:'Не удалось запустить установщик'},
      checking:{retry:'check',message:'Не удалось проверить обновления'}
    }[status]
    if(failure) publish('error',{...failure,version})
  }
  async function check(){
    if(!client||!['current','error','idle','available'].includes(state.status)||state.retry==='install') return
    publish('checking')
    try{
      const info=await client.checkForUpdates()
      if(state.status!=='checking') return
      if(info?.isUpdateAvailable) publish('available',{version:info.updateInfo.version})
      else publish(info?'current':'disabled')
    }catch{failed()}
  }
  if(client){
    client.autoDownload=false
    client.autoInstallOnAppQuit=false
    client.on('error',failed)
    client.on('update-downloaded',e=>{
      if(state.status==='downloading'&&e.version===state.version) publish('ready',{version:e.version})
    })
    client.on('download-progress',e=>{
      if(!Number.isFinite(e.percent)||state.status!=='downloading') return
      const percent=Math.floor(Math.min(100,Math.max(e.percent,0)))
      if(percent!==state.percent) publish(state.status,{version:state.version,percent})
    })
  }
  return {
    get:()=>state,check,
    start(){
      if(client){
        check()
        setInterval(check,21600000).unref()
      }
    },
    async download(){
      if(state.status!=='available'&&state.retry!=='download') return
      publish('downloading',{version:state.version})
      try{await client.downloadUpdate()}catch{failed()}
    },
    install(){
      if(state.status!=='ready'&&state.retry!=='install') return
      publish('installing',{version:state.version})
      try{client.quitAndInstall(true,true)}catch{failed()}
    }
  }
}
