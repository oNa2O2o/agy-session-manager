import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initial,
  model,
  action,
  dateBucket,
  decode,
  present,
  snapshotSessions,
  FOLDER_LIMIT,
  FOLDER_SESSION_LIMIT,
  folderSortKey,
  parseSearchTerms,
  locateSessionTarget,
} from '../src/model.mjs';
import { catalog, millis, activity, findDefaultProjectId } from '../src/adapter.mjs';

const now = new Date(2026, 11, 23, 11, 30).getTime();
const DEF_ID = '71149bef-02b8-4a86-adaa-8d81281dfcc4';

function make(n = 20) {
  return {
    active: 'item-0000',
    defaultProjectId: DEF_ID,
    projects: [
      { id: DEF_ID, name: 'Antigravity工作目录', kind: 'project', hideWhenEmpty: false, isDefault: true },
      { id: 'proj-b', name: '其他项目', kind: 'project', hideWhenEmpty: false, isDefault: false },
    ],
    rows: Array.from({ length: n }, (_, i) => ({
      id: 'item-' + String(i).padStart(4, '0'),
      created: now - i * 2000,
      updated: now - i * 1000,
      title: `261223-奇点-素材 ${i}`,
      project: 'Antigravity工作目录',
      projectId: DEF_ID,
      status: 'idle',
    })),
  };
}
const sessionLines = m => m.lines.filter(l => l.type === 'session');

test('保留完整原始标题，不按标签自动拆组，空旧项目默认隐藏', () => {
  const d = make(3);
  d.rows[1].title = '261223-开发-侧栏';
  d.rows[2].title = '完全无标签标题';
  const m = model(d, initial());
  // 本地分页扁平展示，不显示多余的项目层级头，但仍记录可见与隐藏项目
  assert.equal(m.lines.filter(l => l.type === 'group').length, 0);
  assert.equal(m.projects.length, 1);
  assert.equal(m.hiddenProjects.length, 1);
  assert.deepEqual(
    sessionLines(m).map(l => l.row.title),
    ['261223-奇点-素材 0', '261223-开发-侧栏', '完全无标签标题']
  );
});

test('虚拟文件夹：创建、移入、重命名、折叠、归档撤销、删除分组保留会话', () => {
  const d = make(4), p = initial();
  action(p, { kind: 'create-folder', id: 'f1', projectId: DEF_ID, name: '素材分组', ids: ['item-0001', 'item-0002'], now });
  let m = model(d, p);
  const fLine = m.lines.find(l => l.type === 'folder' && l.folder.id === 'f1');
  assert.ok(fLine && fLine.expanded && fLine.members.length === 2);
  assert.equal(sessionLines(m).filter(l => l.folderId === 'f1').length, 2);

  action(p, { kind: 'rename-folder', folderId: 'f1', value: '主线素材' });
  assert.equal(p.folders.f1.name, '主线素材');

  action(p, { kind: 'fold', key: 'folder:f1', defaultClosed: true });
  m = model(d, p);
  assert.equal(sessionLines(m).filter(l => l.folderId === 'f1').length, 0);

  // 搜索时自动展开匹配分组
  d.rows[1].title = '独一无二任务标题';
  const sm = model(d, p, { query: '独一无二' });
  assert.equal(sessionLines(sm).length, 1);
  assert.equal(sessionLines(sm)[0].row.id, 'item-0001');

  // 归档分组 + 撤销
  const snap = snapshotSessions(p, ['item-0001', 'item-0002']);
  action(p, { kind: 'archive-folder', folderId: 'f1', rows: [d.rows[1], d.rows[2]], now: now + 10 });
  assert.equal(model(d, p).lines.filter(l => l.type === 'folder').length, 0);
  assert.equal(model(d, p, { archive: true }).count, 2);

  action(p, { kind: 'restore-snapshot', snapshot: snap, folderId: 'f1' });
  assert.equal(model(d, p).lines.filter(l => l.type === 'folder').length, 1);

  // 删除分组后会话仍在项目根下
  action(p, { kind: 'delete-folder', folderId: 'f1' });
  assert.equal(p.folders.f1, undefined);
  assert.equal(p.folderOf['item-0001'], undefined);
  assert.equal(sessionLines(model(d, p)).length, 4);
});

