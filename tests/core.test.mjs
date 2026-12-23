import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, model, action, dateBucket, decode, present, snapshotSessions } from '../src/model.mjs';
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
  assert.equal(m.lines.filter(l => l.type === 'group').length, 1);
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
  assert.equal(sessionLines(before).length, 10);
  const more = before.lines.find(l => l.type === 'more');
  assert.equal(more.amount, 30);
  assert.equal(sessionLines(model(d, p, { more: { [more.moreKey]: more.next } })).length, 30);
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
