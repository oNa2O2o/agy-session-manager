import { runner } from '../scripts/build.mjs';
// Browser-side integration fixture for a synthetic host. No desktop connection.
export function harness() {
  return `<!doctype html><meta charset=utf-8><style>body{color:white;background:#141414}#wrap{position:relative;width:260px;height:600px}#list{height:100%}</style>
  <button data-testid="new-conversation-button">New Conversation</button>
  <div id="wrap"><div id="list" data-testid="conversation-list-sidebar"><button data-testid="sidebar-add-project-button">+</button><a href="/c/demo-0001">original</a></div></div>
  <script>
  const list=document.getElementById('list');
  const DEF='71149bef-02b8-4a86-adaa-8d81281dfcc4';
  const ids=['demo-0001','demo-0002'];
  const groups=[{id:DEF,label:'Antigravity工作目录',kind:'project',conversationIds:ids.slice()}];
  const sidebarProjects={p0:{id:DEF,name:'Antigravity工作目录',hideWhenEmpty:false,folderUris:['file:///e%3A/Antigravity%E5%B7%A5%E4%BD%9C%E7%9B%AE%E5%BD%95']}};
  const summaries=Object.fromEntries(ids.map((id,i)=>[id,{summary:'261223-测试-记录 '+i,status:1,createdTime:{seconds:9n},lastModifiedTime:{seconds:15n}}]));
  const store={getState:()=>({trajectorySummaries:{summaries},sidebarProjects:{projects:sidebarProjects},newConvoWorkspace:{projectIdsByCascadeId:{}}}),subscribe(cb){window.sync=cb;return ()=>{window.sync=null}}};
  const router={buildLocation:r=>({pathname:r.to==='/'?'/':'/c/'+r.params.cascadeId}),navigate:r=>history.replaceState(null,'',r.to==='/'?'/'+(r.search?.project?'?project='+r.search.project:''):'/c/'+r.params.cascadeId)};
  window.createdInProject=[];window.newProjectClicked=0;
  function startNew(k){/* AGENT_MANAGER_NEW_WORKSPACE_CONVERSATION */ window.createdInProject.push(k); router.navigate({to:'/',search:{project:k}});}
  const addMenu=[{type:'NEW_PROJECT',label:'New Project',onClick:()=>{window.newProjectClicked++;}}];
  const addBtn=list.querySelector('[data-testid="sidebar-add-project-button"]');
  function Wxe(){return 'sidebar-add-project-button';}
  addBtn.__reactFiber$fixture={return:{type:Wxe,memoizedState:{memoizedState:[startNew,[]],next:{memoizedState:[addMenu,[]]}}}};
  list.__reactFiber$fixture={memoizedState:{memoizedState:groups},memoizedProps:{value:{store}},return:{memoizedProps:{value:router}}};
  const toggle=()=>${runner('toggle')};
  const smoke=()=>${runner('smoke')};
  const mount=()=>${runner('mount')};
  const probe=()=>${runner('probe')};
  const native=()=>${runner('off')};
  window.exercise=async()=>{
    const check=(a,m)=>{if(!a)throw Error(m)};
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const root=()=>document.querySelector('[data-asm]')?.shadowRoot;
    check(probe().count===2&&!root()&&!list.inert,'probe side effect');
    const report=smoke();check(report.restored&&report.exitVisible&&!root()&&!window.sync&&!localStorage.getItem('asm:sidebar:v2'),'smoke');
    toggle();await wait(50);check(list.inert&&root().querySelectorAll('.line').length===2,'mount');
    check(mount().existing&&root(),'duplicate mount');
    // Test default new session goes to Antigravity工作目录 (both ASM button and native top button)
    root().querySelector('.toolbar button[aria-label="新建会话"]').click();await wait(50);
    check(window.createdInProject.at(-1)===DEF,'asm new session default project');
    document.querySelector('[data-testid="new-conversation-button"]').click();await wait(50);
    check(window.createdInProject.length===2&&window.createdInProject.at(-1)===DEF,'native top button default project');
    // Test New Project button invokes native NEW_PROJECT action
    root().querySelector('.foot-item button[aria-label="打开 / 新建项目…"]').click();await wait(50);
    [...root().querySelectorAll('.menu button')].find(b=>b.textContent.includes('新建本地')).click();await wait(50);
    check(window.newProjectClicked===1,'new project trigger');
    // Test navigation
    const target=[...root().querySelectorAll('.line button.choice')].find(n=>n.title.includes('记录 1'));
    target.click();await wait(80);check(location.pathname==='/c/demo-0002'&&root().querySelector('.line.current button').title.includes('记录 1'),'navigate');
    // Test virtual folder creation & inline rename & session inside folder
    root().querySelector('.group button[aria-label="项目操作"]').click();await wait(50);
    [...root().querySelectorAll('.menu button')].find(b=>b.textContent.includes('新建分组')).click();await wait(80);
    const editInput=root().querySelector('.folder .inline-edit input');check(editInput,'folder inline rename');
    editInput.value='自定义分组A';editInput.form.dispatchEvent(new Event('submit',{cancelable:true}));await wait(80);
    check(root().querySelector('.folder .name').textContent==='自定义分组A','folder renamed');
    // Clean unmount & fallback
    native();check(!root()&&!list.inert&&!window.sync,'unmount');
    toggle();groups[0].conversationIds=[];window.sync();await wait(2200);check(!root()&&!list.inert&&!window.sync,'fallback');
    return {nativeRestored:true,route:true,smokeRestored:report.restored,defaultProject:true,newProject:true,folderCreated:true};
  };
  </script>`;
}
