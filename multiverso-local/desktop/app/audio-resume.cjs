const fs=require('node:fs');
const path=require('node:path');

function open(directory){
  const file=path.join(directory,'audio-resume.json');
  let records;
  try{records=new Map(JSON.parse(fs.readFileSync(file,'utf8')));}
  catch{records=new Map();}
  return {
    get(key){return records.get(key);},
    put(key,value){
      records.delete(key);
      records.set(key,value);
      if(records.size>100)records.delete(records.keys().next().value);
      const temp=file+'.tmp';
      try{fs.writeFileSync(temp,JSON.stringify([...records]));fs.renameSync(temp,file);}catch{}
    },
  };
}

module.exports={open};
