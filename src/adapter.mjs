// The only module which depends on private desktop UI shapes.
export const DEFAULT_PROJECT_NAME = 'Antigravity工作目录';
export const DEFAULT_PROJECT_ID_FALLBACK = '71149bef-02b8-4a86-adaa-8d81281dfcc4';

export function parseMachineId(id) {
  const m = /^rc~([^~]+)~/.exec(String(id || ''));
  return m ? m[1] : null;
}

export function millis(ts) {
  const n =
    typeof ts === 'object' && ts
      ? Number(ts.seconds) * 1000 + Math.floor(Number(ts.nanos || 0) / 1e6)
      : typeof ts === 'string'
        ? Date.parse(ts)
        : Number(ts);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function activity(o) {
  if (o.waitingSteps?.length) return 'waiting';
  if (
    o.notFullyIdle ||
    o.hasRunningSubagents ||
    o.hasActiveChildren ||
    o.status === 2 ||
    o.status === 'CASCADE_RUN_STATUS_RUNNING'
  ) {
    return 'running';
  }
  if (o.interrupted === true) return 'error';
  return o.status === 1 || o.status === 'CASCADE_RUN_STATUS_IDLE' ? 'idle' : 'unknown';
}

export function findDefaultProjectId(projects, scope = 'local') {
  const pool = scope
    ? projects.filter(p => (scope === 'local' ? p.scope !== 'cloud' && p.id !== 'outside-of-project' : p.scope === scope))
    : projects;
  const list = pool.length ? pool : projects;
  const byName = list.find(p => p.name === DEFAULT_PROJECT_NAME);
  if (byName) return byName.id;
  const byUri = list.find(p =>
    (p.folderUris || []).some(u => decodeURIComponent(String(u)).includes(DEFAULT_PROJECT_NAME))
  );
  if (byUri) return byUri.id;
  const byId = list.find(p => p.id === DEFAULT_PROJECT_ID_FALLBACK || String(p.id).endsWith('~' + DEFAULT_PROJECT_ID_FALLBACK));
  if (byId) return byId.id;
  return list.find(p => p.id !== 'outside-of-project' && p.kind !== 'standalone')?.id || list[0]?.id || null;
}

export function catalog(summaries, groups, sidebarProjects, active, activeProjectId, visible, projectIdsByCascadeId = {}) {
  const rows = [];
  const used = new Set();
  if (!summaries || !Array.isArray(groups) || !groups.length) throw Error('缺少原生项目数据');

  const projectMap = new Map();
  if (sidebarProjects && typeof sidebarProjects === 'object') {
    for (const raw of Object.values(sidebarProjects)) {
      if (!raw || typeof raw !== 'object' || !raw.id) continue;
      const pid = String(raw.id);
      const machineId = parseMachineId(pid);
      projectMap.set(pid, {
        id: pid,
        name: String(raw.name || raw.id),
        kind: pid === 'outside-of-project' ? 'outside' : 'project',
        hideWhenEmpty: pid === 'outside-of-project' ? true : Boolean(raw.hideWhenEmpty),
        folderUris: Array.isArray(raw.folderUris) ? raw.folderUris.map(String) : [],
        machineId,
        scope: pid === 'outside-of-project' ? 'shared' : machineId ? 'cloud' : 'local',
      });
    }
  }
  for (const g of groups) {
    if (!g || !Array.isArray(g.conversationIds)) throw Error('项目结构变化');
    const gid = String(g.id || g.label || 'outside-of-project');
    if (g.kind === 'standalone' && g.conversationIds.length === 0) continue;
    if (!projectMap.has(gid)) {
      const machineId = parseMachineId(gid);
      projectMap.set(gid, {
        id: gid,
        name: String(g.label || '独立会话'),
        kind: String(g.kind || 'project'),
        hideWhenEmpty: gid === 'outside-of-project' || g.kind === 'standalone',
        folderUris: [],
        machineId,
        scope: gid === 'outside-of-project' ? 'shared' : machineId ? 'cloud' : 'local',
      });
    }
  }

  const projects = [...projectMap.values()];
  const defaultProjectId = findDefaultProjectId(projects, 'local');
  for (const pr of projects) pr.isDefault = pr.id === defaultProjectId;

  const pushRow = (id, projectId) => {
    if (used.has(id)) return;
    if (!/^[a-z0-9~_-]{8,160}$/i.test(id) || !Object.hasOwn(summaries, id)) throw Error('项目与摘要不同步');
    const o = summaries[id];
    const ann = o.annotations || {};
    if (ann.archived) return;
    const title = String(ann.title || o.summary || '未命名会话').trim();
    const created = millis(o.createdTime);
    const updated = millis(o.lastModifiedTime) || created;
    const read = millis(ann.lastUserViewTime);
    const pr = projectMap.get(projectId);
    const project = pr?.name || '独立会话';
    const machineId = parseMachineId(id) || parseMachineId(projectId);
    const isCloud = Boolean(o.cloud);
    const scope = isCloud || machineId ? 'cloud' : 'local';
    used.add(id);
    rows.push({
      id,
      title,
      project,
      projectId: pr?.id || projectId,
      created,
      updated,
      status: activity(o),
      unread: Boolean(read) && read < updated && active !== id,
      cloud: isCloud,
      machineId,
      scope,
    });
  };

  for (const g of groups) {
    const gid = String(g.id || g.label || 'outside-of-project');
    for (const id of g.conversationIds) pushRow(id, gid);
  }

  // A brand-new conversation may briefly exist in summaries before groups re-renders.
  if (active && !used.has(active) && Object.hasOwn(summaries, active)) {
    const pid = String(projectIdsByCascadeId?.[active] || activeProjectId || defaultProjectId || 'outside-of-project');
    if (!projectMap.has(pid)) {
      projectMap.set(pid, { id: pid, name: pid, kind: 'project', hideWhenEmpty: false, folderUris: [], isDefault: false });
      projects.push(projectMap.get(pid));
    }
    pushRow(active, pid);
  }

  if (visible.some(id => !used.has(id))) throw Error('原生会话未完全覆盖，继续使用原生列表');
  if (active && !used.has(active)) throw Error('当前会话不在列表中，继续使用原生列表');

  return {
    rows,
    projects,
    defaultProjectId,
    active: active || null,
    activeProjectId: activeProjectId || null,
    total: Object.keys(summaries).length,
    visible: visible.length,
  };
}

function currentFiber(el) {
  const fk = el && Object.keys(el).find(k => k.startsWith('__reactFiber'));
  let f = fk ? el[fk] : null;
  if (f?.alternate) {
    let head = f;
    for (let n = 0; head.return && n < 512; n++) head = head.return;
    if (head.alternate && head.stateNode?.current === head.alternate) f = f.alternate;
  }
  return f;
}

function extractNativeHooks(list) {
  let startNewInProject = null;
  let createProjectItems = [];
  const addBtn = list.querySelector('[data-testid="sidebar-add-project-button"]');
  let f = currentFiber(addBtn || list);
  for (let i = 0; f && i < 30; f = f.return, i++) {
    const src = typeof f.type === 'function' ? String(f.type) : '';
    if (!src.includes('sidebar-add-project-button')) continue;
    for (let h = f.memoizedState, j = 0; h && j < 180; h = h.next, j++) {
      const v = h.memoizedState;
      if (!Array.isArray(v) || v.length !== 2 || !Array.isArray(v[1])) continue;
      if (!startNewInProject && typeof v[0] === 'function' && String(v[0]).includes('AGENT_MANAGER_NEW_WORKSPACE_CONVERSATION')) {
        startNewInProject = v[0];
      }
      if (
        !createProjectItems.length &&
        Array.isArray(v[0]) &&
        v[0].length > 0 &&
        v[0][0] &&
        typeof v[0][0] === 'object' &&
        typeof v[0][0].onClick === 'function' &&
        v[0].some(item => item.type === 'NEW_PROJECT')
      ) {
        createProjectItems = v[0].map(item => ({
          type: String(item.type || 'PROJECT'),
          label: item.type === 'NEW_PROJECT' ? '新建本地 / 远程项目…' : item.type === 'SSH_HOST' ? 'SSH 主机项目…' : String(item.label || item.text || '新建项目…'),
          tooltip: String(item.tooltipText || ''),
          disabled: Boolean(item.disabled),
          onClick: item.onClick,
        }));
      }
      if (startNewInProject && createProjectItems.length) break;
    }
    break;
  }
  return { startNewInProject, createProjectItems };
}

export function hostContext(mounted = null) {
  const lists = document.querySelectorAll('[data-testid="conversation-list-sidebar"]');
  const list = lists[0];
  if (
    lists.length !== 1 ||
    !list?.parentElement ||
    getComputedStyle(list.parentElement).position !== 'relative' ||
    [...list.parentElement.children].some(n => n !== list && n !== mounted)
  ) {
    throw Error('侧栏容器与预期不符');
  }
  let f = currentFiber(list);
  let store, router, groups;
  for (let i = 0; f && i < 512; f = f.return, i++) {
    const p = f.memoizedProps || {};
    const v = p.value;
    if (i < 48 && !groups) {
      let h = f.memoizedState;
      for (let j = 0; h && j < 30; j++, h = h.next) {
        const g = h.memoizedState;
        if (Array.isArray(g) && Array.isArray(g[0]?.conversationIds)) {
          groups = g;
          break;
        }
      }
    }
    if (typeof v?.navigate === 'function' && typeof v.buildLocation === 'function') router = v;
    const a = v?.store || (v?.getState ? v : p.store);
    if (typeof a?.getState === 'function' && a.getState()?.trajectorySummaries?.summaries) store = a;
    if (store && groups && router) break;
  }
  if (!store || !router || !groups) throw Error('缺少会话、分组或导航接口');

  const st = store.getState();
  const visible = [...list.querySelectorAll('a[href*="/c/"]')].map(a => new URL(a.href).pathname.split('/')[2]);
  const active = location.pathname.startsWith('/c/') ? location.pathname.split('/')[2] || null : null;
  const activeProjectId = new URLSearchParams(location.search).get('project') || null;
  const data = catalog(
    st.trajectorySummaries.summaries,
    groups,
    st.sidebarProjects?.projects,
    active,
    activeProjectId,
    visible,
    st.newConvoWorkspace?.projectIdsByCascadeId
  );
  const route = id => ({ to: '/c/$cascadeId', params: { cascadeId: id } });
  const sampleId = active || data.rows[0]?.id;
  if (sampleId && router.buildLocation(route(sampleId))?.pathname !== '/c/' + sampleId) {
    throw Error('导航路径已改变');
  }
  const hooks = extractNativeHooks(list);
  return { list, store, router, data, route, groupCount: groups.length, ...hooks };
}

function findChatDropHost(box) {
  let f = currentFiber(box);
  for (let up = 0; f && up < 120; f = f.return, up++) {
    const parent = f.return;
    if (!parent) break;
    for (let s = parent.child; s; s = s.sibling) {
      const p = s.memoizedProps;
      if (p && typeof p === 'object' && 'convoViewContainerRef' in p) {
        const container = p.convoViewContainerRef?.current || null;
        if (container && !container.contains(box)) continue;
        const dropId = p.chatDropId ?? p.cascadeId ?? null;
        if (typeof dropId === 'string' && dropId) {
          return { dropId, cascadeId: typeof p.cascadeId === 'string' ? p.cascadeId : null, container };
        }
      }
    }
  }
  return null;
}

export function resolveComposerTarget(store, point = null) {
  const boxes = [...document.querySelectorAll('[data-testid="agent-input-box"]')].filter(el => {
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 20;
  });
  if (!boxes.length) return null;

  const boxToTarget = box => {
    const dropHost = findChatDropHost(box);
    let activeId = dropHost?.cascadeId || null;
    if (!activeId) {
      let f = currentFiber(box);
      for (let i = 0; f && i < 48; f = f.return, i++) {
        const p = f.memoizedProps || {};
        if (typeof p.conversationId === 'string' && p.conversationId) {
          activeId = p.conversationId;
          break;
        }
        if (typeof p.cascadeId === 'string' && p.cascadeId) {
          activeId = p.cascadeId;
          break;
        }
      }
    }
    const isRouteConvo = location.pathname.startsWith('/c/');
    const routeId = isRouteConvo ? location.pathname.split('/')[2] || null : null;
    const dropId = dropHost?.dropId || routeId || 'new-conversation';
    const pane = dropHost?.container || box.closest('[data-pane-id]') || box.closest('.agy-home') || box.parentElement;
    const editorEl = box.querySelector('[data-lexical-editor="true"], [contenteditable="true"], textarea');
    return { box, pane, editorEl, dropId, cascadeId: routeId || activeId || null };
  };

  if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
    const targets = boxes.map(boxToTarget);
    const hit = document.elementFromPoint(point.x, point.y);
    if (hit) {
      for (const t of targets) {
        if (t.box.contains(hit) || (t.pane && t.pane.contains(hit))) return t;
      }
    }
    for (const t of targets) {
      const area = t.pane || t.box;
      const r = area.getBoundingClientRect();
      if (point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom) {
        return t;
      }
    }
    return null;
  }

  return boxToTarget(boxes[0]);
}

