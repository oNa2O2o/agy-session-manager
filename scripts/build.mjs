import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const base=fileURLToPath(new URL('../',import.meta.url));
const read=path=>readFileSync(resolve(base,path),'utf8').replace(/\r\n/g,'\n');
// All application modules are local, single-line named imports only. No runtime module loader or network requests.
export function bundle(names){return names.map(n=>read('src/'+n+'.mjs').replace(/^import \{[\s\S]*?\} from '\.\/[\w-]+\.mjs';\r?$/gm,'').replace(/^export /gm,'')).join('\n')}
export const css=read('src/sidebar.css');
export function runner(cmd){return `(()=>{'use strict';\n${bundle(['model','view','adapter','runtime'])}\nreturn runtime(${JSON.stringify(cmd)},${JSON.stringify(css)})})()`}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const script=`(()=>{'use strict';\n${bundle(['model','view','demo'])}\ndemo(${JSON.stringify(css)})})()`;
  const sha=createHash('sha256').update(script).digest('base64');
  const text=read('src/demo.html').replace('ASM_HASH',sha).replace('/* ASM_SCRIPT */',()=>script);
  mkdirSync(resolve(base,'dist'),{recursive:true});writeFileSync(resolve(base,'dist/preview.html'),text);
  console.log('dist/preview.html',Buffer.byteLength(text),'bytes');
  const entries=[
    ['试用侧栏','toggle'],['恢复原生','off'],
    ['更新接力','relay','现在备份 ASM 偏好，并在 15 分钟内等待一次反重力窗口重启？仅已验证的构建且偏好仍在时自动恢复。请自行完成官方更新并打开对话。双击“恢复原生”可取消。'],
    ['更新后适配','review','请确认反重力、汉化和 ACV 已更新完毕，且已打开当前版本的一个本地会话。是否对该构建执行实际布局与还原检查？通过后记住此构建，有偏好时启用增强列表。'],
    ['备份偏好','backup','用当前窗口的 ASM 偏好替换上次本地备份？'],
    ['恢复偏好','restore','请确认此窗口使用之前备份时的账号。仅在没有现有配置时导入 ASM 偏好，之后双击试用侧栏。']
  ];
  for(const [filename,cmd,prompt] of entries){
    // User-invoked only. No startup registration, no daemon, no process termination.
    const source=`Option Explicit\r\nDim f,s,base,q,exe,code\r\nSet f=CreateObject("Scripting.FileSystemObject")\r\nSet s=CreateObject("WScript.Shell")\r\nbase=f.GetParentFolderName(WScript.ScriptFullName)\r\nq=Chr(34)\r\nexe=s.ExpandEnvironmentStrings("%ProgramFiles%") & "\\nodejs\\node.exe"\r\nIf Not f.FileExists(exe) Then WScript.Quit 2\r\n${prompt?`If MsgBox("${prompt}", 292, "ASM · ${filename}") <> 6 Then WScript.Quit 0\r\n`:''}code=s.Run(q & exe & q & " " & q & base & "\\scripts\\desktop.mjs" & q & " ${cmd}",0,True)\r\nIf code=3 Then\r\n  MsgBox "适配检查已通过。当前窗口没有 ASM 偏好，可先恢复偏好，再双击试用侧栏。",64,"ASM"\r\nElseIf code<>0 Then\r\n  MsgBox "未完成${filename}。请确认仅有一个打开的本地对话，且左栏已展开。新构建请先执行更新后适配，偏好不会强制覆盖。",48,"ASM"\r\nEnd If\r\nWScript.Quit code\r\n`;
    writeFileSync(resolve(base,filename+'.vbs'),'\ufeff'+source,'utf16le');
  }
  const shortcutEntries=[
    ['安装快捷方式','install','安装 ASM 启动器，并默认替换桌面 / 开始菜单原有的 Antigravity 快捷方式（自动备份原快捷方式，可随时一键恢复）？','ASM 启动器安装完成，已替换原有 Antigravity 快捷方式。以后直接双击原 Antigravity 图标即可自动等待代理并加载侧栏与偏好。'],
    ['卸载快捷方式','uninstall','卸载 ASM 启动器，并恢复原有的 Antigravity 快捷方式？','已恢复原有的 Antigravity 快捷方式。']
  ];
  for(const [filename,cmd,prompt,okMsg] of shortcutEntries){
    const source=`Option Explicit\r\nDim f,s,base,q,exe,code\r\nSet f=CreateObject("Scripting.FileSystemObject")\r\nSet s=CreateObject("WScript.Shell")\r\nbase=f.GetParentFolderName(WScript.ScriptFullName)\r\nq=Chr(34)\r\nexe=s.ExpandEnvironmentStrings("%ProgramFiles%") & "\\nodejs\\node.exe"\r\nIf Not f.FileExists(exe) Then\r\n  MsgBox "未找到 Node.js：" & exe,48,"ASM"\r\n  WScript.Quit 2\r\nEnd If\r\nIf MsgBox("${prompt}", 292, "ASM · ${filename}") <> 6 Then WScript.Quit 0\r\ncode=s.Run(q & exe & q & " " & q & base & "\\scripts\\install.mjs" & q & " ${cmd}",0,True)\r\nIf code=0 Then\r\n  MsgBox "${okMsg}",64,"ASM"\r\nElse\r\n  MsgBox "未完成${filename}（错误码 " & code & "）。可在命令行运行 node scripts/install.mjs ${cmd} 查看详情。",48,"ASM"\r\nEnd If\r\nWScript.Quit code\r\n`;
    writeFileSync(resolve(base,filename+'.vbs'),'\ufeff'+source,'utf16le');
  }
}
