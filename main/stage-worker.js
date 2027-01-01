'use strict'

const {workerData,parentPort}=require('worker_threads')
const {run}=require('./epg-stage')

async function processGuide(){
  try{
    const result=await run(workerData,text=>parentPort.postMessage({type:'progress',text}))
    parentPort.postMessage({type:'done',result})
  }catch(error){
    parentPort.postMessage({type:'error',message:error.message})
  }
}
processGuide()