export function setChatDragHighlight(store, dropId) {
  if (typeof store?.dispatch !== 'function') return;
  try {
    if (!store.getState()?.layout || !Object.hasOwn(store.getState().layout, 'dragOverChatCascadeId')) return;
    store.dispatch({ type: 'layout/setDragOverChatCascadeId', payload: dropId || null });
  } catch {}
}

export function insertTextIntoEditor(editorEl, text) {
  if (!editorEl || !text) return false;
  try {
    editorEl.focus({ preventScroll: true });
    if (editorEl.tagName === 'TEXTAREA' || editorEl.tagName === 'INPUT') {
      const start = editorEl.selectionStart ?? editorEl.value.length;
      const end = editorEl.selectionEnd ?? editorEl.value.length;
      editorEl.setRangeText(text, start, end, 'end');
      editorEl.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const sel = window.getSelection();
    if (sel && (!sel.rangeCount || !editorEl.contains(sel.anchorNode))) {
      const range = document.createRange();
      range.selectNodeContents(editorEl);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) {
      return true;
    }
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    editorEl.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    return true;
  } catch {
    return false;
  }
}

export async function dispatchChatConversationMention(store, target, item) {
  if (!item?.id) return false;
  const st = store?.getState?.();
  const dropId = target?.dropId;
  const canUseReduxDrop =
    Boolean(dropId) &&
    typeof store?.dispatch === 'function' &&
    Boolean(st?.layout && Object.hasOwn(st.layout, 'pendingChatDrop'));
  if (canUseReduxDrop) {
    try {
      const summary = st.trajectorySummaries?.summaries?.[item.id];
      const title = String(item.title || summary?.annotations?.title || summary?.summary || '未命名会话').trim();
      const source = summary?.source === 2 || summary?.source === 'CORTEX_TRAJECTORY_SOURCE_CLI' ? 'cli' : '';
      const payload = {
        cascadeId: dropId,
        payload: {
          type: 'conversation',
          conversationId: item.id,
          title,
          lastModifiedTime: summary?.lastModifiedTime,
          source,
        },
      };
      store.dispatch({ type: 'layout/setPendingChatDrop', payload });
      // Wait briefly for React's drop consumer effect to consume pendingChatDrop and insert the native @conversation chip.
      await new Promise(resolve => setTimeout(resolve, 90));
      const remaining = store.getState()?.layout?.pendingChatDrop;
      if (!remaining || remaining.payload?.conversationId !== item.id || remaining.cascadeId !== dropId) {
        target.editorEl?.focus?.({ preventScroll: true });
        return true;
      }
      // If no mounted drop handler consumed it, clear the stuck slot and fall back to direct text insertion.
      store.dispatch({ type: 'layout/setPendingChatDrop', payload: null });
    } catch {}
  }
  const label = String(item.title || item.id).replace(/[\[\]]/g, '');
  return insertTextIntoEditor(target?.editorEl, `[${label}](conversation://${item.id}) `);
}

export function describeHost(h) {
  const d = h.data;
  return {
    summaries: d.total,
    projectGroups: d.projects.length,
    listed: d.rows.length,
    notInList: d.total - d.rows.length,
    visibleLinks: d.visible,
    defaultProject: d.projects.find(p => p.id === d.defaultProjectId)?.name || null,
    canNewInProject: typeof h.startNewInProject === 'function',
    canCreateProject: h.createProjectItems.length > 0,
    routeBuild: d.rows.every(r => h.router.buildLocation(h.route(r.id))?.pathname === '/c/' + r.id),
    subscribe: typeof h.store.subscribe === 'function',
    unknownStatus: d.rows.filter(r => r.status === 'unknown').length,
  };
}
