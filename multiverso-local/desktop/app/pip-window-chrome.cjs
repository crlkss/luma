'use strict';

const koffi=require('koffi');
const user32=koffi.load('user32.dll');
const getStyle=user32.func('int64_t __stdcall GetWindowLongPtrW(void *, int)');
const setStyle=user32.func('int64_t __stdcall SetWindowLongPtrW(void *, int, int64_t)');
const setWindowPos=user32.func('int __stdcall SetWindowPos(void *, void *, int, int, int, int, uint32_t)');
const getDpi=user32.func('uint32_t __stdcall GetDpiForWindow(void *)');
const setWindowRegion=user32.func('int __stdcall SetWindowRgn(void *, void *, int)');
const gdi32=koffi.load('gdi32.dll');
const createRoundRegion=gdi32.func('void * __stdcall CreateRoundRectRgn(int, int, int, int, int, int)');
const deleteObject=gdi32.func('int __stdcall DeleteObject(void *)');

let dwmSetCorner=null,dwmGetCorner=null;
try{
 const dwmapi=koffi.load('dwmapi.dll');
 dwmSetCorner=dwmapi.func('int32_t __stdcall DwmSetWindowAttribute(void *, uint32_t, const void *, uint32_t)');
 dwmGetCorner=dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(void *, uint32_t, void *, uint32_t)');
}catch{}

const STYLE_INDEX=-16;
const WS_CAPTION=0x00c00000n;
const WS_THICKFRAME=0x00040000n;
const WS_SYSMENU=0x00080000n;
const DWMWA_CLOAK=13;
const DWMWA_CLOAKED=14;
const DWM_CLOAKED_APP=1;
const DWMWA_WINDOW_CORNER_PREFERENCE=33;
const DWM_DEFAULT_CORNERS=0;
const DWM_ROUND_CORNERS=2;
const FRAME_CHANGED=0x0020;
const NO_MOVE=0x0002;
const NO_SIZE=0x0001;
const NO_ZORDER=0x0004;
const NO_ACTIVATE=0x0010;

function nativeHandle(win){
 const handle=win.getNativeWindowHandle();
 if(handle.length<8)throw new Error('No se pudo obtener la ventana de PiP.');
 return handle.readBigUInt64LE(0);
}

function refreshFrame(hwnd){
 const flags=NO_MOVE|NO_SIZE|NO_ZORDER|NO_ACTIVATE|FRAME_CHANGED;
 if(!setWindowPos(hwnd,null,0,0,0,0,flags))throw new Error('No se pudo actualizar el marco de PiP.');
}

function setCorner(hwnd,value){
 if(!dwmSetCorner)return false;
 const data=Buffer.alloc(4);
 data.writeUInt32LE(value,0);
 try{return dwmSetCorner(hwnd,DWMWA_WINDOW_CORNER_PREFERENCE,data,data.length)>=0;}catch{return false;}
}

exports.enter=win=>{
 const hwnd=nativeHandle(win);
 const original=BigInt.asUintN(64,getStyle(hwnd,STYLE_INDEX));
 const next=original&~(WS_CAPTION|WS_THICKFRAME|WS_SYSMENU);
 setStyle(hwnd,STYLE_INDEX,BigInt.asIntN(64,next));
 try{refreshFrame(hwnd);}
 catch(error){
  setStyle(hwnd,STYLE_INDEX,BigInt.asIntN(64,original));
  try{refreshFrame(hwnd);}catch{}
  throw error;
 }

 let cornerPreference=DWM_DEFAULT_CORNERS;
 if(dwmGetCorner){
  const data=Buffer.alloc(4);
  try{if(dwmGetCorner(hwnd,DWMWA_WINDOW_CORNER_PREFERENCE,data,data.length)>=0)cornerPreference=data.readUInt32LE(0);}catch{}
 }
 return {style:original.toString(),cornerPreference};
};

exports.uncloak=win=>{
 if(!dwmSetCorner||!dwmGetCorner||!win.isVisible())return;
 const hwnd=nativeHandle(win);
 const data=Buffer.alloc(4);
 if(dwmGetCorner(hwnd,DWMWA_CLOAKED,data,data.length)<0||data.readUInt32LE()!==DWM_CLOAKED_APP)return;
 data.writeUInt32LE(0);
 dwmSetCorner(hwnd,DWMWA_CLOAK,data,data.length);
};

exports.round=win=>{
 const hwnd=nativeHandle(win);
 if(setCorner(hwnd,DWM_ROUND_CORNERS))return 'dwm';

 const bounds=win.getBounds();
 const dpi=Math.max(96,Number(getDpi(hwnd))||96);
 const scale=dpi/96;
 const width=Math.max(1,Math.ceil(bounds.width*scale));
 const height=Math.max(1,Math.ceil(bounds.height*scale));
 const radius=Math.max(12,Math.round(18*scale));
 const region=createRoundRegion(0,0,width+1,height+1,radius*2,radius*2);
 if(!region)return 'square';
 if(setWindowRegion(hwnd,region,1))return 'region';
 deleteObject(region);
 return 'square';
};

exports.restore=(win,state)=>{
 const hwnd=nativeHandle(win);
 setWindowRegion(hwnd,null,1);
 setCorner(hwnd,Number.isInteger(state?.cornerPreference)?state.cornerPreference:DWM_DEFAULT_CORNERS);
 if(typeof state?.style==='string')setStyle(hwnd,STYLE_INDEX,BigInt.asIntN(64,BigInt(state.style)));
 refreshFrame(hwnd);
};
