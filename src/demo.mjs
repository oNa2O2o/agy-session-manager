import { sidebar } from './view.mjs';
import { statusNames, busy } from './model.mjs';

export function demo(css) {
  const $ = id => document.getElementById(id);
  const node = $('surface');
  const shadow = node.attachShadow({ mode: 'open' });
  const titles = [
    '261223-奇点-四角色视频批产',
    '261223-奇点-热点素材整理',
    '261222-奇点-卡面打码复核',
    '261223-开发-反重力侧栏',
    '261222-开发-会话列表回归测试',
    '261221-画布-多媒体节点布局',
    '261220-配置-工作区设置同步',
    '261220-画布-图片分类和命名',
    '261219-飞书-周报模板',
    '261218-开发-插件升级检查',
  ];
  let view, data, large = false, seq = 100;
  const storageKey = 'asm:demo:v2';

  function close() {
    view?.dispose();
    view = null;
    $('again').hidden = false;
  }

  function details() {
    const r = data.rows.find(x => x.id === data.active);
    const pr = data.projects.find(p => p.id === (r?.projectId || data.activeProjectId || data.defaultProjectId));
    $('title').textContent = r ? r.title : `新会话草稿（${pr?.name || 'Antigravity工作目录'}）`;
    $('project').textContent = pr?.name || 'Antigravity工作目录';
    $('state').textContent = r ? statusNames[r.status] : '草稿';
    $('volume').textContent = `${data.rows.length} 条示例会话 · ${data.projects.length} 个项目 · 不连接外部服务`;
  }

  function mount() {
    $('again').hidden = true;
    const opt = {
      data,
      storageKey,
      open(id) {
        data.active = id;
        const hit = data.rows.find(r => r.id === id);
        if (hit) hit.unread = false;
        details();
        view.update(data);
      },
      newInProject(projectId) {
        const pid = projectId || data.defaultProjectId;
        const pr = data.projects.find(p => p.id === pid) || data.projects[0];
        const id = 'demo-new-' + ++seq;
        data.rows.unshift({
          id,
          title: `新会话 ${seq}`,
          project: pr.name,
          projectId: pr.id,
          updated: Date.now(),
          created: Date.now(),
          status: 'idle',
          unread: false,
        });
        data.active = id;
        details();
        view.update(data);
      },
      newInFolder(projectId, folderId) {
        opt.newInProject(projectId);
        view.assignToFolder(data.active, folderId);
      },
      projectActions: [
        {
          type: 'NEW_PROJECT',
          label: '新建本地 / 远程项目…',
          onClick() {
            const id = 'proj-' + ++seq;
            data.projects.push({ id, name: `新建项目 ${seq - 100}`, kind: 'project', hideWhenEmpty: false, isDefault: false });
            details();
            view.update(data);
          },
        },
      ],
      exitName: '关闭预览',
      exit: close,
    };
    try {
      view = sidebar(shadow, css, opt);
    } catch {
      view = sidebar(shadow, css, { ...opt, storageKey: null });
    }
  }

  function load() {
    close();
    const now = Date.now();
    const projects = [
      { id: '71149bef-02b8-4a86-adaa-8d81281dfcc4', name: 'Antigravity工作目录', kind: 'project', hideWhenEmpty: false, isDefault: true },
      { id: 'proj-canvas', name: 'canvas-bug-bot', kind: 'project', hideWhenEmpty: false, isDefault: false },
      { id: 'outside-of-project', name: 'Outside of Project', kind: 'outside', hideWhenEmpty: true, isDefault: false },
    ];
    data = {
      active: 'demo-3',
      defaultProjectId: projects[0].id,
      activeProjectId: projects[0].id,
      projects,
      rows: Array.from({ length: large ? 1000 : 32 }, (_, i) => {
        const updated = now - 60000 * (i < 10 ? i * 16 : Math.floor((i - 8) ** 1.55 * 60));
        const pr = projects[i % 5 === 0 ? 1 : i % 7 === 0 ? 2 : 0];
        return {
          id: 'demo-' + i,
          title: `${titles[i % titles.length]}${i >= titles.length ? ' · ' + (Math.floor(i / titles.length) + 1) : ''}`,
          project: pr.name,
          projectId: pr.id,
          updated,
          created: updated - 120000,
          status: i === 0 || i === 8 ? 'running' : i === 4 ? 'waiting' : i === 11 ? 'error' : 'idle',
          unread: i === 1 || i === 7,
        };
      }),
    };
    details();
    mount();
  }

  $('theme').onclick = () => node.toggleAttribute('light', document.body.classList.toggle('light'));
  $('load').onclick = () => {
    large = !large;
    $('load').textContent = large ? '返回小样' : '1,000 条测试';
    load();
  };
  $('finish').onclick = () => {
    const r = data.rows.find(x => busy(x) && x.id !== data.active) || data.rows.find(x => x.id !== data.active);
    r.status = busy(r) ? 'idle' : 'running';
    r.unread = !busy(r);
    r.updated = Date.now();
    view?.update(data);
    details();
  };
  $('reset').onclick = () => {
    try {
      localStorage.removeItem(storageKey);
    } catch {}
    load();
  };
  $('again').onclick = mount;
  load();
}
