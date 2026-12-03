const slash=String.fromCharCode(92);
const clean=(text,limit)=>String(text||'').replace(/[{}\\]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
const tags=(...values)=>'{'+slash+values.join(slash)+'}';
const alpha=(opacity)=>'alpha&H'+Math.round(255*(1-opacity)).toString(16).padStart(2,'0')+'&';

function wrap(text,limit,rows){
 const words=text.split(' ');
 const lines=[];
 let line='';
 for(const word of words){
   if(line&&line.length+word.length+1>limit){lines.push(line);line='';}
   if(lines.length===rows)break;
   line+=(line?' ':'')+word;
 }
 if(line&&lines.length<rows)lines.push(line);
 if(lines.join(' ').length<text.length&&lines.length)lines[lines.length-1]+='…';
 return lines.join(slash+'N');
}

module.exports=function pauseFrame(metadata,width,opacity){
 const x=Math.round(width*.12);
 const text=(value,y,size,bold=false,color='FFFFFF',alignment=7,left=x)=>
   tags('an'+alignment,'pos('+left+','+y+')','fnSegoe UI','fs'+size,'b'+Number(bold),
        'bord0','shad0','1c&H'+color+'&',alpha(opacity))+value;
 const shade=tags('an7','pos(0,0)','p1','bord0','shad0','1c&H000000&',alpha(opacity*.63))
   +'m 0 0 l '+width+' 0 '+width+' 720 0 720';
 const drop=Math.round((1-opacity)*13);
 const name=wrap(clean(metadata.title,160),Math.max(17,Math.floor(width/37)),2);
 const nameLines=name.split(slash+'N').length;
 const labelY=238+nameLines*48+drop;
 const season=clean(metadata.season,45);
 const episode=wrap(clean(metadata.episode,140),Math.max(24,Math.floor(width/26)),2);
 const overviewY=labelY+(season?30:0)+(episode?episode.split(slash+'N').length*30:0)+17;
 const lines=[
   shade,
   text('Estás viendo',188+drop,19,false,'DDDDDD'),
   text(name,224+drop,44,true),
   ...(season?[text(season,labelY,18,false,'DDDDDD')]:[]),
   ...(episode?[text(episode,labelY+(season?30:0),25,true)]:[]),
   ...(metadata.overview?[text(wrap(clean(metadata.overview,450),Math.max(28,Math.min(76,Math.floor(width/18))),4),overviewY,20,false,'DDDDDD')]:[]),
 ];
 return ['osd-overlay',37,'ass-events',lines.join('\n'),width,720];
};