test('超过六条时显示运行、等待、未读、选中；每次增加二十', () => {
  const d = make(40), p = initial();
  d.rows[11].status = 'waiting';
  d.rows[27].status = 'running';
  d.rows[34].unread = true;
  d.active = d.rows[39].id;
  const before = model(d, p);
  const shownIds = sessionLines(before).map(l => l.row.id);
  // 运行/等待自动置顶在前，未读与选中仍在可见范围内
  assert.ok(shownIds.includes(d.rows[11].id));
  assert.ok(shownIds.includes(d.rows[27].id));
  assert.ok(shownIds.includes(d.rows[34].id));
  assert.ok(shownIds.includes(d.rows[39].id));
  assert.equal(shownIds.length, 8);
  const more = before.lines.find(l => l.type === 'more');
  assert.equal(more.amount, 32);
  assert.equal(sessionLines(model(d, p, { more: { [more.moreKey]: more.next } })).length, 28);
});

test('置顶互斥、归档、恢复、后续活动自动返回', () => {
  const p = initial(), d = make(1), row = d.rows[0];
  action(p, { kind: 'pin', row, now });
  assert.equal(model(d, p).lines[0].type, 'pinned-header');

  const snap = snapshotSessions(p, [row.id]);
  action(p, { kind: 'archive', row, now });
  assert.equal(model(d, p).count, 0);
  assert.equal(model(d, p, { archive: true }).count, 1);
  assert.equal(p.sessions[row.id].pinnedAt, undefined);

  action(p, { kind: 'restore-snapshot', snapshot: snap });
  assert.equal(model(d, p).lines[0].type, 'pinned-header');

  action(p, { kind: 'archive', row, now });
  row.updated++;
  assert.equal(model(d, p).count, 1);
});

test('进行中、等待输入、未知状态禁止归档', () => {
  for (const status of ['running', 'waiting', 'unknown']) {
    assert.throws(() => action(initial(), { kind: 'archive', row: { ...make(1).rows[0], status } }));
  }
});

test('项目置顶、排序与打开空项目展示', () => {
  const d = make(2), p = initial();
  d.projects.forEach(pr => { pr.scope = 'cloud'; });
  d.rows.forEach(r => { r.scope = 'cloud'; });
  action(p, { kind: 'set-scope', scope: 'cloud' });
  const opened = new Set(['proj-b']);
  const keys = model(d, p, { openedProjects: opened }).orderKeys;
  assert.deepEqual(keys, [DEF_ID, 'proj-b']);
  action(p, { kind: 'record-projects', keys });
  action(p, { kind: 'move-project', projectId: 'proj-b', anchorId: DEF_ID, after: false });
  assert.deepEqual(model(d, p, { openedProjects: opened }).orderKeys, ['proj-b', DEF_ID]);
  action(p, { kind: 'pin-project', projectId: DEF_ID });
  assert.deepEqual(model(d, p, { openedProjects: opened }).orderKeys, [DEF_ID, 'proj-b']);
  assert.ok(model(d, p, { openedProjects: opened }).lines.some(l => l.type === 'empty' && l.project.id === 'proj-b'));
});

test('跨项目移入虚拟文件夹（如 Outside of Project 拖入 Antigravity工作目录 分组）', () => {
  const d = make(2), p = initial();
  d.rows[1].projectId = 'proj-b';
  action(p, { kind: 'create-folder', id: 'f-cross', projectId: DEF_ID, name: '汇总', ids: ['item-0001'], now });
  const m = model(d, p);
  const cross = sessionLines(m).find(l => l.row.id === 'item-0001');
  assert.equal(cross.project.id, DEF_ID);
  assert.equal(cross.folderId, 'f-cross');
});

test('按日期排序模式：使用本地午夜，运行中始终在今天', () => {
  const row = make(1).rows[0];
  for (const [days, label] of [[0, '今天'], [1, '昨天'], [7, '过去 7 天'], [8, '更早']]) {
    row.updated = new Date(2026, 11, 23 - days, 0).getTime();
    assert.equal(dateBucket(row, now), label);
  }
  row.status = 'running';
  assert.equal(dateBucket(row, now), '今天');
});

