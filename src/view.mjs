import {
  statusNames,
  initial,
  decode,
  action,
  model,
  busy,
  rowScope,
  projectScope,
  projectFolders,
  folderOfSession,
  locateSessionTarget,
  snapshotSessions,
  SEVEN_DAYS_MS,
} from './model.mjs';

const paths = {
  search: 'M15 15l6 6 M17 10A7 7 0 1 1 3 10a7 7 0 0 1 14 0',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  box: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  dots: 'M5 12h.1M12 12h.1M19 12h.1',
  exit: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  pin: 'M12 17v5 M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
  plus: 'M12 5v14M5 12h14',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 11v6M9 14h6',
  clock: 'M12 6v6l4 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  layers: 'M12 2L2 7l10 5 10-5-10-5z M2 17l10 5 10-5 M2 12l10 5 10-5',
  pencil: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  trash: 'M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6',
  restore: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  dot: 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  close: 'M18 6L6 18M6 6l12 12',
  shield: 'M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z',
  at: 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94',
  laptop: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9H4V6z M2 18h20',
  cloud: 'M7 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.3 9a3.5 3.5 0 0 1 .7 6.93H7z',
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (cls) svg.setAttribute('class', cls);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('stroke-width', name === 'dots' ? 3.5 : name === 'down' || name === 'right' ? 2.4 : 1.8);
  path.setAttribute('d', paths[name] || paths.dot);
  svg.append(path);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

function btn(name, fn, cls = '', ico) {
  const b = el('button', cls);
  b.type = 'button';
  b.title = name;
  b.setAttribute('aria-label', name);
  if (ico) b.append(icon(ico));
  if (!ico || !cls.split(/\s+/).includes('ico')) b.append(name);
  if (fn) b.onclick = fn;
  return b;
}

function stamp(t) {
  if (!t) return '';
  const m = Math.max(0, (Date.now() - t) / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return Math.floor(m) + '分钟';
  if (m < 1440) return Math.floor(m / 60) + '小时';
  const d = new Date(t);
  return m < 10080 ? Math.floor(m / 1440) + '天' : `${d.getMonth() + 1}/${d.getDate()}`;
}

function newId() {
  return 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

export function sidebar(root, css, opt) {
  const { storageKey: key } = opt;
  let p = key ? decode(localStorage.getItem(key)) : initial();
  let data = opt.data;
  let pendingData = null;
  let armorState = null; // null = not present, true = ON, false = OFF
  let armorBusy = false;
  let tree, menu, toast, toastId, raf = 0, drag = null, disposed = false, navigating = false, lastScrollTop = 0;
  let renaming = null; // { kind: 'folder'|'project'|'session', id, value, defaultName? }
  let picked = null; // { projectId, ids: Set<string>, anchorId }
  const openedProjects = new Set();
  const ui = { query: '', filter: '', more: {}, archive: false, searchOpen: false, openedProjects, scope: null };

  const style = el('style', '', css);
  const panel = el('section', 'asm');
  const toolbar = el('div', 'toolbar');
  const scopeTabs = el('div', 'scope-tabs');
  const bar = el('div', 'bar');
  const selBar = el('div', 'sel-bar');
  const query = el('input');
  const filter = el('select');
  const closeSearchBtn = btn('关闭搜索', () => closeSearch(), 'ico', 'close');
  const scroller = el('div', 'scroll');
  const spacer = el('div', 'spacer');

  scopeTabs.hidden = true;
  scopeTabs.setAttribute('role', 'tablist');
  scopeTabs.setAttribute('aria-label', '本地与云端分页');
  bar.hidden = true;
  selBar.hidden = true;
  root.append(style, panel);
  panel.append(toolbar, scopeTabs, bar, selBar, scroller);
  scroller.append(spacer);
  bar.append(icon('search'), query, filter, closeSearchBtn);

  panel.setAttribute('aria-label', 'ASM 会话管理');
  query.type = 'search';
  query.placeholder = '搜索会话或分组…';
  query.setAttribute('aria-label', query.placeholder);
  filter.setAttribute('aria-label', '筛选状态');
  for (const [id, text] of Object.entries({ '': '全部', running: '运行中', waiting: '等输入', unread: '未读', error: '异常' })) {
    const o = el('option', '', text);
    o.value = id;
    filter.append(o);
  }

  function cancelMenu() {
    menu?.remove();
    menu = null;
  }

  function clearPick() {
    if (!picked) return;
    picked = null;
    updateSelBar();
    draw(true);
  }

  function openSearch() {
    ui.searchOpen = true;
    bar.hidden = false;
    controlsSig = '';
    renderChrome();
    queueMicrotask(() => {
      query.focus();
      query.select();
    });
  }

  function closeSearch() {
    ui.searchOpen = false;
    bar.hidden = true;
    query.value = ui.query = '';
    filter.value = ui.filter = '';
    scroller.scrollTop = 0;
    controlsSig = '';
    refresh();
  }

  function tip(msg, undo) {
    clearTimeout(toastId);
    toast?.remove();
    toast = el('div', 'hint');
    toast.setAttribute('role', 'status');
    toast.append(el('span', 'name', msg));
    if (undo) {
      toast.append(
        btn('撤销', () => {
          toast.remove();
          undo();
        })
      );
    }
    panel.append(toast);
    toastId = setTimeout(() => toast?.remove(), 4800);
  }

  function apply(a) {
    const run = () => {
      if (disposed) return false;
      const next = key ? decode(localStorage.getItem(key)) : structuredClone(p);
      if (a.row) {
        const fresh = data.rows.find(r => r.id === a.row.id);
        if (!fresh) throw Error('会话已变更');
        a.row = fresh;
      }
      const changed = action(next, a);
      if (changed === false) return false;
      if (key) {
        next.updatedAt = Date.now();
        localStorage.setItem(key, JSON.stringify(next));
      }
      p = next;
      if (!renaming) refresh();
      return true;
    };
    return Promise.resolve()
      .then(() => (key && navigator.locks ? navigator.locks.request(key, run) : run()))
      .catch(e => {
        tip('未保存：' + e.message);
        return false;
      });
  }

  function storage(e) {
    if (e.key === key) {
      try {
        p = decode(e.newValue);
        if (!renaming) refresh();
      } catch {
        opt.exit();
      }
    }
  }
  if (key) window.addEventListener('storage', storage);

  function resetFilters() {
    query.value = ui.query = filter.value = ui.filter = '';
    ui.searchOpen = false;
    bar.hidden = true;
    scroller.scrollTop = 0;
    cancelMenu();
  }

  query.oninput = () => {
    ui.query = query.value;
    scroller.scrollTop = 0;
    refresh();
  };
  query.onkeydown = ev => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeSearch();
    }
  };
  filter.onchange = () => {
    ui.filter = filter.value;
    scroller.scrollTop = 0;
    refresh();
  };

  function archiveMode(value, focusProjectId = null) {
    resetFilters();
    clearPick();
    ui.archive = value;
    controlsSig = '';
    if (value && focusProjectId) {
      apply({ kind: 'set-fold', key: 'archive:' + focusProjectId, closed: false });
    }
    refresh();
  }

  function updateSelBar() {
    if (!picked || picked.ids.size < 2) {
      selBar.hidden = true;
      selBar.replaceChildren();
      return;
    }
    selBar.hidden = false;
    const acts = el('div', '');
    acts.style.display = 'flex';
    acts.style.gap = '4px';
    acts.append(
      btn('新建分组', () => {
        const ids = [...picked.ids];
        const pid = picked.projectId;
        clearPick();
        createFolder(pid, ids);
      }),
      btn('取消', clearPick)
    );
    selBar.replaceChildren(el('span', '', `已选 ${picked.ids.size} 个会话`), acts);
  }

  function createFolder(projectId, ids = []) {
    const id = newId();
    apply({ kind: 'create-folder', id, projectId, name: '新分组', ids }).then(ok => {
      if (!ok) return;
      renaming = { kind: 'folder', id, value: '新分组' };
      refresh();
      revealKey('folder:' + id);
    });
  }

  function endRename() {
    renaming = null;
    if (pendingData) {
      data = pendingData;
      pendingData = null;
    }
    refresh();
  }

  function openProjectsPopup(anchorPoint) {
    const entries = [];
    const actions = opt.projectActions || [];
    for (const it of actions) {
      entries.push({
        label: it.label,
        note: it.tooltip || undefined,
        icon: 'folderPlus',
        disabled: it.disabled,
        onClick: () => {
          try {
            it.onClick();
          } catch {
            tip('无法打开新建项目窗口');
          }
        },
      });
    }
    const hidden = tree.hiddenProjects || [];
    if (hidden.length) {
      if (entries.length) entries.push({ sep: true });
      entries.push({ heading: '打开已有项目' });
      for (const pr of hidden) {
        entries.push({
          label: pr.name,
          icon: 'folder',
          onClick: () => {
            openedProjects.add(pr.id);
            apply({ kind: 'set-fold', key: 'group:' + pr.id, closed: false }).then(() => {
              refresh();
              revealKey('group:' + pr.id);
            });
          },
        });
      }
    }
    if (!entries.length) {
      tip('当前窗口未检测到原生新建项目入口');
      return;
    }
    popupAt(anchorPoint, entries);
  }

  function defaultProjectIdForCurrentScope() {
    const scope = tree?.activeScope || 'local';
    const list = (data.projects || []).filter(pr => {
      const ps = projectScope(pr);
      return ps === scope && pr.id !== 'outside-of-project' && pr.kind !== 'standalone';
    });
    if (list.length) {
      const withFolders = list.find(pr => projectFolders(p, pr.id, false).length > 0);
      if (withFolders) return withFolders.id;
      const def = list.find(pr => pr.isDefault || pr.name === 'Antigravity工作目录' || pr.name === 'Antigravity');
      return (def || list[0]).id;
    }
    return data.defaultProjectId;
  }

  let controlsSig = '';
  let tabsSig = '';
  function renderScopeTabs() {
    const scopes = tree.scopes || [];
    if (scopes.length <= 1) {
      scopeTabs.hidden = true;
      tabsSig = '';
      return;
    }
    scopeTabs.hidden = false;
    const sig = [
      tree.activeScope,
      ...scopes.map(s => `${s.id}:${s.liveCount}:${s.hasBusy ? 1 : 0}:${s.hasUnread ? 1 : 0}`),
    ].join('|');
    if (tabsSig === sig) return;
    tabsSig = sig;
    scopeTabs.replaceChildren();
    for (const sc of scopes) {
      const isActive = sc.id === tree.activeScope;
      const tab = el('button', 'scope-tab' + (isActive ? ' active' : ''));
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(isActive));
      tab.title = `${sc.label}（${sc.liveCount} 条会话）`;
      tab.append(
        icon(sc.id === 'cloud' ? 'cloud' : 'laptop'),
        el('span', 'tab-label', sc.label),
        el('span', 'tab-count', String(sc.liveCount))
      );
      if (!isActive && (sc.hasBusy || sc.hasUnread)) {
        tab.append(el('span', 'tab-dot' + (sc.hasBusy ? ' busy' : '')));
      }
      tab.onclick = () => {
        if (sc.id === tree.activeScope) return;
        clearPick();
        cancelMenu();
        ui.scope = sc.id;
        scroller.scrollTop = 0;
        apply({ kind: 'set-scope', scope: sc.id });
      };
      scopeTabs.append(tab);
    }
  }

  function renderChrome() {
    const sig = [ui.archive, tree.archiveCount, p.listMode, tree.activeScope, ui.searchOpen, armorState, armorBusy].join(':');
    if (controlsSig === sig) return;
    controlsSig = sig;
    toolbar.replaceChildren();
    if (ui.archive) {
      toolbar.append(
        btn('返回', () => archiveMode(false), 'ico', 'back'),
        el('span', 'grow', `已归档 · ${tree.archiveCount}`)
      );
    } else {
      toolbar.append(el('span', 'toolbar-label', p.listMode === 'recent' ? '按日期排序' : '会话'));
      if (armorState !== null && opt.toggleArmor) {
        const armorBtn = el('button', 'armor-pill' + (armorState ? ' armor-on' : ''));
        armorBtn.type = 'button';
        armorBtn.title = armorState ? '破甲已开启（点击关闭恢复高速）' : '破甲已关闭 · 高速直通（点击开启破甲）';
        armorBtn.setAttribute('aria-label', armorBtn.title);
        armorBtn.setAttribute('aria-pressed', String(armorState));
        armorBtn.append(icon('shield'), el('span', '', armorState ? '破甲 开' : '破甲 关'));
        armorBtn.onclick = async () => {
          if (armorBusy) return;
          armorBusy = true;
          renderChrome();
          try {
            const next = await opt.toggleArmor(!armorState);
            if (typeof next === 'boolean') {
              armorState = next;
              tip(next ? '已开启破甲模式' : '已关闭破甲（高速直通）');
            } else {
              tip('破甲代理未响应');
            }
          } finally {
            armorBusy = false;
            controlsSig = '';
            renderChrome();
          }
        };
        toolbar.append(armorBtn);
      }
      if (tree.activeScope === 'local' && p.listMode === 'project') {
        const targetPid = defaultProjectIdForCurrentScope();
        if (targetPid) toolbar.append(btn('新建分组', () => createFolder(targetPid), 'ico', 'folderPlus'));
      }
      if (opt.newInProject) {
        toolbar.append(btn('新建会话', () => opt.newInProject(defaultProjectIdForCurrentScope()), 'ico', 'plus'));
      }
      toolbar.append(
        btn(
          ui.searchOpen ? '关闭搜索' : '搜索会话',
          () => (ui.searchOpen ? closeSearch() : openSearch()),
          'ico' + (ui.searchOpen ? ' on' : ''),
          'search'
        )
      );
      const isRecent = p.listMode === 'recent';
      toolbar.append(
        btn(
          isRecent ? '按项目分组' : '按日期排序',
          () => {
            clearPick();
            apply({ kind: 'list-mode', value: isRecent ? 'project' : 'recent' });
          },
          'ico' + (isRecent ? ' on' : ''),
          isRecent ? 'layers' : 'clock'
        )
      );
    }

    toolbar.append(
      btn(
        '更多选项',
        e => {
          const rect = e.currentTarget.getBoundingClientRect();
          const projectIds = tree.projects.map(pr => pr.id);
          popupAt({ top: rect.bottom + 2, right: 6 }, [
            { label: '定位当前会话', icon: 'search', onClick: locate },
            { label: '展开全部项目', icon: 'down', disabled: ui.archive || p.listMode !== 'project', onClick: () => apply({ kind: 'set-all-groups', projectIds, closed: false }) },
            { label: '折叠全部项目', icon: 'right', disabled: ui.archive || p.listMode !== 'project', onClick: () => apply({ kind: 'set-all-groups', projectIds, closed: true }) },
            { sep: true },
            { label: '打开 / 新建项目…', icon: 'folderPlus', onClick: () => openProjectsPopup({ top: rect.bottom + 2, right: 6 }) },
            { label: opt.exitName, icon: 'exit', onClick: opt.exit },
          ]);
        },
        'ico',
        'dots'
      )
    );
  }

  function popupAt(anchor, entries) {
    cancelMenu();
    lastScrollTop = scroller.scrollTop;
    menu = el('div', 'menu');
    menu.setAttribute('role', 'menu');
    panel.append(menu);
    const pr = panel.getBoundingClientRect();
    for (const item of entries) {
      if (item.sep) {
        menu.append(el('hr'));
        continue;
      }
      if (item.heading) {
        menu.append(el('div', 'menu-head', item.heading));
        continue;
      }
      const b = el('button', item.danger ? 'danger' : '');
      b.type = 'button';
      b.disabled = Boolean(item.disabled);
      const row = el('span', 'm-row');
      if (item.icon) row.append(icon(item.icon));
      row.append(el('span', 'name', item.label));
      b.append(row);
      if (item.note) b.append(el('span', 'm-note', item.note));
      b.onclick = ev => {
        ev.stopPropagation();
        cancelMenu();
        item.onClick?.(ev);
      };
      menu.append(b);
    }
    const desiredTop = (anchor.top ?? pr.top + 32) - pr.top;
    const clampedTop = Math.max(4, Math.min(desiredTop, pr.height - menu.offsetHeight - 6));
    menu.style.top = clampedTop + 'px';
    if (anchor.x !== undefined) {
      const desiredLeft = anchor.x - pr.left;
      const clampedLeft = Math.max(6, Math.min(desiredLeft, pr.width - menu.offsetWidth - 6));
      menu.style.left = clampedLeft + 'px';
    } else {
      menu.style.right = (anchor.right ?? 6) + 'px';
    }
    menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  function popupFromEvent(e, entries) {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'contextmenu') {
      popupAt({ top: e.clientY, x: e.clientX }, entries);
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      popupAt({ top: rect.bottom + 2, right: 6 }, entries);
    }
  }

  panel.addEventListener('pointerdown', e => {
    if (menu && !menu.contains(e.target)) cancelMenu();
  });
  panel.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      openSearch();
      return;
    }
    e.stopPropagation();
    if (e.key === 'Escape') {
      if (renaming) {
        endRename();
      } else if (menu) {
        cancelMenu();
      } else if (picked) {
        clearPick();
      } else if (ui.searchOpen || ui.query || ui.filter) {
        closeSearch();
      } else if (ui.archive) {
        archiveMode(false);
      } else {
        opt.exit();
      }
    }
  });
  panel.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
  });

  function archiveRows(rows, labelText) {
    const valid = rows.filter(r => !busy(r) && r.status !== 'unknown');
    if (!valid.length) return;
    const snap = snapshotSessions(p, valid.map(r => r.id));
    apply({ kind: 'archive', rows: valid }).then(ok => {
      if (ok) {
        tip(labelText || `已归档 ${valid.length} 个会话`, () => apply({ kind: 'restore-snapshot', snapshot: snap }));
      }
    });
  }

  function archiveFolder(folder, members) {
    const valid = members.filter(r => !busy(r) && r.status !== 'unknown');
    const snap = snapshotSessions(p, valid.map(r => r.id));
    apply({ kind: 'archive-folder', folderId: folder.id, rows: valid }).then(ok => {
      if (ok) {
        tip(`已归档分组「${folder.name}」`, () => apply({ kind: 'restore-snapshot', snapshot: snap, folderId: folder.id }));
      }
    });
  }

  function renderInlineRename(initialValue, onCommit) {
    const form = el('form', 'inline-edit');
    const input = el('input');
    input.value = initialValue;
    input.maxLength = 140;
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      renaming = null;
      if (save) {
        Promise.resolve(onCommit(input.value)).finally(() => {
          if (pendingData) {
            data = pendingData;
            pendingData = null;
          }
          refresh();
        });
      } else {
        endRename();
      }
    };
    form.onsubmit = ev => {
      ev.preventDefault();
      finish(true);
    };
    input.onkeydown = ev => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        finish(false);
      }
    };
    input.onblur = () => finish(true);
    form.append(input);
    queueMicrotask(() => {
      if (!done && input.isConnected) {
        input.focus();
        input.select();
      }
    });
    return form;
  }

  function allAvailableFolders(preferredProjectId) {
    const own = projectFolders(p, preferredProjectId, false).map(f => ({ ...f, own: true }));
    const others = [];
    for (const pr of tree.projects || []) {
      if (pr.id === preferredProjectId) continue;
      for (const f of projectFolders(p, pr.id, false)) {
        others.push({ ...f, own: false, projectName: pr.name });
      }
    }
    return [...own, ...others];
  }

  function sessionFolderEntries(row, ids) {
    const items = [{ sep: true }];
    for (const f of allAvailableFolders(row.projectId)) {
      if (ids.every(id => folderOfSession(p, id) === f.id)) continue;
      items.push({
        label: f.own ? `移到分组「${f.name}」` : `移到「${f.projectName} / ${f.name}」`,
        icon: 'folder',
        onClick: () => {
          apply({ kind: 'move-to-folder', ids, folderId: f.id, expand: true });
          clearPick();
        },
      });
    }
    items.push({
      label: ids.length > 1 ? `用所选 ${ids.length} 个会话新建分组` : '移到新分组',
      icon: 'folderPlus',
      onClick: () => {
        createFolder(row.projectId, ids);
        clearPick();
      },
    });
    if (ids.some(id => folderOfSession(p, id) !== undefined)) {
      items.push({
        label: '移出分组',
        icon: 'restore',
        onClick: () => {
          apply({ kind: 'move-to-folder', ids, folderId: null, projectId: row.projectId });
          clearPick();
        },
      });
    }
    return items;
  }

  function openSessionMenu(e, row) {
    if (picked && picked.ids.size > 1 && picked.ids.has(row.id) && picked.projectId === row.projectId) {
      const ids = [...picked.ids];
      const rows = ids.map(id => data.rows.find(r => r.id === id)).filter(Boolean);
      const multiEntries = [...sessionFolderEntries(row, ids).slice(1)];
      if (opt.mentionInChat && rows.length) {
        multiEntries.push({ sep: true }, { label: `引用所选 ${rows.length} 个会话到当前对话`, icon: 'at', onClick: () => { opt.mentionInChat(rows); clearPick(); } });
      }
      multiEntries.push({ sep: true }, { label: '取消多选', icon: 'back', onClick: clearPick });
      popupFromEvent(e, multiEntries);
      return;
    }
    const entries = [
      { label: row.pinned ? '取消置顶' : '置顶', icon: 'pin', onClick: () => apply({ kind: 'pin', row }) },
      {
        label: '重命名',
        icon: 'pencil',
        onClick: () => {
          renaming = { kind: 'session', id: row.id, value: row.title };
          refresh();
        },
      },
    ];
    if (opt.mentionInChat) {
      entries.push({
        label: '引用到当前对话',
        icon: 'at',
        onClick: () => opt.mentionInChat([row]),
      });
    }
    if (!row.archived) {
      entries.push({
        label: row.unread ? '标为已读' : '标为未读',
        icon: 'dot',
        onClick: () => apply({ kind: row.unread ? 'read' : 'unread', row }),
      });
    }
    entries.push({
      label: row.archived ? '取消归档' : '归档',
      icon: row.archived ? 'restore' : 'box',
      disabled: !row.archived && (busy(row) || row.status === 'unknown'),
      onClick: () => (row.archived ? apply({ kind: 'unarchive', row }) : archiveRows([row], `已归档「${row.title.slice(0, 18)}」`)),
    });
    if (!row.archived) entries.push(...sessionFolderEntries(row, [row.id]));
    popupFromEvent(e, entries);
  }

  function openFolderMenu(e, folder, project, members) {
    popupFromEvent(e, [
      {
        label: '重命名分组…',
        icon: 'pencil',
        onClick: () => {
          renaming = { kind: 'folder', id: folder.id, value: folder.name };
          refresh();
        },
      },
      {
        label: `在「${folder.name}」新建会话`,
        icon: 'plus',
        disabled: !opt.newInFolder,
        onClick: () => opt.newInFolder(project.id, folder.id),
      },
      {
        label: '归档分组',
        note: '分组内的会话一并归档',
        icon: 'box',
        onClick: () => archiveFolder(folder, members),
      },
      { sep: true },
      {
        label: '删除分组',
        note: '会话保留在项目中',
        icon: 'trash',
        danger: true,
        onClick: () => apply({ kind: 'delete-folder', folderId: folder.id }),
      },
    ]);
  }

  function openGroupMenu(e, project) {
    const band = tree.projects.filter(pr => pr.pinned === project.pinned);
    const idx = band.indexOf(project);
    const projectIds = tree.projects.map(pr => pr.id);
    const cutoff = Date.now() - SEVEN_DAYS_MS;
    const archivable = (project.allItems || []).filter(r => !busy(r) && r.status !== 'unknown' && !r.pinned && !r.unread && r.id !== data.active);
    const older = archivable.filter(r => (r.updated || 0) < cutoff);

    const entries = [
      { label: project.pinned ? '取消置顶项目' : '置顶项目', icon: 'pin', onClick: () => apply({ kind: 'pin-project', projectId: project.id }) },
      {
        label: '重命名…',
        icon: 'pencil',
        onClick: () => {
          renaming = { kind: 'project', id: project.id, value: project.name, defaultName: project.defaultName };
          refresh();
        },
      },
    ];
    if (project.customName) {
      entries.push({
        label: '恢复默认名称',
        icon: 'restore',
        onClick: () => apply({ kind: 'rename-project', projectId: project.id, value: '', defaultName: project.defaultName }),
      });
    }
    entries.push(
      { label: '新建分组', icon: 'folderPlus', onClick: () => createFolder(project.id) },
      { sep: true },
      { label: '上移', icon: 'down', disabled: idx <= 0, onClick: () => apply({ kind: 'move-project', projectId: project.id, anchorId: band[idx - 1].id, after: false }) },
      { label: '下移', icon: 'right', disabled: idx < 0 || idx >= band.length - 1, onClick: () => apply({ kind: 'move-project', projectId: project.id, anchorId: band[idx + 1].id, after: true }) },
      { label: '折叠其他项目', icon: 'right', onClick: () => apply({ kind: 'set-all-groups', projectIds, closed: true, keepOpenId: project.id }) },
      { label: '展开全部项目', icon: 'down', onClick: () => apply({ kind: 'set-all-groups', projectIds, closed: false }) },
      { sep: true },
      { label: `归档 7 天前的会话 · ${older.length}`, icon: 'box', disabled: !older.length, onClick: () => archiveRows(older) },
      { label: `归档全部会话 · ${archivable.length}`, icon: 'box', disabled: !archivable.length, onClick: () => archiveRows(archivable) }
    );
    if (project.archivedCount > 0) {
      entries.push({ label: `查看已归档 · ${project.archivedCount}`, icon: 'box', onClick: () => archiveMode(true, project.id) });
    }
    popupFromEvent(e, entries);
  }

  function tag(kind, n = '') {
    const b = el('span', 'tag ' + kind, n ? String(n) : '');
    b.title = statusNames[kind];
    b.setAttribute('aria-label', b.title);
    return b;
  }

  function renderSummaryDots(counts) {
    const wrap = el('div', 'summary');
    if (counts.waiting) wrap.append(tag('waiting', counts.waiting));
    if (counts.running) wrap.append(tag('running', counts.running));
    if (counts.unread) wrap.append(tag('unread', counts.unread));
    return wrap;
  }

  function handlePickClick(ev, row) {
    if (ui.archive || p.listMode !== 'project') return false;
    if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey)) return false;
    ev.preventDefault();
    ev.stopPropagation();
    if (!picked || picked.projectId !== row.projectId) {
      picked = { projectId: row.projectId, ids: new Set([row.id]), anchorId: row.id };
    } else if (ev.shiftKey && picked.anchorId) {
      const visibleIds = tree.lines
        .filter(l => l.type === 'session' && l.context === 'group' && l.project.id === row.projectId)
        .map(l => l.row.id);
      const a = visibleIds.indexOf(picked.anchorId);
      const b = visibleIds.indexOf(row.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i++) picked.ids.add(visibleIds[i]);
      } else {
        picked.ids.add(row.id);
      }
    } else {
      if (picked.ids.has(row.id)) picked.ids.delete(row.id);
      else picked.ids.add(row.id);
      picked.anchorId = row.id;
      if (!picked.ids.size) picked = null;
    }
    updateSelBar();
    draw(true);
    return true;
  }

  function clearDropClasses(node) {
    node.classList.remove('drop-before', 'drop-after', 'drop-into');
  }

  // Exact Pi-Web handleDropSessions / handleMoveFolder rank calculation (excluding dragged items).
  function computeDropRanks(targetLine, after, draggedIds, isFolderDrag = false) {
    const projectId = targetLine.project.id;
    const folderId = targetLine.type === 'session' ? targetLine.folderId || null : null;
    const draggedSet = new Set(draggedIds);
    const siblings = tree.lines.filter(l => {
      if (l.project?.id !== projectId) return false;
      if (isFolderDrag) {
        return (l.type === 'folder' && !draggedSet.has(l.folder.id)) || (l.type === 'session' && l.context === 'group' && !l.folderId);
      }
      if (folderId === null) {
        return l.type === 'folder' || (l.type === 'session' && l.context === 'group' && !l.folderId && !draggedSet.has(l.row.id));
      }
      return l.type === 'session' && l.context === 'group' && l.folderId === folderId && !draggedSet.has(l.row.id);
    });
    const idx = siblings.findIndex(l => l.key === targetLine.key);
    if (idx < 0) return null;
    const step = 1000;
    const count = draggedIds.length;
    const span = step * (count + 1);
    const targetKey = Number.isFinite(targetLine.sortKey) ? targetLine.sortKey : Date.now();
    let high, low;
    if (!after) {
      const prev = siblings[idx - 1];
      high = prev && Number.isFinite(prev.sortKey) ? prev.sortKey : Math.max(targetKey + 1, Math.min(targetKey + span, Date.now()));
      low = targetKey;
    } else {
      const next = siblings[idx + 1];
      high = targetKey;
      low = next && Number.isFinite(next.sortKey) ? next.sortKey : targetKey - span;
    }
    if (!(high > low)) high = low + span;
    return draggedIds.map((_, i) => high - ((i + 1) * (high - low)) / (count + 1));
  }

  function renderSession(line) {
    const { row, project, context, folderId } = line;
    const selected = row.id === data.active;
    const isPicked = Boolean(picked?.ids.has(row.id));
    const n = el(
      'div',
      'line' + (selected ? ' current' : '') + (isPicked ? ' picked' : '') + (folderId ? ' in-folder' : '')
    );

    if (renaming?.kind === 'session' && renaming.id === row.id) {
      n.append(renderInlineRename(renaming.value, val => apply({ kind: 'rename-session', row, value: val })));
      return n;
    }

    const b = el('button', 'choice');
    b.type = 'button';
    b.title = `${row.title}\n${project?.name || row.project}${row.updated ? ' · ' + new Date(row.updated).toLocaleString() : ''}`;
    b.setAttribute('aria-label', row.title);
    if (selected) b.setAttribute('aria-current', 'true');
    b.onclick = async ev => {
      if (handlePickClick(ev, row)) return;
      clearPick();
      if (navigating) return;
      navigating = true;
      try {
        await opt.open(row.id);
        if (row.unread) await apply({ kind: 'read', row });
      } catch {
        opt.exit();
      } finally {
        navigating = false;
      }
    };
    b.append(el('span', 'name', row.title));
    const status = row.status === 'idle' ? (row.unread ? 'unread' : '') : row.status;
    if (status) {
      const t = tag(status);
      if (status === 'running' || status === 'waiting') t.classList.add('meta', 'keep-running');
      b.append(t);
    } else {
      b.append(el('span', 'meta', context === 'pinned' || context === 'recent' ? project?.name || row.project : stamp(row.updated)));
    }

    const acts = el('div', 'actions');
    acts.append(btn('会话操作', ev => openSessionMenu(ev, row), 'ico', 'dots'));
    if (!busy(row) && row.status !== 'unknown') {
      acts.append(
        btn(
          row.archived ? '取消归档' : '归档',
          ev => {
            ev.stopPropagation();
            if (row.archived) apply({ kind: 'unarchive', row });
            else archiveRows([row], `已归档「${row.title.slice(0, 18)}」`);
          },
          'ico',
          row.archived ? 'restore' : 'box'
        )
      );
    }
    n.append(b, acts);
    n.oncontextmenu = ev => openSessionMenu(ev, row);

    const canReorder = context === 'group' && !ui.archive && p.listMode === 'project';
    n.draggable = true;
    n.ondragstart = ev => {
      const useMulti = canReorder && picked && picked.projectId === project.id && picked.ids.has(row.id) && picked.ids.size > 1;
      const dragIds = useMulti ? [...picked.ids] : [row.id];
      const dragRows = useMulti
        ? dragIds.map(id => {
            const match = tree.lines.find(l => l.type === 'session' && l.row.id === id)?.row || data.rows.find(r => r.id === id);
            return match ? { id: match.id, title: match.title } : { id, title: id };
          })
        : [{ id: row.id, title: row.title }];
      drag = { kind: 'sessions', ids: dragIds, rows: dragRows, projectId: project?.id || row.projectId, canReorder };
      ev.dataTransfer.effectAllowed = canReorder ? 'copyMove' : 'copy';
      ev.dataTransfer.setData('application/x-asm-session', JSON.stringify(dragRows));
      ev.dataTransfer.setData('text/plain', dragRows.map(r => `[${r.title}](conversation://${r.id})`).join(' '));
      opt.onSessionDragStart?.(dragRows);
    };
    n.ondragend = () => {
      drag = null;
      opt.onSessionDragEnd?.();
    };
    if (canReorder) {
      n.ondragover = ev => {
        if (!drag) return;
        if (drag.kind === 'sessions' && (!drag.canReorder || drag.ids.includes(row.id))) return;
        if (drag.kind === 'folder' && (drag.projectId !== project.id || folderId)) return;
        if (drag.kind === 'project') return;
        ev.preventDefault();
        const after = ev.clientY > n.getBoundingClientRect().top + 14;
        n.classList.toggle('drop-before', !after);
        n.classList.toggle('drop-after', after);
      };
      n.ondragleave = ev => {
        if (!n.contains(ev.relatedTarget)) clearDropClasses(n);
      };
      n.ondrop = ev => {
        if (!drag || drag.kind === 'project') return;
        if (drag.kind === 'sessions' && !drag.canReorder) return;
        ev.preventDefault();
        const after = n.classList.contains('drop-after');
        clearDropClasses(n);
        if (drag.kind === 'sessions') {
          const ranks = computeDropRanks(line, after, drag.ids, false);
          apply({ kind: 'place-sessions', ids: drag.ids, folderId: folderId || null, projectId: project.id, ranks });
          clearPick();
        } else if (drag.kind === 'folder' && drag.projectId === project.id && !folderId) {
          const ranks = computeDropRanks(line, after, [drag.folderId], true);
          if (ranks) apply({ kind: 'move-folder', folderId: drag.folderId, rank: ranks[0] });
        }
        drag = null;
        opt.onSessionDragEnd?.();
      };
    }
    return n;
  }

  function renderFolder(line) {
    const { folder, project, members, expanded, counts } = line;
    const n = el('div', 'folder');

    if (renaming?.kind === 'folder' && renaming.id === folder.id) {
      n.append(renderInlineRename(renaming.value, val => apply({ kind: 'rename-folder', folderId: folder.id, value: val })));
      return n;
    }

    const b = el('button', 'choice');
    b.type = 'button';
    b.title = folder.name;
    b.setAttribute('aria-label', folder.name);
    b.setAttribute('aria-expanded', String(expanded));
    b.onclick = () => {
      if (ui.query || ui.filter) {
        tip('清除筛选后可折叠');
        return;
      }
      if (expanded) delete ui.more['folder:' + folder.id];
      apply({ kind: 'fold', key: 'folder:' + folder.id, defaultClosed: true });
    };
    // Exact Pi-Web look: chevron + folder name + dim count right next to name (no folder icon!)
    b.append(icon(expanded ? 'down' : 'right', 'chev'), el('span', 'name', folder.name), el('span', 'f-count', String(members.length)));
    n.append(b);
    if (!expanded) n.append(renderSummaryDots(counts));

    const acts = el('div', 'actions');
    if (opt.newInFolder) {
      acts.append(
        btn(`在「${folder.name}」新建会话`, ev => {
          ev.stopPropagation();
          opt.newInFolder(project.id, folder.id);
        }, 'ico', 'plus')
      );
    }
    acts.append(btn('分组操作', ev => openFolderMenu(ev, folder, project, members), 'ico', 'dots'));
    n.append(acts);
    n.oncontextmenu = ev => openFolderMenu(ev, folder, project, members);

    n.draggable = true;
    n.ondragstart = ev => {
      drag = { kind: 'folder', folderId: folder.id, projectId: project.id };
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', folder.id);
    };
    n.ondragover = ev => {
      if (!drag || drag.kind === 'project') return;
      if (drag.kind === 'sessions' && !drag.canReorder) return;
      if (drag.kind === 'folder' && (drag.folderId === folder.id || drag.projectId !== project.id)) return;
      ev.preventDefault();
      if (drag.kind === 'sessions') {
        clearDropClasses(n);
        n.classList.add('drop-into');
      } else if (drag.kind === 'folder') {
        const after = ev.clientY > n.getBoundingClientRect().top + 14;
        n.classList.toggle('drop-before', !after);
        n.classList.toggle('drop-after', after);
      }
    };
    n.ondragleave = ev => {
      if (!n.contains(ev.relatedTarget)) clearDropClasses(n);
    };
    n.ondragend = () => {
      drag = null;
    };
    n.ondrop = ev => {
      if (!drag || drag.kind === 'project') return;
      if (drag.kind === 'sessions' && !drag.canReorder) return;
      ev.preventDefault();
      const after = n.classList.contains('drop-after');
      clearDropClasses(n);
      if (drag.kind === 'sessions') {
        apply({ kind: 'place-sessions', ids: drag.ids, folderId: folder.id, expand: true });
        clearPick();
      } else if (drag.kind === 'folder' && drag.folderId !== folder.id && drag.projectId === project.id) {
        const ranks = computeDropRanks(line, after, [drag.folderId], true);
        if (ranks) apply({ kind: 'move-folder', folderId: drag.folderId, rank: ranks[0] });
      }
      drag = null;
      opt.onSessionDragEnd?.();
    };
    return n;
  }

  function renderGroup(line) {
    const { project, expanded, counts } = line;
    const n = el('div', 'group' + (project.current ? ' current' : ''));

    if (renaming?.kind === 'project' && renaming.id === project.id) {
      n.append(
        renderInlineRename(renaming.value, val =>
          apply({ kind: 'rename-project', projectId: project.id, value: val, defaultName: project.defaultName })
        )
      );
      return n;
    }

    const b = el('button', 'choice');
    b.type = 'button';
    b.title = project.name + (project.isDefault ? '（默认工作目录）' : '');
    b.setAttribute('aria-label', project.name);
    b.setAttribute('aria-expanded', String(expanded));
    b.onclick = ev => {
      if (ui.query || ui.filter) {
        tip('清除筛选后可折叠');
        return;
      }
      delete ui.more['group:' + project.id];
      for (const f of projectFolders(p, project.id, true)) delete ui.more['folder:' + f.id];
      if (ev.altKey) {
        apply({ kind: 'set-all-groups', projectIds: tree.projects.map(pr => pr.id), closed: expanded });
      } else {
        apply({ kind: 'set-fold', key: 'group:' + project.id, closed: expanded });
      }
    };
    // Exact Pi-Web look: chevron + project name (+ pin icon if pinned), NO total count clutter!
    b.append(icon(expanded ? 'down' : 'right', 'chev'), el('span', 'name', project.name));
    if (project.pinned) b.append(icon('pin', 'pin-mark'));
    n.append(b);
    if (!expanded) n.append(renderSummaryDots(counts));

    const acts = el('div', 'actions');
    if (opt.newInProject) {
      acts.append(
        btn(`在「${project.name}」新建会话`, ev => {
          ev.stopPropagation();
          opt.newInProject(project.id);
        }, 'ico', 'plus')
      );
    }
    acts.append(btn('项目操作', ev => openGroupMenu(ev, project), 'ico', 'dots'));
    n.append(acts);
    n.oncontextmenu = ev => openGroupMenu(ev, project);

    n.draggable = true;
    n.ondragstart = ev => {
      drag = { kind: 'project', projectId: project.id, pinned: project.pinned };
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', project.id);
    };
    n.ondragover = ev => {
      if (!drag) return;
      if (drag.kind === 'project' && drag.projectId !== project.id && drag.pinned === project.pinned) {
        ev.preventDefault();
        const after = ev.clientY > n.getBoundingClientRect().top + 14;
        n.classList.toggle('drop-before', !after);
        n.classList.toggle('drop-after', after);
      } else if (drag.kind === 'sessions' && drag.canReorder) {
        ev.preventDefault();
        clearDropClasses(n);
        n.classList.add('drop-into');
      }
    };
    n.ondragleave = ev => {
      if (!n.contains(ev.relatedTarget)) clearDropClasses(n);
    };
    n.ondragend = () => {
      drag = null;
    };
    n.ondrop = ev => {
      if (!drag) return;
      if (drag.kind === 'sessions' && !drag.canReorder) return;
      ev.preventDefault();
      const after = n.classList.contains('drop-after');
      clearDropClasses(n);
      if (drag.kind === 'project' && drag.projectId !== project.id && drag.pinned === project.pinned) {
        apply({ kind: 'move-project', projectId: drag.projectId, anchorId: project.id, after });
      } else if (drag.kind === 'sessions') {
        apply({ kind: 'place-sessions', ids: drag.ids, folderId: null, projectId: project.id });
        clearPick();
      }
      drag = null;
      opt.onSessionDragEnd?.();
    };
    return n;
  }

  function renderSectionHeader(line) {
    const n = el('div', 'section');
    const b = el('button', 'choice');
    b.type = 'button';
    const label = line.type === 'pinned-header' ? '置顶' : line.label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-expanded', String(!line.collapsed));
    b.onclick = () => {
      if (ui.query || ui.filter) return;
      apply({ kind: 'fold', key: line.key, defaultClosed: false });
    };
    b.append(icon(line.collapsed ? 'right' : 'down', 'chev'), el('span', 'name', label));
    if (line.type === 'pinned-header') b.append(el('span', 'meta', `· ${line.count}`));
    n.append(b);
    if (line.collapsed) n.append(renderSummaryDots(line.counts));
    return n;
  }

  function renderArchiveGroup(line) {
    const { project, count, collapsed } = line;
    const n = el('div', 'group');
    const b = el('button', 'choice');
    b.type = 'button';
    b.setAttribute('aria-label', project.name);
    b.setAttribute('aria-expanded', String(!collapsed));
    b.onclick = () => apply({ kind: 'fold', key: line.key, defaultClosed: false });
    b.append(icon(collapsed ? 'right' : 'down', 'chev'), el('span', 'name', project.name), el('span', 'meta', String(count)));
    n.append(b);
    const acts = el('div', 'actions');
    acts.append(
      btn('全部恢复', ev => {
        ev.stopPropagation();
        const allIds = data.rows.filter(r => p.sessions[r.id]?.archivedAt && (p.projectOf?.[r.id] || r.projectId) === project.id).map(r => r.id);
        if (!allIds.length) return;
        const snap = snapshotSessions(p, allIds);
        apply({ kind: 'unarchive', ids: allIds }).then(ok => {
          if (ok) tip(`已恢复 ${allIds.length} 个会话`, () => apply({ kind: 'restore-snapshot', snapshot: snap }));
        });
      }, 'ico', 'restore')
    );
    n.append(acts);
    return n;
  }

  function renderLine(l) {
    switch (l.type) {
      case 'session':
        return renderSession(l);
      case 'folder':
        return renderFolder(l);
      case 'group':
        return renderGroup(l);
      case 'pinned-header':
      case 'recent-header':
        return renderSectionHeader(l);
      case 'archive-group':
        return renderArchiveGroup(l);
      case 'spacer':
        return el('div');
      case 'empty': {
        const n = el('div', 'empty-group');
        n.append(el('span', '', '暂无会话'));
        const acts = el('div', 'empty-acts');
        if (!l.project.pinned && !l.project.isDefault) {
          acts.append(btn('置顶以保留', () => apply({ kind: 'pin-project', projectId: l.project.id })));
        }
        if (opt.newInProject) {
          acts.append(btn('新建会话', () => opt.newInProject(l.project.id)));
        }
        n.append(acts);
        return n;
      }
      case 'more': {
        const n = el('div', 'more' + (l.inFolder ? ' in-folder' : ''));
        if (l.amount > 0) {
          n.append(
            btn(`显示更多 · ${l.amount}`, () => {
              ui.more[l.moreKey] = l.next;
              refresh();
            })
          );
        }
        if (l.less) {
          n.append(
            btn('收起', () => {
              delete ui.more[l.moreKey];
              refresh();
            })
          );
        }
        return n;
      }
      case 'footer-open': {
        const n = el('div', 'foot-item');
        const b = btn('打开 / 新建项目…', ev => {
          const rect = ev.currentTarget.getBoundingClientRect();
          openProjectsPopup({ top: rect.top - 10, right: 6 });
        }, 'choice', 'folderPlus');
        n.append(b);
        return n;
      }
      case 'footer-archived': {
        const n = el('div', 'foot-item');
        const b = el('button', 'choice');
        b.type = 'button';
        b.setAttribute('aria-label', `已归档 · ${l.count}`);
        b.append(icon('box'), el('span', 'name', `已归档 · ${l.count}`), icon('right', 'arrow'));
        b.onclick = () => archiveMode(true);
        n.append(b);
        return n;
      }
      default:
        return el('div');
    }
  }

  let lo = -1, hi = -1;
  function draw(force = false) {
    const y = scroller.scrollTop;
    const end = y + (scroller.clientHeight || 600);
    const arr = tree.lines;
    let l = 0, h = arr.length;
    while (l < h) {
      const m = (l + h) >> 1;
      if (arr[m].y < y) l = m + 1;
      else h = m;
    }
    const first = Math.max(0, l - 7);
    let last = l;
    while (last < arr.length && arr[last].y < end + 200) last++;
    if (!force && lo === first && hi === last) return;
    lo = first;
    hi = last;
    const frag = document.createDocumentFragment();
    if (!arr.length) {
      frag.append(el('div', 'empty', ui.query || ui.filter ? '没有匹配的会话' : ui.archive ? '暂无已归档会话' : '暂无会话'));
    }
    for (let i = lo; i < hi; i++) {
      const line = arr[i];
      if (line.type === 'spacer') continue;
      const cell = el('div', 'cell');
      cell.style.top = line.y + 'px';
      cell.append(renderLine(line));
      frag.append(cell);
    }
    spacer.replaceChildren(frag);
  }

  function revealKey(targetKey) {
    const item = tree.lines.find(l => l.key === targetKey);
    if (!item || !scroller.clientHeight) return;
    const top = scroller.scrollTop;
    const bottom = top + scroller.clientHeight;
    if (item.y < top || item.y + 30 > bottom) {
      scroller.scrollTop = Math.max(0, item.y - Math.floor(scroller.clientHeight / 3));
      draw(true);
    }
  }

  function reveal() {
    if (!data.active) return;
    const item = tree.lines.find(l => l.type === 'session' && l.row.id === data.active);
    if (item) {
      revealKey(item.key);
      return;
    }
    if (ui.query || ui.filter || ui.archive) return;
    const loc = locateSessionTarget(data, p, data.active);
    if (!loc || loc.archived || !loc.unfoldKeys.length) return;
    Promise.all(loc.unfoldKeys.map(k => apply({ kind: 'set-fold', key: k, closed: false }))).then(() => {
      if (!disposed) revealKey(loc.rowKey);
    });
  }

  async function locate() {
    if (!data.active) {
      tip('当前处于新会话草稿页');
      return;
    }
    resetFilters();
    ui.archive = false;
    controlsSig = '';
    refresh();
    const targetRow = (data.rows || []).find(r => r.id === data.active);
    if (targetRow) {
      const targetScope = rowScope(targetRow);
      if (tree.scopes?.length > 1 && tree.activeScope !== targetScope) {
        ui.scope = targetScope;
        await apply({ kind: 'set-scope', scope: targetScope });
      }
    }
    const loc = locateSessionTarget(data, p, data.active);
    if (!loc) {
      tip('当前会话尚未进入列表');
      return;
    }
    if (loc.archived) {
      archiveMode(true, loc.projectId);
      revealKey(loc.rowKey);
      return;
    }
    for (const k of loc.unfoldKeys) {
      await apply({ kind: 'set-fold', key: k, closed: false });
    }
    revealKey(loc.rowKey);
  }

  let recording = '';
  function refresh() {
    if (disposed) return;
    tree = model(data, p, ui);
    let height = 0;
    for (const l of tree.lines) {
      l.y = height;
      height += l.type === 'spacer' ? 8 : l.type === 'more' ? 24 : 28;
    }
    spacer.style.height = height + 'px';
    panel.classList.toggle('flat-local', !ui.archive && p.listMode === 'project' && tree.activeScope === 'local');
    renderChrome();
    renderScopeTabs();
    updateSelBar();
    draw(true);
    if (!renaming && !ui.archive && !ui.query && !ui.filter && p.listMode === 'project') {
      const fresh = tree.orderKeys.filter(k => !p.projectOrder.includes(k));
      if (fresh.length && JSON.stringify(fresh) !== recording) {
        recording = JSON.stringify(fresh);
        apply({ kind: 'record-projects', keys: fresh });
      }
    }
  }

  function schedule() {
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!disposed && !renaming) draw();
      });
    }
  }
  scroller.onscroll = () => {
    if (Math.abs(scroller.scrollTop - lastScrollTop) > 2) {
      lastScrollTop = scroller.scrollTop;
      cancelMenu();
    }
    schedule();
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(scroller);

  function dispose() {
    disposed = true;
    observer.disconnect();
    window.removeEventListener('storage', storage);
    clearTimeout(toastId);
    cancelAnimationFrame(raf);
    root.replaceChildren();
  }

  try {
    refresh();
  } catch (e) {
    dispose();
    throw e;
  }

  return {
    dispose,
    reveal,
    notify(msg) {
      if (!disposed && msg) tip(msg);
    },
    setArmorState(enabled) {
      const next = typeof enabled === 'boolean' ? enabled : null;
      if (armorState === next) return;
      armorState = next;
      controlsSig = '';
      renderChrome();
    },
    openProject(projectId) {
      openedProjects.add(projectId);
      if (!renaming) refresh();
    },
    assignToFolder(sessionId, folderId) {
      return apply({ kind: 'move-to-folder', ids: [sessionId], folderId, expand: true });
    },
    update(next) {
      if (renaming) {
        pendingData = next;
        return;
      }
      const prevProjectIds = new Set((data.projects || []).map(pr => pr.id));
      for (const pr of next.projects || []) {
        if (!prevProjectIds.has(pr.id)) openedProjects.add(pr.id);
      }
      const changed = data.active !== next.active;
      data = next;
      refresh();
      if (changed && !ui.query && !ui.filter) reveal();
    },
    stats() {
      return {
        count: tree.totalCount ?? tree.count,
        groups: tree.projects.length,
        rendered: spacer.querySelectorAll('.line').length,
      };
    },
  };
}
