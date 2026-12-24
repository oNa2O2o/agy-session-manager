import {connectDesktop} from './client.mjs';
import {runner,bundle} from './build.mjs';
import {matches,decide,checkReport,validatedBuild} from './compat.mjs';
import {waitForReplacement} from './relay.mjs';
import {syncWindowPrefs} from './prefs-sync.mjs';
import {decode} from '../src/model.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {mkdirSync,readFileSync,writeFileSync,renameSync,statSync,rmSync} from 'node:fs';
const command=process.argv[2]||'probe';
const dir=join(homedir(),'.antigravity-session-manager');
const backup=join(dir,'asm-ui-backup.json'),review=join(dir,'last-verified-build.json'),lease=join(dir,'relay.json');
const check=fileURLToPath(new URL('./preflight.mjs',import.meta.url));
function inventory(){return JSON.parse(execFileSync(process.execPath,[check],{windowsHide:true,encoding:'utf8',timeout:9000}))}
function load(file){try{return JSON.parse(readFileSync(file,'utf8'))}catch{return null}}
function save(file,raw){
  mkdirSync(dir,{recursive:true});const tmp=file+'.'+process.pid+'.tmp';
  writeFileSync(tmp,raw,{mode:0o600,flag:'wx'});
  try{renameSync(tmp,file)}finally{rmSync(tmp,{force:true})}
}
async function savePrefs(client){
  const raw=await client.evaluate(`localStorage.getItem('asm:sidebar:v2') ?? localStorage.getItem('asm:sidebar:v1')`);
  if(!raw||raw.length>2000000)throw Error('没有可备份的 ASM 配置或配置过大');
  const norm=JSON.stringify(decode(raw));save(backup,norm);return {mode:'backup',file:backup};
}
async function trial(client,mode,active=()=>true){
  const meta=inventory(),verified=load(review),evaluate=client.evaluate;
  const known=matches(meta,verified);
  console.log({version:meta.version,matchedBuild:known});
  if(!known&&!['review','probe'].includes(mode))throw Error('客户端或 ACV 构建有变化，已保留原生。请使用更新后适配。');
  const report=await evaluate(runner('probe'));
  if(!report?.mode)throw Error('没有收到侧栏状态');
  const verdict=decide(meta,report,verified);
  if(mode==='probe')return {...report,...verdict};
  if(mode==='toggle'&&report.mounted){
    await syncWindowPrefs(client,{backupFile:backup}).catch(()=>{});
    return evaluate(runner('off'));
  }
  if(report.mounted&&mode==='mount'){
    const sync=await syncWindowPrefs(client,{backupFile:backup}).catch(()=>null);
    if(sync?.restoredToWindow){
      await evaluate(runner('off'));
      return evaluate(runner('mount'));
    }
    return {mode:'preview',existing:true};
  }
  if(report.mounted||!checkReport(report))throw Error('先恢复原生界面，并确认会话列表完整');
  if(mode!=='review'&&!verdict.allow)throw Error(verdict.message);
  const smoke=await evaluate(runner('smoke'));
  const stamp=validatedBuild(meta,report,smoke);
  if(inventory().sha256!==meta.sha256)throw Error('检测期间安装包发生变化，已停止');
  if(!active())return {mode:'cancelled'};
  if(mode==='smoke')return smoke;
  if(mode==='review')save(review,JSON.stringify(stamp));
  if(mode==='review'&&await evaluate(`(localStorage.getItem('asm:sidebar:v2') ?? localStorage.getItem('asm:sidebar:v1'))===null`))return {mode:'reviewed',empty:true};
  if(mode==='restore'){
    if(statSync(backup).size>8000000)throw Error('备份文件过大');
    const raw=JSON.stringify(decode(readFileSync(backup,'utf8')));
    const ok=await evaluate(`(()=>{${bundle(['model'])}\nconst k='asm:sidebar:v2';if(window[Symbol.for('asm.preview.v1')]||localStorage.getItem(k)!==null)return false;const raw=${JSON.stringify(raw)};decode(raw);localStorage.setItem(k,raw);return true})()`);
    if(!ok)throw Error('当前已有配置，已保留现有状态');return {mode:'restored'};
  }
  const synced=await syncWindowPrefs(client,{backupFile:backup}).catch(e=>({error:e.message}));
  if(synced?.restoredToWindow)console.log({prefsRestored:synced});
  return evaluate(runner('mount'));
}
async function relay(first){
  if(!first.id||!matches(inventory(),load(review)))throw Error('初始窗口未验证');
  const current=await first.evaluate(runner('probe'));
  if(!current?.mounted||!checkReport(current))throw Error('请从已启用 ASM 的对话窗口启动更新接力');
  await savePrefs(first);
  const token=process.pid+'-'+Date.now();save(lease,JSON.stringify({token}));
  const active=()=>load(lease)?.token===token;
  try{
    const next=await waitForReplacement({previous:first.id,active,inspect:async previous=>{
      const client=await connectDesktop();if(client.id===previous)return null;
      const meta=inventory();
      return {id:client.id,client,sha256:meta.sha256,ready:true};
    }});
    if(!next||!active())return {mode:'expired-or-cancelled'};
    if(!matches(inventory(),load(review)))throw Error('新构建需要先执行更新后适配');
    if(!await next.client.evaluate(`(localStorage.getItem('asm:sidebar:v2') ?? localStorage.getItem('asm:sidebar:v1'))!==null`))throw Error('新窗口没有本地设置，请确认账号后手动恢复偏好');
    return await trial(next.client,'mount',active);
  }finally{if(active())rmSync(lease,{force:true})}
}
async function run(){
  if(!['probe','smoke','toggle','mount','reload','review','off','backup','restore','relay','sync'].includes(command))throw Error('用法：node scripts/desktop.mjs probe|smoke|toggle|mount|reload|review|off|backup|restore|relay|sync');
  if(['off','toggle','mount','reload','review'].includes(command))rmSync(lease,{force:true});
  const client=await connectDesktop();
  if(command==='sync'){
    const synced=await syncWindowPrefs(client,{backupFile:backup});
    if(synced.restoredToWindow){
      const state=await client.evaluate(runner('probe'));
      if(state?.mounted){await client.evaluate(runner('off'));await trial(client,'mount')}
    }
    return synced;
  }
  if(command==='off'){
    await syncWindowPrefs(client,{backupFile:backup}).catch(()=>{});
    return client.evaluate(runner('off'));
  }
  if(command==='reload'){
    await syncWindowPrefs(client,{backupFile:backup}).catch(()=>{});
    await client.evaluate(runner('off'));
    return trial(client,'mount');
  }
  if(command==='backup')return savePrefs(client);
  if(command==='relay')return relay(client);
  return trial(client,command);
}
try{
  const result=await run();console.log(result);
  if(result?.mode==='reviewed'&&result.empty)process.exitCode=3;
}catch(e){console.error(e.message);process.exitCode=1}