test('v1 配置自动迁移为 v2，损坏或未知版本报错', () => {
  assert.throws(() => decode('{'));
  assert.throws(() => decode('{"v":9}'));
  const migrated = decode(JSON.stringify({ v: 1, revision: 3, mode: 'date', compact: true, flags: { 'abc-123': { pin: 100 } }, fold: {}, names: { 'workspace:p1': '别名' }, order: ['workspace:p1'], stars: { 'workspace:p1': true } }));
  assert.equal(migrated.v, 2);
  assert.equal(migrated.listMode, 'recent');
  assert.equal(migrated.sessions['abc-123'].pinnedAt, 100);
  assert.equal(migrated.projectNames.p1, '别名');
  assert.ok(migrated.projects.p1.pinnedAt);
});

test('适配器识别默认工作目录、支持新建草稿页（active=null）与全项目列表', () => {
  const id = 'demo-12345';
  const summaries = { [id]: { summary: 'A', status: 1 } };
  const groups = [{ id: 'outside-of-project', label: 'Outside of Project', kind: 'project', conversationIds: [id] }];
  const sidebarProjects = {
    a: { id: DEF_ID, name: 'Antigravity工作目录', hideWhenEmpty: false, folderUris: ['file:///e%3A/Antigravity%E5%B7%A5%E4%BD%9C%E7%9B%AE%E5%BD%95'] },
    b: { id: 'outside-of-project', name: 'Outside of Project', hideWhenEmpty: false, folderUris: [] },
  };
  const draft = catalog(summaries, groups, sidebarProjects, null, DEF_ID, [id]);
  assert.equal(draft.defaultProjectId, DEF_ID);
  assert.equal(draft.active, null);
  assert.equal(draft.projects.length, 2);
  assert.equal(findDefaultProjectId(draft.projects), DEF_ID);
  assert.equal(millis({ seconds: 123n, nanos: 45000000 }), 123045);
  assert.equal(activity({ status: 2, waitingSteps: [{}] }), 'waiting');
});

test('本地与云端分页隔离：默认仅展示本地会话与项目，切换分页后展示云端/跨设备会话', () => {
  const localId = 'local-11111111';
  const cloudId = 'cloud-22222222';
  const remoteId = 'rc~hostA-v2~33333333';
  const remoteProj = 'rc~hostA-v2~proj-remote';
  const localProj = 'proj-local-1';
  const summaries = {
    [localId]: { summary: '本地任务', status: 1, cloud: false },
    [cloudId]: { summary: '云端任务', status: 1, cloud: true },
    [remoteId]: { summary: '跨设备云端任务', status: 1, cloud: false },
  };
  const groups = [
    { id: localProj, label: '本地项目', kind: 'project', conversationIds: [localId] },
    { id: 'outside-of-project', label: 'Outside of Project', kind: 'project', conversationIds: [cloudId] },
    { id: remoteProj, label: '远程项目', kind: 'project', conversationIds: [remoteId] },
  ];
  const sidebarProjects = {
    a: { id: localProj, name: '本地项目', hideWhenEmpty: false, folderUris: [] },
    b: { id: 'outside-of-project', name: 'Outside of Project', hideWhenEmpty: true, folderUris: [] },
    c: { id: remoteProj, name: '远程项目', hideWhenEmpty: false, folderUris: [] },
  };
  const data = catalog(summaries, groups, sidebarProjects, localId, null, [localId, cloudId, remoteId]);
  assert.equal(data.rows.find(r => r.id === localId).scope, 'local');
  assert.equal(data.rows.find(r => r.id === cloudId).scope, 'cloud');
  assert.equal(data.rows.find(r => r.id === remoteId).scope, 'cloud');

  const p = initial();
  const localView = model(data, p);
  assert.equal(localView.activeScope, 'local');
  assert.equal(localView.totalCount, 3);
  assert.deepEqual(localView.scopes.map(s => [s.id, s.liveCount]), [['local', 1], ['cloud', 2]]);
  assert.equal(localView.lines.filter(l => l.type === 'group').length, 0);
  assert.deepEqual(sessionLines(localView).map(l => l.row.id), [localId]);
  assert.deepEqual(localView.projects.map(pr => pr.id), [localProj]);

  action(p, { kind: 'set-scope', scope: 'cloud' });
  const cloudView = model(data, p);
  assert.equal(cloudView.activeScope, 'cloud');
  assert.ok(cloudView.lines.some(l => l.type === 'group'));
  assert.deepEqual(sessionLines(cloudView).map(l => l.row.id).sort(), [cloudId, remoteId]);
});

