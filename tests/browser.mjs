// Opens a scratch Tabbit tab on a random loopback port for this run only.
import {execFile} from 'node:child_process';
import {harness} from './harness.mjs';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {promisify} from 'node:util';
const cli=join(process.env.LOCALAPPDATA,'Tabbit','LocalAgent','bin','tabbit-cli.exe');
const env={...process.env};
async function call(args,body){const op=promisify(execFile)(cli,args,{encoding:'utf8',env,windowsHide:true,timeout:30000});op.child.stdin.end(body);return (await op).stdout}
const d=JSON.parse(await call(['diagnose']));env.TABBIT_PLAYWRIGHT_INSTANCE=d.selector;
const html=readFileSync(new URL('../dist/preview.html',import.meta.url));
const server=createServer((req,res)=>{if((req.url!=='/'&&req.url!=='/c/demo-0001')||req.method!=='GET'){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(req.url==='/'?html:harness())});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const task='ASM-local-'+process.pid;
try{
  const result=await call(['nodejs','--task',task],`await page.goto('http://127.0.0.1:${server.address().port}/',{waitUntil:'load'});
  ${process.argv.includes('--shot')?`return await page.screenshot({fullPage:false});`:''}
  const result=await page.evaluate(async()=>{
    const root=document.querySelector('#surface').shadowRoot;
    const tick=()=>new Promise(r=>setTimeout(r,100));
    const check=(a,msg)=>{if(!a)throw Error(msg)};
    function hit(text){const b=[...root.querySelectorAll('button')].find(x=>x.getAttribute('aria-label')===text);check(b,'missing '+text);b.click()}
    const line=()=>root.querySelector('.line .choice');
    const n=()=>root.querySelectorAll('.line').length;
    await tick();check(n()>0,'empty list');
    hit('按日期排序');await tick();check(root.querySelector('.section').textContent.includes('今天'),'date');
    hit('按项目分组');await tick();hit('会话操作');
    [...root.querySelectorAll('.menu button')].find(b=>b.textContent.includes('置顶')).click();await tick();check(root.querySelector('.section').textContent.includes('置顶'),'pin');
    hit('搜索会话');await tick();
    const search=root.querySelector('.bar input');search.value='插件升级';search.dispatchEvent(new Event('input'));await tick();check(n()>=1&&line().title.includes('插件升级'),'search');
    line().click();await tick();check(document.querySelector('#title').textContent.includes('插件升级'),'select');
    hit('会话操作');[...root.querySelectorAll('.menu button')].find(b=>b.textContent==='归档').click();await tick();
    hit('关闭搜索');await tick();
    hit('已归档 · 1');await tick();hit('取消归档');await tick();check(n()===0,'restore');hit('返回');
    document.querySelector('#load').click();await tick();hit('按日期排序');await tick();const first=n();check(first>0&&first<70,'virtualization');
    const sc=root.querySelector('.scroll');sc.scrollTop=sc.scrollHeight;await tick();check(n()>0&&n()<70,'scroll');
    const end=n();hit('更多选项');await tick();const exitB=[...root.querySelectorAll('.menu button')].find(b=>b.textContent.includes('关闭预览'));check(exitB,'no exitB, menu='+JSON.stringify([...root.querySelectorAll('.menu button')].map(b=>b.textContent)));exitB.click();check(!root.querySelector('.asm'),'unmount');document.querySelector('#again').click();await tick();check(root.querySelector('button[aria-label="按项目分组"]'),'persist');
    return {ok:true,first,end};
  });
  await page.goto('http://127.0.0.1:${server.address().port}/c/demo-0001',{waitUntil:'load'});
  return {...result,...await page.evaluate(()=>window.exercise())};`);
  const answer=JSON.parse(result).result?.value;console.log(answer||result);if(!process.argv.includes('--shot')&&(!answer?.ok||!answer?.nativeRestored||!answer?.route))process.exitCode=1;
}finally{server.close();await call(['finish','--task',task,'--discard']).catch(()=>{})}
