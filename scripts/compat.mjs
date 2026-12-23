// Only a matching version AND a matching package fingerprint qualify for automatic reuse.
const trials=new Map([
  ['2.43.0','9fae6a7da1c5e4276bf019dcc301784adeddf7defb482794a33308106cebe9ec']
]);
export function matches(meta,reviewed){
  return typeof meta?.version==='string' && /^\d+\.\d+\.\d+$/.test(meta.version)
    && /^[a-f0-9]{64}$/.test(meta.sha256)
    && (trials.get(meta.version)===meta.sha256 || (reviewed?.adapter===1 && reviewed.version===meta.version && reviewed.sha256===meta.sha256));
}
export function checkReport(r){
  if(!r || ![r.listed,r.count,r.summaries,r.visibleLinks,r.rendered].every(n=>Number.isSafeInteger(n)&&n>=0))return false;
  return r.routeBuild===true && r.subscribe===true && r.unknownStatus===0 && r.listed>0 && r.listed===r.count && r.listed<=r.summaries && r.visibleLinks<=r.listed && (r.rendered>0 || r.groups>0);
}
export function validatedBuild(meta,probe,smoke){
  if(!/^\d+\.\d+\.\d+$/.test(meta.version)||!(/^[a-f0-9]{64}$/).test(meta.sha256))throw Error('未知构建格式');
  if(!checkReport(probe)||probe.mounted||!checkReport(smoke)||smoke.mode!=='smoke'||!smoke.restored||!smoke.exitVisible||smoke.offset>2||!(smoke.width>=180&&smoke.height>=120)||probe.listed!==smoke.listed)throw Error('窗口实际挂载检查未通过');
  return {adapter:1,version:meta.version,sha256:meta.sha256};
}
export function decide(meta,report,reviewed){
  if(!matches(meta,reviewed))return {allow:false,message:'客户端或 ACV 版本已变化，保留原生列表，需重新适配。'};
  if(!checkReport(report))return {allow:false,message:'当前窗口未通过侧栏兼容检测，保留原生列表。'};
  return {allow:true,message:'已通过当前构建及窗口检查，可临时试用。'};
}