test('活动会话（运行中/产生新活动）带着所在文件夹稳定置顶，仅点选查看不会临时乱跳', () => {
  const d = make(4);
  const p = initial();
  // 模拟旧的伪未来 rank（如 3e12 / 2e12）不应压制真实新活动
  action(p, { kind: 'create-folder', id: 'f-new', projectId: DEF_ID, name: '新分组', ids: [d.rows[0].id], now: now - 50000 });
  action(p, { kind: 'create-folder', id: 'f-old', projectId: DEF_ID, name: '旧分组', ids: [d.rows[3].id], now: now - 50000 });
  p.folders['f-new'].rank = 3000000000000;
  p.folders['f-new'].rankedAt = now - 50000;
  action(p, { kind: 'set-fold', key: 'folder:f-new', closed: false });
  action(p, { kind: 'set-fold', key: 'folder:f-old', closed: false });

  // 1. 仅选中旧会话（idle）不应导致它临时上移、取消选中又跳回
  d.active = d.rows[3].id;
  const mSelect = model(d, p, {}, now);
  assert.equal(mSelect.lines[0].type, 'folder');
  assert.equal(mSelect.lines[0].folder.id, 'f-new');

  // 2. 当旧分组内的会话进入运行中，旧分组带着它浮到最顶端
  d.rows[3].status = 'running';
  d.rows[3].updated = now + 5000;
  const mRun = model(d, p, {}, now + 5000);
  assert.equal(mRun.lines[0].type, 'folder');
  assert.equal(mRun.lines[0].folder.id, 'f-old');

  // 3. 运行结束变回 idle 且切换选中其他会话后，旧分组因最新活跃时间仍稳稳留在最顶端，不跳回
  d.rows[3].status = 'idle';
  d.active = d.rows[0].id;
  const mAfter = model(d, p, {}, now + 6000);
  assert.equal(mAfter.lines[0].type, 'folder');
  assert.equal(mAfter.lines[0].folder.id, 'f-old');
});

