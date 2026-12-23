// Talk only to an existing Antigravity desktop window on loopback. No launcher, port scan or process changes.
import {execFileSync} from 'node:child_process';
export async function connectDesktop() {
  const cmd = `Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" | ForEach-Object {if ($_.CommandLine -match '--remote-debugging-port=(\\d+)') {$matches[1]}} | Sort-Object -Unique`;
  const port=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{windowsHide:true,encoding:'utf8',timeout:7000}).trim();
  if(!/^\d{1,5}$/.test(port)||+port<1||+port>65535) throw Error('没有唯一可用的反重力桌面调试端口');
  const url=`http://127.0.0.1:${port}`;
  const list=await (await fetch(url+'/json/list',{redirect:'error',signal:AbortSignal.timeout(2500)})).json();
  const targets=list.filter(t=>t.type==='page' && /^https?:\/\/127\.0\.0\.1:\d+\//.test(t.url));
  if(targets.length!==1) throw Error('未找到唯一的本地对话窗口，请保留原生侧栏');
  const socket=new URL(targets[0].webSocketDebuggerUrl);
  if(socket.origin!==`ws://127.0.0.1:${port}`||!socket.pathname.startsWith('/devtools/page/')) throw Error('窗口来源不匹配');
  return {id:targets[0].id, evaluate:expression=>evaluate(socket,expression)};
}
export async function desktop(expression){return (await connectDesktop()).evaluate(expression)}
function evaluate(socket,expression){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(socket);
    const timer=setTimeout(()=>finish(Error('窗口检测超时')),6500);
    let done=false;
    function finish(err,value){if(done)return;done=true;clearTimeout(timer);ws.close();if(err)reject(err);else resolve(value)}
    ws.onclose=()=>finish(Error('窗口已退出'));
    ws.onerror=()=>finish(Error('桌面窗口未连接'));
    ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true,userGesture:false,timeout:3500}}));
    ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id!==1)return;
      if(r.error||r.result?.exceptionDetails) return finish(Error(r.result?.exceptionDetails?.exception?.description?.split('\n')[0]||'窗口评估失败'));
      finish(null,r.result.result.value);
    };
  });
}
