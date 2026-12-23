import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decide} from '../scripts/compat.mjs';
const meta={version:'2.43.0',sha256:'9fae6a7da1c5e4276bf019dcc301784adeddf7defb482794a33308106cebe9ec'};
const report={routeBuild:true,subscribe:true,unknownStatus:0,listed:28,count:28,summaries:36,visibleLinks:27,rendered:16};
test('已知构建仍需运行时检查',()=>{assert.equal(decide(meta,report).allow,true);for(const v of [{routeBuild:false},{subscribe:false},{unknownStatus:1},{count:27},{visibleLinks:30},{rendered:0}])assert.equal(decide(meta,{...report,...v}).allow,false)});
test('新版本、同版本不同包及缺失标记均保留原生',()=>{for(const v of [{...meta,version:'2.44.0'},{...meta,sha256:'other'},{}])assert.equal(decide(v,report).allow,false)});
