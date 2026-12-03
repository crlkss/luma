// Node 22+. Run with YYYY-MM-DD [folder containing the two official gzips].
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdir, rename, writeFile } = require("node:fs/promises");
const { once } = require("node:events");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { Readable, pipeline } = require("node:stream");
const { createGunzip } = require("node:zlib");
const library = require("./index.json");

async function inventory(kind, date, folder, available) {
  const [year, month, day] = date.split("-");
  const url = `https://files.tmdb.org/p/exports/${kind}_ids_${month}_${day}_${year}.json.gz`;
  const input = folder ? createReadStream(path.join(folder, kind+".json.gz")) :
    await fetch(url, {signal:AbortSignal.timeout(180000)}).then(response=>{
      if(!response.ok || !response.body)throw new Error(`${kind}: HTTP ${response.status}`);
      return Readable.fromWeb(response.body);
    });
  const inflater=createGunzip();
  pipeline(input,inflater,error=>{if(error)inflater.destroy(error);});
  const rows = createInterface({input:inflater, crlfDelay:Infinity});
  const dir=path.join(__dirname,"../data/tmdb-inventory");
  await mkdir(dir,{recursive:true});
  const target=path.join(dir,`${date}-${kind}.ids`);
  const output=createWriteStream(target+".tmp");
  output.on("error",error=>inflater.destroy(error));
  const ids=new Set();
  let covered=0;
  try {
    for await(const line of rows) {
      if(!line.trim())continue;
      const {id, adult}=JSON.parse(line);
      if(adult===true || !Number.isSafeInteger(id) || id<1 || ids.has(id))continue;
      ids.add(id);
      if(available.has(id))covered++;
      if(!output.write(id+"\n"))await once(output,"drain");
    }
    if(!ids.size)throw new Error(`${kind}: exportación vacía.`);
    const done=once(output,"finish");
    output.end();
    await done;
    await rename(target+".tmp",target);
  }finally {
    rows.close();
    output.destroy();
  }
  return {total:ids.size,covered};
}

async function main() {
  const [date,folder]=process.argv.slice(2);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||"") || Number.isNaN(Date.parse(date))) {
    throw new Error("Indica la fecha del archivo oficial con formato AAAA-MM-DD.");
  }
  const movies=new Set(),series=new Set(),episodes=new Set();
  for(const [key,variants] of Object.entries(library.titles)){
    if(!variants.length)continue;
    const [type,id]=key.split(":");
    if(type==="movie")movies.add(Number(id));
    else if(/^tv:\d+:\d+:\d+$/.test(key)){series.add(Number(id));episodes.add(key);}
  }
  for(const [canonical,alternate] of Object.entries(library.episodeAliases||{})){
    const match=/^tv:([1-9]\d*):[1-9]\d*:[1-9]\d*$/.exec(canonical);
    if(!match||!/^tv:[1-9]\d*:absolute:[1-9]\d*$/.test(alternate)
      ||alternate.split(":")[1]!==match[1]||!library.titles[alternate]?.length)continue;
    series.add(Number(match[1]));
    episodes.add(canonical);
  }
  const [movieResult,seriesResult]=await Promise.all([
    inventory("movie",date,folder,movies),inventory("tv_series",date,folder,series),
  ]);
  const counts={date,movies:movieResult,series:seriesResult,episodes:episodes.size};
  const file=path.join(__dirname,"coverage.json");
  await writeFile(file+".tmp",JSON.stringify(counts,null,2)+"\n");
  await rename(file+".tmp",file);
  console.log(JSON.stringify(counts));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
