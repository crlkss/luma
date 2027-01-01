function sameOrigin(value,origin){try{return new URL(value).origin===origin;}catch{return false;}}
function assertTrustedFrame(event,contents,origin){
 const frame=event.senderFrame;
 if(!contents||event.sender!==contents||!frame||frame.parent||!sameOrigin(frame.url,origin))throw new Error('Origen no permitido');
}
function externalUrl(value){try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:undefined;}catch{return undefined;}}
function protectNavigation(contents,origin){
 for(const name of ['will-navigate','will-redirect'])contents.on(name,(event,url)=>{if(!sameOrigin(url,origin))event.preventDefault();});
 contents.on('will-attach-webview',event=>event.preventDefault());
}
function configurePermissions(contents,origin){
 const allowed=(wc,permission,requestOrigin=origin)=>wc===contents&&sameOrigin(contents.getURL(),origin)&&sameOrigin(requestOrigin,origin)&&['fullscreen','local-network-access'].includes(permission);
 contents.session.setPermissionRequestHandler((wc,permission,callback,details)=>callback(allowed(wc,permission,details?.requestingUrl||origin)));
 contents.session.setPermissionCheckHandler((wc,permission,requestOrigin)=>allowed(wc,permission,requestOrigin));
}
module.exports={sameOrigin,assertTrustedFrame,externalUrl,protectNavigation,configurePermissions};
