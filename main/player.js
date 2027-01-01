'use strict'

const host='127.0.0.1'
exports.findVlcPath=configured=>{
  const exists=require('fs').existsSync
  if(configured&&exists(configured)) return configured
  for(const suffix of ['',' (x86)']){
    const exe='C:\\Program Files'+suffix+'\\VideoLAN\\VLC\\vlc.exe'
    if(exists(exe)) return exe
  }
  return null
}
function reserve(){
  return new Promise((ok,fail)=>{
    const listener=require('node:net').createServer()
    listener.on('error',fail)
    listener.listen(0,host,()=>{
      const address=listener.address()
      listener.close(()=>ok(address.port))
    })
  })
}
function request(port,password,params){
  const query=String(new URLSearchParams(params))
  const path='/requests/status.'+(query?'xml?'+query:'json')
  return new Promise(resolve=>{
    const lost=()=>resolve(null)
    const req=require('http').get({port,path,host,auth:':'+password,timeout:3000},res=>{
      res.on('error',lost)
      const success=res.statusCode>=200&&res.statusCode<300
      if(!success||query){
        res.on('end',()=>resolve(success))
        res.resume()
      }else{
        let text=''
        res.setEncoding('utf8')
        res.on('data',chunk=>{text+=chunk})
        res.on('end',()=>{
          try{
            const info=JSON.parse(text)
            resolve({state:info.state,currentplid:info.currentplid})
          }catch{lost()}
        })
      }
    })
    req.on('error',lost)
    req.on('timeout',()=>{
      req.destroy()
      lost()
    })
  })
}
const placement={
  find:pid=>require('./win32').findWindowForPid(pid),
  hide:w=>require('./win32').hide(w),
  place:(w,box)=>require('./win32').place(w,box),
  show:w=>require('./win32').showNoActivate(w)
}
function terminate(child){
  try{child.kill()}catch{}
}
const flags=[
  '--no-video-title-show','--no-qt-privacy-ask','--no-qt-error-dialogs','--no-play-and-exit',
  '--no-qt-video-autoresize','--no-fullscreen','--extraintf=http','--http-host='+host
]
exports.createPlayer=(deps={})=>{
  const control=deps.control||request, spawn=deps.spawn||require('child_process').spawn
  const allocate=deps.allocPort||reserve, placer=deps.placer||placement
  const sleep=deps.wait||(ms=>new Promise(resolve=>setTimeout(resolve,ms)))
  let active=null, playing=null, tail=Promise.resolve()
  function announce(value){
    if(value!==playing){
      playing=value
      deps.onPlaying?.(value)
    }
  }
  function watch(session,selection){
    clearTimeout(active?.timer)
    active=session
    announce(null)
    if(!selection||!deps.onPlaying) return
    let initial
    async function tick(){
      let info
      try{info=await control(session.port,session.password,{})}catch{}
      if(active!==session) return
      let value=null
      if(info?.state==='playing'&&info.currentplid>=0){
        initial??=info.currentplid
        if(info.currentplid===initial) value=selection
      }
      announce(value)
      session.timer=setTimeout(tick,1000)
      session.timer.unref()
    }
    tick()
  }
  function stop(){
    if(!active) return
    const process=active.child
    watch(null)
    terminate(process)
  }
  async function arrange(pid,box){
    let window
    for(let attempts=12;attempts>0;attempts--){
      window=placer.find(pid)
      if(window) break
      await sleep(250)
    }
    if(!window) return
    placer.hide(window)
    placer.place(window,box)
    placer.show(window)
    function restore(){
      if(active?.child?.pid===pid){
        try{placer.place(placer.find(pid)||window,box)}catch{}
      }
    }
    for(const ms of [300,700,1200,2000,3500]) setTimeout(restore,ms)
  }
  async function switchStream({port,password,child},input,selection){
    if(!await control(port,password,{command:'pl_empty'})||active?.child!==child) return false
    if(!await control(port,password,{command:'in_play',input})||active?.child!==child) return false
    watch({port,password,child},selection)
    return true
  }
  async function start(exe,url,{selection,userAgent,bounds}){
    if(active){
      if(await switchStream(active,url,selection)) return
      stop()
    }
    const port=await allocate(),password=require('crypto').randomBytes(12).toString('hex')
    const args=[url,...flags,'--http-port='+port,'--http-password='+password]
    if(userAgent) args.push('--http-user-agent='+userAgent)
    const child=spawn(exe,args,{stdio:'ignore'})
    let failure
    child.on('error',e=>{failure=e})
    child.on('exit',()=>{
      if(active?.child===child) watch(null)
    })
    const exited=()=>child.exitCode!==null||child.signalCode!==null
    for(let retries=40;retries;retries--){
      await sleep(250)
      if(failure) throw Error(failure.code==='ENOENT'?'файл не найден: '+exe:failure.message)
      if(exited()) throw Error('VLC завершился сразу после запуска — проверьте путь в «Настройках»')
      if(!await control(port,password,{command:'status'})) continue
      if(exited()) break
      watch({port,password,child},selection)
      if(bounds) await arrange(child.pid,bounds)
      return
    }
    terminate(child)
    throw Error('VLC не отозвался после запуска')
  }
  return {
    stop,playing:()=>playing,isRunning:()=>active!==null,
    play(path,url,options={}){
      const job=tail.then(()=>start(path,url,options))
      tail=job.catch(()=>{})
      return job
    }
  }
}
