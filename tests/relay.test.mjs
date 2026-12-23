import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForReplacement} from '../scripts/relay.mjs';
import {matches,validatedBuild} from '../scripts/compat.mjs';
function simulate(changes,stop=Infinity){
  let tick=0;
  return waitForReplacement({previous:'a',limit:12,step:1,now:()=>tick,active:()=>tick<stop,
    pause:async()=>{tick++},inspect:async()=>{const state=changes.shift();if(!state)throw Error('暂未就绪');return {id:state[0],sha256:state[1],ready:true}}});
}
test('接力忽略旧窗口、短暂中断和更新期间变化的安装包',async()=>{
  assert.deepEqual(await simulate(['a1','a1',null,'b1','b2','b3','b3']),{id:'b',sha256:'3',ready:true});
});
test('接力排除不稳定窗口、取消和超时',async()=>{
  assert.equal(await simulate(['b2','c2',null,'c2']),null);
  assert.equal(await simulate(['b2','b2'],2),null);
  assert.equal(await simulate(['a3','a3']),null);
});
const meta={version:'9.99.9',sha256:'b'.repeat(64)};
const data={listed:29,count:29,summaries:37,visibleLinks:28,rendered:16,routeBuild:true,subscribe:true,unknownStatus:0};
const smoke={...data,mode:'smoke',restored:true,exitVisible:true,offset:0,width:256,height:654};
test('检查通过后，批准仅适用于相同构建和适配器',()=>{
  const stamp=validatedBuild(meta,data,smoke);
  assert.equal(matches(meta),false);assert.equal(matches(meta,stamp),true);
  assert.equal(matches({...meta,sha256:'a'.repeat(64)},stamp),false);
  assert.equal(matches(meta,{...stamp,adapter:0}),false);
});
test('侧栏偏位、退出按钮不可见、挂载未还原或计数变化都停止适配',()=>{
  for(const change of [{offset:3},{restored:false},{exitVisible:false},{width:140},{count:28,listed:28},{routeBuild:false}])assert.throws(()=>validatedBuild(meta,data,{...smoke,...change}));
});
