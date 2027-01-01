'use strict'

exports.createUpdates=(client,currentVersion,notify)=>{
  let state={currentVersion,status:client?'idle':'disabled'}
  function publish(status,fields){
    state={currentVersion,status,...fields}
    notify(state)
  }
  function failed(){
    const {status,version}=state
    const message={
      downloading:'Не удалось скачать обновление',
      installing:'Не удалось запустить установщик',
      checking:'Не удалось проверить обновления'
    }[status]
    if(message) publish('error',{message,version})
  }
  async function check(){
    if(!client||!['current','error','idle'].includes(state.status)) return
    publish('checking')
    try{
      const info=await client.checkForUpdates()
      if(info?.isUpdateAvailable) await info.downloadPromise
      else publish(info?'current':'disabled')
    }catch{failed()}
  }
  if(client){
    client.autoDownload=client.autoInstallOnAppQuit=true
    client.on('error',failed)
    client.on('update-downloaded',e=>publish('ready',{version:e.version}))
    client.on('update-available',e=>publish('downloading',{version:e.version}))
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
    install(){
      if(state.status!=='ready') return
      publish('installing',{version:state.version})
      try{client.quitAndInstall(true,true)}catch{failed()}
    }
  }
}
