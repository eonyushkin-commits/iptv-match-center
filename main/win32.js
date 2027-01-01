'use strict'

const ffi=require('koffi')
const dll=ffi.load('user32.dll')
ffi.pointer('HWND',ffi.opaque())
const callback=ffi.proto('bool __stdcall WindowVisitor(HWND window, intptr context)')
const enumerate=dll.func('bool __stdcall EnumWindows(WindowVisitor *visit, intptr context)')
const owner=dll.func('uint32 __stdcall GetWindowThreadProcessId(HWND window, _Out_ uint32 *pid)')
const visible=dll.func('bool __stdcall IsWindowVisible(HWND window)')
const display=dll.func('bool __stdcall ShowWindow(HWND window, int mode)')
const move=dll.func('bool __stdcall SetWindowPos(HWND w, HWND after, int x, int y, int width, int height, uint32 flags)')
exports.findWindowForPid=pid=>{
  let first=null
  function visit(window){
    const value=[0]
    owner(window,value)
    if(pid===value[0]&&visible(window)) first??=window
    return true
  }
  const pointer=ffi.register(visit,ffi.pointer(callback))
  try{enumerate(pointer,0)}
  finally{ffi.unregister(pointer)}
  return first
}
exports.hide=h=>display(h,0)
exports.showNoActivate=h=>display(h,4)
exports.place=(h,rect)=>{
  display(h,9)
  const {round}=Math
  // Recalculate the frame and make the resized window visible.
  move(h,null,round(rect.x),round(rect.y),round(rect.width),round(rect.height),0x20|0x40)
}
