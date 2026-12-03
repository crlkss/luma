const koffi=require('koffi');

const u=koffi.load('user32.dll');

const create=u.func('void * __stdcall CreateWindowExW(uint32_t, const char16_t *, const char16_t *, uint32_t, int, int, int, int, void *, void *, void *, void *)');

const move=u.func('int __stdcall MoveWindow(void *, int, int, int, int, int)');

const show=u.func('int __stdcall ShowWindow(void *, int)');

const destroy=u.func('int __stdcall DestroyWindow(void *)');

const position=u.func('int __stdcall SetWindowPos(void *, void *, int, int, int, int, uint32_t)');
const setParent=u.func('void * __stdcall SetParent(void *, void *)');

const dpi=u.func('uint32_t __stdcall GetDpiForWindow(void *)');

const gdi=koffi.load('gdi32.dll');
const createRegion=gdi.func('void * __stdcall CreateRectRgn(int, int, int, int)');
const roundedRegion=gdi.func('void * __stdcall CreateRoundRectRgn(int, int, int, int, int, int)');
const combineRegion=gdi.func('int __stdcall CombineRgn(void *, void *, void *, int)');
const deleteRegion=gdi.func('int __stdcall DeleteObject(void *)');
const setRegion=u.func('int __stdcall SetWindowRgn(void *, void *, int)');
let hwnd=null,rect=null,lastRegion='';

function clipControls(r,scale,width,height){
 const cuts=(Array.isArray(r.covers)?r.covers.slice(0,4):[]).flatMap(cover=>{
   if(!cover||!['x','y','width','height'].every(key=>Number.isFinite(cover[key])))return [];
   const cut=[
     Math.max(0,Math.floor((cover.x-r.x)*scale)),
     Math.max(0,Math.floor((cover.y-r.y)*scale)),
     Math.min(width,Math.ceil((cover.x+cover.width-r.x)*scale)),
     Math.min(height,Math.ceil((cover.y+cover.height-r.y)*scale)),
   ];
   const radius=Math.round(Math.max(0,Math.min(40,Number(cover.radius)||0))*scale);
   return cut[2]>cut[0]&&cut[3]>cut[1]?[{cut,radius}]:[];
 });
 const signature=cuts.length?JSON.stringify([width,height,cuts]):'full';
 if(lastRegion===signature)return;
 if(!cuts.length){
   if(setRegion(hwnd,null,1))lastRegion=signature;
   return;
 }
 const video=createRegion(0,0,width,height);
 if(!video)return;
 for(const {cut,radius} of cuts){
   const control=radius?roundedRegion(...cut,radius*2,radius*2):createRegion(...cut);
   if(!control){deleteRegion(video);return;}
   const combined=combineRegion(video,video,control,4);
   deleteRegion(control);
   if(!combined){deleteRegion(video);return;}
 }
 if(setRegion(hwnd,video,1))lastRegion=signature; // Windows takes ownership.
 else deleteRegion(video);
}

exports.bounds=(win,r)=>{

 if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k])))throw new Error('Área de vídeo inválida');

 rect={...r};if(!hwnd)return;

 const parent=win.getNativeWindowHandle().readBigUInt64LE();const scale=dpi(parent)/96*win.webContents.getZoomFactor();

 const width=Math.max(1,Math.round(r.width*scale));
 const height=Math.max(1,Math.round(r.height*scale));
 move(hwnd,Math.max(0,Math.round(r.x*scale)),Math.max(0,Math.round(r.y*scale)),width,height,1);
 clipControls(r,scale,width,height);
 if(r.visible)position(hwnd,null,0,0,0,0,0x0001|0x0002|0x0010|0x0040);
 else show(hwnd,0);

};

exports.create=(win,initialRect)=>{

 exports.close();if(initialRect)rect={...initialRect};const parent=win.getNativeWindowHandle().readBigUInt64LE();

 hwnd=create(0,'STATIC','Multiverso video',0x40000000|0x02000000|0x04000000,0,0,1,1,parent,null,null,null);

 if(!hwnd)throw new Error('No se pudo crear el área de vídeo integrada');

 if(rect)exports.bounds(win,rect);return Number(BigInt(hwnd)&0xffffffffn);

};

exports.reparent=(win,nextRect)=>{
 if(!hwnd)return false;
 const parent=win.getNativeWindowHandle().readBigUInt64LE();
 // SetParent returns the previous parent; this HWND is always a child of one of
 // Prisma's own windows, so NULL means the transfer failed on Windows.
 if(!setParent(hwnd,parent))throw new Error('No se pudo separar el reproductor de la ventana principal.');
 if(nextRect)exports.bounds(win,nextRect);
 return true;
};

exports.visible=visible=>{
 if(!hwnd)return;
 if(visible)position(hwnd,null,0,0,0,0,0x0001|0x0002|0x0010|0x0040);
 else show(hwnd,0);
};

exports.close=()=>{if(hwnd){destroy(hwnd);hwnd=null;lastRegion='';}};

