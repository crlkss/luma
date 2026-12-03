const {spawn}=require("node:child_process");
const {problem,statusError}=require("./http-problem.cjs");

function run(executable, args, signal, maxBytes = 2_000_000, timing, input) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const began=performance.now();
    const child = spawn(executable, args, { signal, windowsHide: true, stdio: [input?"pipe":"ignore", "pipe", "pipe"] });
    if(input){child.stdin.on("error",()=>{});child.stdin.end(input);}
    const chunks = [];
    let total = 0;
    child.stdout.on("data", chunk => {
      if(!total&&timing)timing.firstPcmMs+=performance.now()-began;
      total += chunk.length;
      if (total > maxBytes) child.kill();
      else chunks.push(chunk);
    });
    let processError,diagnostic="";
    child.stderr.on("data",chunk=>{diagnostic=(diagnostic+chunk).slice(-8192);});
    child.once("error", error => {processError=error;});
    child.once("close", code => {
      if(timing)timing.decodeMs+=performance.now()-began;
      if(processError){reject(processError);return;}
      if (code === 0 && total <= maxBytes) resolve(Buffer.concat(chunks));
      else reject(decodeError(diagnostic));
    });
  });
}

const remoteInput = ["-protocol_whitelist","http,https,tcp,tls,crypto"];
const isRelayHls=url=>/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36}\/root\.m3u8$/i.test(url);
function networkInput(url){
  if(isRelayHls(url))return ["-protocol_whitelist","http,tcp,crypto","-f","hls","-extension_picky","0"];
  return remoteInput;
}
function decodeError(text){
  const status=Number(/(?:HTTP (?:error )?|Server returned )(400|401|403|404|410|416|429|5\d\d)\b/i.exec(text)?.[1]);
  if(status)return statusError(status);
  if(/partial file|truncat|unexpected EOF|stream ends prematurely/i.test(text))return problem("incomplete-response");
  if(/invalid data|not a .*file|extension.*blocked/i.test(text))return problem("invalid-format");
  if(/timeout|timed out/i.test(text))return problem("timeout");
  return problem("decode-failed");
}

module.exports={run,networkInput};
