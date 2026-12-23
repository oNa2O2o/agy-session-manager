// One update window, not a resident service. No client control: observe, validate once, then return.
export async function waitForReplacement({previous,inspect,active,now=Date.now,pause=ms=>new Promise(r=>setTimeout(r,ms)),limit=15*60*1000,step=6000}){
  if(!previous)throw Error('未识别初始窗口');
  const deadline=now()+limit;
  let candidate=null;
  while(now()<deadline&&active()){
    await pause(step);
    if(!active()||now()>=deadline)break;
    let next;
    try{next=await inspect(previous)}catch{candidate=null;continue}
    if(!next?.id||next.id===previous||!next.sha256||!next.ready){candidate=null;continue}
    if(candidate?.id===next.id&&candidate.sha256===next.sha256&&now()<deadline&&active())return next;
    candidate=next;
  }
  return null;
}
