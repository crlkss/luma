const fs = require("node:fs");
const path = require("node:path");

// Only structured scalars from this schema may enter the diagnostic files.
const numbers = new Set("ms generation candidate seeders duration status bytes length redirects probeMs captureMs analysisMs alignmentMs anchors sampleSeconds nearbyCues delay rate pid code rssMiB count season episode".split(" "));
const labels = new Set("operationId processId stage reason transport format process outcome range origin edition".split(" "));
const label = /^[a-z0-9_.:-]{1,90}$/i;

function openLog(directory, {limit=2_000_000, archives=3}={}) {
  const file=path.join(directory,"streamsync.jsonl");
  let tail=Promise.resolve();
  let size;
  let failure;
  function record(event, data={}) {
    if(!label.test(event))return;
    const row={at:new Date().toISOString(),event};
    for(const [key,value] of Object.entries(data)){
      if(numbers.has(key)&&typeof value==="number"&&Number.isFinite(value))row[key]=value;
      if(key==="mime"&&typeof value==="string"&&/^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,45}$/.test(value))row[key]=value;
      if(labels.has(key)&&typeof value==="string"&&label.test(value))row[key]=value;
      if(key==="infoHash"&&typeof value==="string"&&/^[a-f0-9]{40}$/i.test(value))row[key]=value;
      if(key==="languages"&&Array.isArray(value))row[key]=value.filter(code=>typeof code==="string"&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code)).slice(0,20);
      if(["primed","cached","learned","expected","nextPresent"].includes(key)&&typeof value==="boolean")row[key]=value;
    }
    const line=JSON.stringify(row)+"\n";
    const bytes=Buffer.byteLength(line);
    if(bytes>limit)return;
    tail=tail.then(async()=>{
      size??=(await fs.promises.stat(file).catch(error=>{if(error.code!=="ENOENT")throw error;}))?.size??0;
      if(size&&size+bytes>limit){
        try{
          for(let i=archives;i>0;i--){
            const from=i===1?file:file+"."+(i-1);
            await fs.promises.rename(from,file+"."+i).catch(error=>{if(error.code!=="ENOENT")throw error;});
          }
          size=0;
        }catch(error){failure=error;}
      }
      await fs.promises.appendFile(file,line);
      size+=bytes;
    }).catch(error=>{failure=error;size=undefined;});
  }
  return {record,async flush(){await tail;if(failure)throw failure;}};
}

module.exports={openLog};
