import {
  hostContext,
  describeHost,
  resolveComposerTarget,
  setChatDragHighlight,
  dispatchChatConversationMention,
} from './adapter.mjs';
import { sidebar } from './view.mjs';
import { decode } from './model.mjs';

export function runtime(command, css) {
  const slot = Symbol.for('asm.preview.v1');
  const existing = window[slot];
  if (command === 'off' || (command === 'toggle' && existing)) {
    existing?.exit();
    return { mode: 'native' };
  }
  if (command === 'mount' && existing) return { mode: 'preview', existing: true };

  const start = hostContext(existing?.node);
  const report = describeHost(start);
  const originList = start.list;
  const container = originList.parentElement;
  const node = document.createElement('div');
  node.dataset.asm = 'session-list';
  const shadow = node.attachShadow({ mode: 'open' });

  const theme = () => {
    const rgb = getComputedStyle(originList).color.match(/\d+/g)?.slice(0, 3).map(Number);
    if (rgb) node.toggleAttribute('light', rgb.reduce((a, b) => a + b, 0) < 380);
    const aside = originList.closest('aside') || originList.parentElement?.parentElement?.parentElement?.parentElement;
    const bg = aside && getComputedStyle(aside).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') node.style.setProperty('--asm-bg', bg);
  };
  theme();

  if (command === 'probe') {
    const view = sidebar(shadow, css, {
      data: start.data,
      exitName: '返回原生',
      exit() {},
      open() {},
      projectActions: start.createProjectItems,
    });
    try {
      return { ...report, mode: 'detached', ...view.stats(), mounted: Boolean(existing) };
    } finally {
      view.dispose();
    }
  }

  if (existing || !['toggle', 'mount', 'smoke'].includes(command)) throw Error('当前已启用或操作无效');
  if (!report.routeBuild || !report.subscribe || report.unknownStatus) throw Error('导航、订阅或状态接口不匹配');
  if (originList.clientWidth < 180 || originList.clientHeight < 120 || originList.inert) throw Error('请先展开反重力会话列表');
  if (originList.contains(document.activeElement)) throw Error('正在操作原生列表，暂不切换');

  const smoke = command === 'smoke';
  const storageKey = 'asm:sidebar:v2';
  if (!smoke && localStorage.getItem(storageKey) === null && localStorage.getItem('asm:sidebar:v1') !== null) {
    try {
      const migrated = decode(localStorage.getItem('asm:sidebar:v1'));
      localStorage.setItem(storageKey, JSON.stringify(migrated));
    } catch {}
  }

  const before = { focus: document.activeElement, path: location.href, raw: localStorage.getItem(storageKey) };
  let view, timer, queued, unsubscribe, closed = false, invalid = 0;
  let pendingFolder = null; // { folderId, projectId, since, knownIds }
  let signature = JSON.stringify(start.data);
  let lastMinute = Math.floor(Date.now() / 60000);
  const prevInert = originList.inert;
  const origInsertBefore = Node.prototype.insertBefore;
  const origElemRemove = Element.prototype.remove;
  let insertGuardInstalled = false;

  // Guard duplicate ACV community-nav controllers fighting at 60fps (remove + insertBefore ping-pong)
  const isAcvCommNode = el =>
    Boolean(
      el &&
        (el.id === 'ag-sidebar-community-btn' ||
          el.id === 'ag-sidebar-community-nav-btn' ||
          el.getAttribute?.('data-ag-sidebar-community-row') === 'true' ||
          el.getAttribute?.('data-ag-sidebar-community') === 'true')
    );

  const installInsertGuard = () => {
    if (smoke || insertGuardInstalled) return;
    insertGuardInstalled = true;
    Element.prototype.remove = function guardedRemove() {
      if (isAcvCommNode(this)) {
        const count =
          this.getAttribute?.('data-ag-sidebar-community-row') === 'true'
            ? document.querySelectorAll('[data-ag-sidebar-community-row="true"]').length
            : document.querySelectorAll('#ag-sidebar-community-btn, [data-ag-sidebar-community="true"]').length;
        if (count <= 1) return;
      }
      return origElemRemove.call(this);
    };
    Node.prototype.insertBefore = function guardedInsertBefore(newNode, refNode) {
      if (isAcvCommNode(newNode)) {
        const existing = this.querySelector?.('#ag-sidebar-community-btn, [data-ag-sidebar-community-row="true"]');
        if (existing && existing !== newNode && existing.parentNode === this) return newNode;
        if (refNode && refNode.parentNode !== this) {
          if (newNode.parentNode === this) return newNode;
          const anchorRef = this.querySelector?.('#sidebar-plugin-nav-items');
          return origInsertBefore.call(this, newNode, anchorRef && anchorRef.parentNode === this ? anchorRef : null);
        }
      }
      return origInsertBefore.call(this, newNode, refNode);
    };
  };

  const syncArmorBadge = enabled => {
    const badge = document.getElementById('agarmor-badge');
    if (!badge) return;
    badge.style.opacity = enabled ? '1' : '0.45';
    badge.title = enabled ? '破甲：已开启' : '破甲：已关闭（高速直通）';
  };

  let armorProbed = false;
  const probeArmor = async () => {
    if (smoke || closed) return;
    try {
      const r = await fetch('http://127.0.0.1:50100/__armor/status', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      if (!closed && typeof j?.enabled === 'boolean') {
        armorProbed = true;
        view?.setArmorState(j.enabled);
        syncArmorBadge(j.enabled);
      }
    } catch (e) {
      if (window[slot]) window[slot].armorErr = String(e);
    }
  };

  const toggleArmor = async nextEnabled => {
    try {
      const r = await fetch('http://127.0.0.1:50100/__armor/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: Boolean(nextEnabled) }),
        cache: 'no-store',
      });
      if (!r.ok) return null;
      const j = await r.json();
      if (typeof j?.enabled === 'boolean') {
        syncArmorBadge(j.enabled);
        return j.enabled;
      }
    } catch {}
    return null;
  };

  const healDraftCollision = (h, targetProjectId = null) => {
    if (smoke || closed || typeof h.store?.dispatch !== 'function') return false;
    try {
      const st = h.store.getState();
      const drafts = st.sidePanelV2?.draftCascadeIds || st.sidePanel?.draftCascadeIds;
      if (!drafts || typeof drafts !== 'object') return false;
      const errMsg = String(st.homeStartError?.error?.message || '');
      const match = /Conversation with ID ([a-f0-9-]{8,}) already exists/i.exec(errMsg);
      if (match) {
        const stuckId = match[1];
        for (const [key, cid] of Object.entries(drafts)) {
          if (cid !== stuckId) continue;
          const nextCascadeId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : 'draft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
          h.store.dispatch({
            type: 'sidePanelV2/rotateDraftCascadeId',
            payload: { projectId: key === '__home__' ? undefined : key, expectedCascadeId: stuckId, nextCascadeId },
          });
          h.store.dispatch({ type: 'homeStartError/homeStartErrorCleared' });
          return true;
        }
      }
      if (targetProjectId) {
        const curDraft = drafts[targetProjectId];
        if (curDraft && Object.hasOwn(st.trajectorySummaries?.summaries || {}, curDraft)) {
          const nextCascadeId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : 'draft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
          h.store.dispatch({
            type: 'sidePanelV2/rotateDraftCascadeId',
            payload: { projectId: targetProjectId, expectedCascadeId: curDraft, nextCascadeId },
          });
          return true;
        }
      }
    } catch {}
    return false;
  };

  const newInProject = projectId => {
    if (smoke || closed) return;
    pendingFolder = null;
    try {
      const h = hostContext(node);
      const target = projectId || h.data.defaultProjectId;
      healDraftCollision(h, target);
      if (typeof h.startNewInProject === 'function' && target) {
        h.startNewInProject(target);
      } else {
        h.router.navigate({ to: '/', search: target ? { project: target } : {} });
      }
      schedule();
    } catch {
      exit();
    }
  };

  const newInFolder = (projectId, folderId) => {
    if (smoke || closed) return;
    try {
      const h = hostContext(node);
      const target = projectId || h.data.defaultProjectId;
      healDraftCollision(h, target);
      pendingFolder = {
        folderId,
        projectId: target,
        since: Date.now(),
        knownIds: new Set(h.data.rows.map(r => r.id)),
      };
      if (typeof h.startNewInProject === 'function' && target) {
        h.startNewInProject(target);
      } else {
        h.router.navigate({ to: '/', search: target ? { project: target } : {} });
      }
      schedule();
    } catch {
      exit();
    }
  };

  // Intercept native top "New Conversation" button so it defaults to Antigravity工作目录 too.
  const interceptTopNew = ev => {
    if (smoke || closed) return;
    const btn = ev.target?.closest?.('[data-testid="new-conversation-button"]');
    if (!btn) return;
    try {
      const h = hostContext(node);
      if (h.data.defaultProjectId && typeof h.startNewInProject === 'function') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        pendingFolder = null;
        healDraftCollision(h, h.data.defaultProjectId);
        h.startNewInProject(h.data.defaultProjectId);
        schedule();
      }
    } catch {}
  };

  const onVisibilityChange = () => {
    if (!document.hidden && !closed) schedule();
  };

  // Dragging any sidebar session onto the Antigravity chat composer inserts a native @conversation mention chip.
  let activeSessionDrag = null;
  let dragOverCascadeId = null;
  const clearChatHighlight = () => {
    if (dragOverCascadeId !== null) {
      setChatDragHighlight(start.store, null);
      dragOverCascadeId = null;
    }
  };

  const mentionInChat = (rows, point = null) => {
    if (smoke || closed || !Array.isArray(rows) || !rows.length) return false;
    const target = resolveComposerTarget(start.store, point);
    if (!target) {
      view?.notify('未找到当前对话输入框');
      return false;
    }
    const items = rows.filter(r => r?.id && (!target.cascadeId || r.id !== target.cascadeId));
    if (!items.length) {
      view?.notify('当前就在该会话中，无需重复引用');
      return false;
    }
    let okCount = 0;
    items.forEach((item, idx) => {
      const fire = () => {
        if (closed) return;
        dispatchChatConversationMention(start.store, target, item);
      };
      if (idx === 0) {
        if (dispatchChatConversationMention(start.store, target, item)) okCount++;
      } else {
        okCount++;
        setTimeout(fire, idx * 70);
      }
    });
    if (okCount > 0) {
      const label = items.length === 1 ? `已引用会话「${items[0].title.slice(0, 22)}」` : `已引用 ${items.length} 个会话到对话`;
      view?.notify(label);
      return true;
    }
    view?.notify('引用失败，请先点击对话输入框');
    return false;
  };

  const onDocDragOver = ev => {
    if (!activeSessionDrag || smoke || closed) return;
    if (node.contains(ev.target)) {
      clearChatHighlight();
      return;
    }
    const target = resolveComposerTarget(start.store, { x: ev.clientX, y: ev.clientY });
    if (!target) {
      clearChatHighlight();
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    if (target.cascadeId && target.cascadeId !== dragOverCascadeId) {
      setChatDragHighlight(start.store, target.cascadeId);
      dragOverCascadeId = target.cascadeId;
    }
  };

  const onDocDrop = ev => {
    if (!activeSessionDrag || smoke || closed) return;
    if (node.contains(ev.target)) {
      clearChatHighlight();
      return;
    }
    const rows = activeSessionDrag;
    const target = resolveComposerTarget(start.store, { x: ev.clientX, y: ev.clientY });
    clearChatHighlight();
    activeSessionDrag = null;
    if (!target) return;
    ev.preventDefault();
    ev.stopPropagation();
    mentionInChat(rows, { x: ev.clientX, y: ev.clientY });
  };

  const onDocDragEnd = () => {
    clearChatHighlight();
    activeSessionDrag = null;
  };

  const exit = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    clearTimeout(queued);
    clearChatHighlight();
    activeSessionDrag = null;
    document.removeEventListener('click', interceptTopNew, true);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('dragover', onDocDragOver, true);
    document.removeEventListener('drop', onDocDrop, true);
    document.removeEventListener('dragend', onDocDragEnd, true);
    if (insertGuardInstalled) {
      if (Node.prototype.insertBefore !== origInsertBefore) Node.prototype.insertBefore = origInsertBefore;
      if (Element.prototype.remove !== origElemRemove) Element.prototype.remove = origElemRemove;
      insertGuardInstalled = false;
    }
    originList.inert = prevInert;
    node.remove();
    if (window[slot]?.node === node) delete window[slot];
    window.removeEventListener('pagehide', exit);
    try {
      unsubscribe?.();
    } finally {
      view?.dispose();
    }
  };

  function health() {
    const panel = shadow.querySelector('.asm');
    const button = shadow.querySelector('.toolbar button[aria-label="更多选项"]');
    if (!panel || !button) throw Error('增强列表缺少菜单入口');
    const a = panel.getBoundingClientRect();
    const b = originList.getBoundingClientRect();
    const c = button.getBoundingClientRect();
    const offset = Math.max(...['left', 'top', 'bottom', 'right'].map(k => Math.abs(a[k] - b[k])));
    if (a.width < 180 || a.height < 120 || offset > 2 || c.width < 12 || c.height < 12 || c.right > a.right + 1 || c.bottom > a.bottom + 1) {
      throw Error('增强列表与宿主区域不匹配');
    }
    if (document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2) !== node) {
      throw Error('侧栏被遮挡，保留原生列表');
    }
    return { width: Math.round(a.width), height: Math.round(a.height), offset, exitVisible: true, ...view.stats() };
  }

  const sync = () => {
    if (closed) return;
    if (!node.isConnected || !originList.isConnected || originList.parentElement !== container || !shadow.querySelector('.asm')) {
      return exit();
    }
    if (document.hidden || !originList.clientWidth) return;
    try {
      const h = hostContext(node);
      if (h.list !== originList || h.store !== start.store) return exit();
      healDraftCollision(h);
      if (pendingFolder) {
        if (Date.now() - pendingFolder.since > 10 * 60 * 1000) {
          pendingFolder = null;
        } else if (h.data.active && !pendingFolder.knownIds.has(h.data.active)) {
          const { folderId } = pendingFolder;
          const sid = h.data.active;
          pendingFolder = null;
          view.assignToFolder(sid, folderId);
        }
      }
      const sig = JSON.stringify(h.data);
      const minute = Math.floor(Date.now() / 60000);
      if (signature !== sig || minute !== lastMinute) {
        view.update(h.data);
        signature = sig;
        lastMinute = minute;
      }
      theme();
      if (!armorProbed) probeArmor();
      invalid = 0;
    } catch {
      if (++invalid >= 2) exit();
    }
  };

  const schedule = () => {
    if (!queued && !closed) {
      queued = setTimeout(() => {
        queued = 0;
        sync();
      }, 280);
    }
  };

  const open = async id => {
    if (smoke || closed) throw Error('当前不可导航');
    pendingFolder = null;
    const h = hostContext(node);
    if (!h.data.rows.some(r => r.id === id) || h.list !== originList) throw Error('会话已变动');
    if (h.data.active === id) return;
    const route = h.route(id);
    const expected = '/c/' + id;
    if (h.router.buildLocation(route)?.pathname !== expected) throw Error('路由变动');
    let timeout;
    try {
      await Promise.race([
        h.router.navigate(route),
        new Promise((_, fail) => {
          timeout = setTimeout(() => fail(Error('导航超时')), 4500);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    if (location.pathname !== expected) throw Error('未切换到预期会话');
    sync();
  };

  try {
    view = sidebar(shadow, css, {
      data: start.data,
      storageKey: smoke ? null : storageKey,
      exitName: '返回原生侧栏',
      exit,
      open,
      newInProject,
      newInFolder,
      mentionInChat: smoke ? null : rows => mentionInChat(rows, null),
      onSessionDragStart: smoke
        ? null
        : rows => {
            activeSessionDrag = rows;
          },
      onSessionDragEnd: smoke
        ? null
        : () => {
            clearChatHighlight();
            activeSessionDrag = null;
          },
      toggleArmor: smoke ? null : toggleArmor,
      projectActions: start.createProjectItems,
    });
    unsubscribe = start.store.subscribe(schedule);
    if (typeof unsubscribe !== 'function') throw Error('宿主未提供订阅清理函数');
    container.append(node);
    view.reveal();
    const layout = health();
    originList.inert = true;
    if (smoke) {
      if ((start.data.active && !shadow.querySelector('.line.current')) || layout.count !== report.listed) {
        throw Error('当前会话未选中或计数异常');
      }
      const menuBtn = shadow.querySelector('.toolbar button[aria-label="更多选项"]');
      menuBtn.click();
      const exitBtn = [...shadow.querySelectorAll('.menu button')].find(b => b.textContent.includes('返回原生侧栏'));
      if (!exitBtn) throw Error('菜单缺少退出按钮');
      exitBtn.click();
      if (before.focus && before.focus !== document.activeElement && before.focus.isConnected) before.focus.focus({ preventScroll: true });
      const restored =
        closed &&
        !originList.inert &&
        !node.isConnected &&
        before.focus === document.activeElement &&
        before.path === location.href &&
        before.raw === localStorage.getItem(storageKey);
      if (!restored) throw Error('还原检查未通过');
      return { mode: 'smoke', ...report, ...layout, restored };
    }
    installInsertGuard();
    document.addEventListener('click', interceptTopNew, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('dragover', onDocDragOver, true);
    document.addEventListener('drop', onDocDrop, true);
    document.addEventListener('dragend', onDocDragEnd, true);
    window[slot] = { exit, node };
    window.addEventListener('pagehide', exit, { once: true });
    timer = setInterval(sync, 1800);
    probeArmor();
    return { mode: 'preview', ...report, ...layout };
  } catch (e) {
    exit();
    throw e;
  } finally {
    if (smoke) exit();
  }
}