test('Pi-Web 对齐：虚拟文件夹默认显示前 3 个（含活跃占位），文件夹内部默认显示前 2 条且支持加载更多与收起', () => {
  assert.equal(FOLDER_LIMIT, 3);
  assert.equal(FOLDER_SESSION_LIMIT, 2);
  const d = make(10), p = initial();
  // Create 5 folders with distinct activity timestamps
  action(p, { kind: 'create-folder', id: 'f1', projectId: DEF_ID, name: 'F1', ids: ['item-0001'], now: now - 10000 });
  action(p, { kind: 'create-folder', id: 'f2', projectId: DEF_ID, name: 'F2', ids: ['item-0002'], now: now - 20000 });
  action(p, { kind: 'create-folder', id: 'f3', projectId: DEF_ID, name: 'F3', ids: ['item-0003'], now: now - 30000 });
  action(p, { kind: 'create-folder', id: 'f4', projectId: DEF_ID, name: 'F4', ids: ['item-0004'], now: now - 40000 });
  action(p, { kind: 'create-folder', id: 'f5', projectId: DEF_ID, name: 'F5', ids: ['item-0005', 'item-0006', 'item-0007', 'item-0008'], now: now - 50000 });
  for (const fid of ['f1', 'f2', 'f3', 'f4', 'f5']) delete p.fold['folder:' + fid];

  // Top 3 folders visible, default collapsed; item-0000 (newest ungrouped) sits above f1
  const m = model(d, p);
  const folderLines = m.lines.filter(l => l.type === 'folder');
  assert.deepEqual(folderLines.map(l => l.folder.id), ['f1', 'f2', 'f3']);
  assert.ok(folderLines.every(l => l.expanded === false), '默认折叠文件夹');
  const idxS0 = m.lines.findIndex(l => l.type === 'session' && l.row.id === 'item-0000');
  const idxF1 = m.lines.findIndex(l => l.type === 'folder' && l.folder.id === 'f1');
  assert.ok(idxS0 >= 0 && idxF1 > idxS0);
  const groupMore = m.lines.find(l => l.type === 'more' && !l.inFolder);
  assert.equal(groupMore.amount, 2);

  // Busy folder (f5) floats to the very top and takes one of the 3 folder slots
  d.rows[8].status = 'running';
  const mBusy = model(d, p);
  assert.deepEqual(mBusy.lines.filter(l => l.type === 'folder').map(l => l.folder.id), ['f5', 'f1', 'f2']);

  // Expand f5 -> running session floats first, followed by newest idle session
  p.fold['folder:f5'] = false;
  const mInner = model(d, p);
  assert.deepEqual(
    sessionLines(mInner).filter(l => l.folderId === 'f5').map(l => l.row.id),
    ['item-0008', 'item-0005']
  );
  const innerMore = mInner.lines.find(l => l.type === 'more' && l.moreKey === 'folder:f5');
  assert.ok(innerMore && innerMore.inFolder && innerMore.amount === 2 && !innerMore.less);

  // Clicking inner "show more" reveals all 4 sessions and shows "less"
  const mInnerExpanded = model(d, p, { more: { 'folder:f5': innerMore.next } });
  assert.equal(sessionLines(mInnerExpanded).filter(l => l.folderId === 'f5').length, 4);
  const innerMoreAfter = mInnerExpanded.lines.find(l => l.type === 'more' && l.moreKey === 'folder:f5');
  assert.ok(innerMoreAfter && innerMoreAfter.amount === 0 && innerMoreAfter.less);

  // Unread does NOT inflate the 3-folder or 2-session budget
  d.rows[8].status = 'idle';
  d.rows.forEach(r => { r.unread = true; });
  const mUnread = model(d, p, { more: { [groupMore.moreKey]: 20 } });
  assert.equal(mUnread.lines.filter(l => l.type === 'folder').length, 5);
  assert.equal(sessionLines(mUnread).filter(l => l.folderId === 'f5').length, 2);
});

test('Pi-Web 对齐：忽略旧小整数 folder rank，新活动自动抬升手动排序的文件夹', () => {
  const p = initial();
  const oldSmallRankFolder = { id: 'f-old', projectId: DEF_ID, name: '旧', createdAt: now - 50000, rank: 1 };
  const member = { id: 'item-0001', updated: now - 1000, created: now - 1000 };
  assert.equal(folderSortKey(p, oldSmallRankFolder, [member]), now - 1000);

  const manualFolder = { id: 'f-man', projectId: DEF_ID, name: '手动', createdAt: now - 50000, rank: now - 20000, rankedAt: now - 15000 };
  const olderMember = { id: 'item-0002', updated: now - 18000, created: now - 18000 };
  assert.equal(folderSortKey(p, manualFolder, [olderMember]), now - 20000);
  const newerMember = { id: 'item-0003', updated: now - 5000, created: now - 5000 };
  assert.equal(folderSortKey(p, manualFolder, [newerMember]), now - 5000);
});

test('Pi-Web 对齐：多词与双引号精确短语搜索（含全角空格）及折叠文件夹自动定位', () => {
  assert.deepEqual(parseSearchTerms('  "奇点 包装"　修复 '), ['奇点 包装', '修复']);
  assert.deepEqual(parseSearchTerms('""'), ['""']);
  const d = make(3), p = initial();
  d.rows[1].title = '奇点 包装 自动化修复';
  action(p, { kind: 'create-folder', id: 'f-loc', projectId: DEF_ID, name: '折叠组', ids: ['item-0001'], now });
  delete p.fold['folder:f-loc'];
  const loc = locateSessionTarget(d, p, 'item-0001', now);
  assert.equal(loc.rowKey, 'session:group:item-0001');
  assert.deepEqual(loc.unfoldKeys, ['folder:f-loc']);
  const searchRes = model(d, p, { query: '"奇点 包装" 修复' });
  assert.deepEqual(sessionLines(searchRes).map(l => l.row.id), ['item-0001']);
});
