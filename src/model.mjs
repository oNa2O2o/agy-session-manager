export const statusNames = { waiting: '等待输入', running: '运行中', error: '异常', unread: '未读', unknown: '状态未知', idle: '空闲' };
export const busy = row => row.status === 'waiting' || row.status === 'running';
export const GROUP_LIMIT = 6;
/** Default max folders shown per project before "show more" folds older ones (matches Pi-Web). */
export const FOLDER_LIMIT = 3;
/** Default max sessions shown inside an expanded folder before "show more" folds older ones (matches Pi-Web). */
export const FOLDER_SESSION_LIMIT = 2;
/** Legacy integer folder ranks (0, 1, 2...) were small indices, not epoch ms timestamps. */
export const FOLDER_TIMESTAMP_RANK_MIN = 1e11;
export const PINNED_LIMIT = 8;
export const SHOW_MORE_STEP = 20;
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function parseScopeMachineId(id) {
  const m = /^rc~([^~]+)~/.exec(String(id || ''));
  return m ? m[1] : null;
}

export function rowScope(row) {
  if (row?.scope === 'local' || row?.scope === 'cloud') return row.scope;
  if (row?.cloud) return 'cloud';
  const mid = row?.machineId || parseScopeMachineId(row?.id) || parseScopeMachineId(row?.projectId);
  return mid ? 'cloud' : 'local';
}

export function projectScope(pr) {
  if (pr?.scope === 'local' || pr?.scope === 'cloud' || pr?.scope === 'shared') return pr.scope;
  if (pr?.id === 'outside-of-project') return 'shared';
  const mid = pr?.machineId || parseScopeMachineId(pr?.id);
  return mid ? 'cloud' : 'local';
}

export function initial() {
  return {
    v: 2,
    revision: 0,
    listMode: 'project',
    activeScope: 'local',
    sessions: {},
    projects: {},
    projectOrder: [],
    projectNames: {},
    folders: {},
    folderOf: {},
    projectOf: {},
    sessionRanks: {},
    fold: {},
  };
}

export function decode(raw) {
  if (raw === null || raw === undefined) return initial();
  const p = JSON.parse(raw);
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('配置格式异常');
  if (p.v === 1) return migrateV1(p);
  if (
    p.v !== 2 ||
    (p.listMode !== 'project' && p.listMode !== 'recent') ||
    !Number.isSafeInteger(p.revision) ||
    !Array.isArray(p.projectOrder) ||
    !p.projectOrder.every(k => typeof k === 'string') ||
    ['sessions', 'projects', 'projectNames', 'folders', 'folderOf', 'sessionRanks', 'fold'].some(
      k => !p[k] || typeof p[k] !== 'object' || Array.isArray(p[k])
    )
  ) {
    throw Error('配置格式不匹配，保留原数据');
  }
  if (!p.projectOf || typeof p.projectOf !== 'object' || Array.isArray(p.projectOf)) p.projectOf = {};
  if (p.activeScope !== 'local' && p.activeScope !== 'cloud') p.activeScope = 'local';
  return p;
}

function migrateV1(old) {
  const next = initial();
  next.listMode = old.mode === 'date' ? 'recent' : 'project';
  next.revision = Number.isSafeInteger(old.revision) ? old.revision + 1 : 1;
  if (old.flags && typeof old.flags === 'object') {
    for (const [id, f] of Object.entries(old.flags)) {
      if (!/^[a-z0-9~_-]{1,160}$/i.test(id) || !f || typeof f !== 'object') continue;
      const entry = {};
      if (Number.isFinite(f.pin)) entry.pinnedAt = f.pin;
      if (Number.isFinite(f.archived)) entry.archivedAt = f.archived;
      if (Number.isFinite(f.at)) entry.archivedUpdated = f.at;
      if (typeof f.alias === 'string' && f.alias.trim()) entry.alias = f.alias.trim().slice(0, 140);
      if (Number.isFinite(f.read)) entry.readAt = f.read;
      if (f.unread === true) entry.unread = true;
      if (Object.keys(entry).length) next.sessions[id] = entry;
    }
  }
  if (old.names && typeof old.names === 'object') {
    for (const [k, v] of Object.entries(old.names)) {
      if (k.startsWith('workspace:') && typeof v === 'string' && v.trim()) {
        next.projectNames[k.slice(10)] = v.trim().slice(0, 80);
      }
    }
  }
  if (old.stars && typeof old.stars === 'object') {
    for (const [k, v] of Object.entries(old.stars)) {
      if (k.startsWith('workspace:') && v) next.projects[k.slice(10)] = { pinnedAt: Date.now() };
    }
  }
  return next;
}

export function cleanName(value, max = 80) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, max);
}

export function folderOfSession(p, id) {
  const fid = p.folderOf && Object.hasOwn(p.folderOf, id) ? p.folderOf[id] : undefined;
  return fid && p.folders && Object.hasOwn(p.folders, fid) ? fid : undefined;
}

export function parseSearchTerms(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  const terms = [];
  let i = 0;
  const n = text.length;
  const isSpace = ch => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u3000';
  while (i < n) {
    while (i < n && isSpace(text[i])) i++;
    if (i >= n) break;
    if (text[i] === '"') {
      const start = i + 1;
      const close = text.indexOf('"', start);
      if (close === -1) {
        const rest = text.slice(start).trim();
        if (rest) terms.push(rest.toLowerCase());
        break;
      }
      const phrase = text.slice(start, close).trim();
      if (phrase) terms.push(phrase.toLowerCase());
      i = close + 1;
    } else {
      const start = i;
      while (i < n && !isSpace(text[i])) i++;
      const word = text.slice(start, i);
      if (word) terms.push(word.toLowerCase());
    }
  }
  if (!terms.length && text) return [text.toLowerCase()];
  return terms;
}

export function projectFolders(p, projectId, includeArchived = false) {
  const list = [];
  for (const [id, f] of Object.entries(p.folders || {})) {
    if (!f || f.projectId !== projectId) continue;
    if (!includeArchived && f.archivedAt !== undefined) continue;
    list.push({ id, ...f });
  }
  const effectiveKey = f =>
    typeof f.rank === 'number' && Number.isFinite(f.rank) && (f.rankedAt !== undefined || f.rank >= FOLDER_TIMESTAMP_RANK_MIN)
      ? f.rank
      : f.createdAt || 0;
  return list.sort((a, b) => effectiveKey(b) - effectiveKey(a) || (b.createdAt || 0) - (a.createdAt || 0) || a.id.localeCompare(b.id));
}

export function sessionSortKey(p, row) {
  const rank = p.sessionRanks && Object.hasOwn(p.sessionRanks, row.id) ? p.sessionRanks[row.id] : undefined;
  return typeof rank === 'number' && Number.isFinite(rank) ? rank : row.updated || row.created || 0;
}

export function folderSortKey(p, folder, members, now = Date.now()) {
  let latest = -Infinity;
  let base = Number.isFinite(folder.createdAt) ? folder.createdAt : 0;
  for (const m of members) {
    const t = m.updated || m.created || 0;
    if (t > latest) latest = t;
    const k = sessionSortKey(p, m);
    if (k > base) base = k;
  }
  // Ignore both legacy small integer ranks (< 1e11) and synthetic future ranks (> now + 1 day)
  // that would permanently pin old folders above genuinely active/newer sessions.
  const isPlausibleTimestampRank =
    typeof folder.rank === 'number' &&
    Number.isFinite(folder.rank) &&
    (folder.rankedAt !== undefined || folder.rank >= FOLDER_TIMESTAMP_RANK_MIN) &&
    folder.rank <= now + 86400000;
  if (isPlausibleTimestampRank) {
    const rankedAt = typeof folder.rankedAt === 'number' && Number.isFinite(folder.rankedAt) ? folder.rankedAt : 0;
    if (latest > rankedAt) return Math.max(latest, base);
    return folder.rank;
  }
  return base;
}

export function isGroupExpanded(p, projectId, isCurrentOrDefault) {
  const k = 'group:' + projectId;
  if (Object.hasOwn(p.fold, k)) return !p.fold[k];
  return Boolean(isCurrentOrDefault || p.projects[projectId]?.pinnedAt);
}

export function isFolderExpanded(p, folderId) {
  const k = 'folder:' + folderId;
  return Object.hasOwn(p.fold, k) ? !p.fold[k] : false;
}

function unarchiveFoldersOf(p, ids) {
  for (const id of ids) {
    const fid = folderOfSession(p, id);
    if (fid && p.folders[fid]?.archivedAt !== undefined) delete p.folders[fid].archivedAt;
  }
}

function cleanSessionEntry(p, id, entry) {
  if (!Object.keys(entry).length) delete p.sessions[id];
  else p.sessions[id] = entry;
}

export function snapshotSessions(p, ids) {
  return [...new Set(ids)].map(id => {
    const s = p.sessions[id];
    return {
      id,
      pinnedAt: s?.pinnedAt ?? null,
      archivedAt: s?.archivedAt ?? null,
      archivedUpdated: s?.archivedUpdated ?? null,
      unread: s?.unread ?? null,
    };
  });
}

export function action(p, a) {
  const now = a.now ?? Date.now();
  const row = a.row;
  if (row && !/^[a-z0-9~_-]{1,160}$/i.test(row.id)) throw Error('无效会话');
  const getS = id => ({ ...(p.sessions[id] || {}) });
  if (!p.projectOf) p.projectOf = {};

  switch (a.kind) {
    case 'list-mode':
      if (a.value === 'project' || a.value === 'recent') p.listMode = a.value;
      break;
    case 'set-scope':
      if (a.scope === 'local' || a.scope === 'cloud') p.activeScope = a.scope;
      break;
    case 'fold': {
      const currentClosed = Object.hasOwn(p.fold, a.key) ? Boolean(p.fold[a.key]) : Boolean(a.defaultClosed);
      p.fold[a.key] = !currentClosed;
      break;
    }
    case 'set-fold':
      p.fold[a.key] = Boolean(a.closed);
      break;
    case 'set-all-groups':
      for (const id of a.projectIds || []) p.fold['group:' + id] = Boolean(a.closed);
      if (a.keepOpenId) p.fold['group:' + a.keepOpenId] = false;
      break;
    case 'record-projects': {
      const missing = (a.keys || []).filter(k => typeof k === 'string' && !p.projectOrder.includes(k));
      if (!missing.length) return false;
      p.projectOrder = [...missing, ...p.projectOrder];
      break;
    }
    case 'pin-project': {
      const id = a.projectId;
      const wasPinned = Boolean(p.projects[id]?.pinnedAt);
      if (wasPinned) delete p.projects[id];
      else p.projects[id] = { pinnedAt: now };
      if (p.projectOrder.length) {
        const list = p.projectOrder.filter(k => k !== id);
        let idx = 0;
        if (!wasPinned) {
          list.forEach((k, i) => {
            if (p.projects[k]?.pinnedAt) idx = i + 1;
          });
        } else {
          idx = list.findIndex(k => !p.projects[k]?.pinnedAt);
          if (idx < 0) idx = list.length;
        }
        list.splice(idx, 0, id);
        p.projectOrder = list;
      }
      break;
    }
    case 'move-project': {
      const { projectId, anchorId, after } = a;
      if (!projectId || !anchorId || projectId === anchorId) return false;
      if (Boolean(p.projects[projectId]?.pinnedAt) !== Boolean(p.projects[anchorId]?.pinnedAt)) return false;
      const list = p.projectOrder.filter(k => k !== projectId);
      if (!list.includes(anchorId)) list.unshift(anchorId);
      const idx = list.indexOf(anchorId);
      list.splice(after ? idx + 1 : idx, 0, projectId);
      p.projectOrder = list;
      break;
    }
    case 'rename-project': {
      const name = cleanName(a.value, 80);
      if (!name || name === a.defaultName) delete p.projectNames[a.projectId];
      else p.projectNames[a.projectId] = name;
      break;
    }
    case 'rename-session': {
      const s = getS(row.id);
      const name = cleanName(a.value, 140);
      if (!name || name === row.title) delete s.alias;
      else s.alias = name;
      cleanSessionEntry(p, row.id, s);
      break;
    }
    case 'pin': {
      const s = getS(row.id);
      if (s.pinnedAt) delete s.pinnedAt;
      else {
        s.pinnedAt = now;
        delete s.archivedAt;
        delete s.archivedUpdated;
        unarchiveFoldersOf(p, [row.id]);
      }
      cleanSessionEntry(p, row.id, s);
      break;
    }
    case 'archive': {
      const rows = a.rows || [row];
      for (const r of rows) {
        if (busy(r) || r.status === 'unknown') throw Error('运行中或状态未知的会话不能归档');
      }
      for (const r of rows) {
        const s = getS(r.id);
        s.archivedAt = now;
        s.archivedUpdated = r.updated;
        delete s.pinnedAt;
        delete s.unread;
        s.readAt = Math.max(s.readAt || 0, r.updated || 0);
        cleanSessionEntry(p, r.id, s);
      }
      break;
    }
    case 'unarchive': {
      const ids = a.ids || [row.id];
      for (const id of ids) {
        const s = getS(id);
        delete s.archivedAt;
        delete s.archivedUpdated;
        cleanSessionEntry(p, id, s);
      }
      unarchiveFoldersOf(p, ids);
      break;
    }
    case 'restore-snapshot': {
      for (const item of a.snapshot || []) {
        const s = getS(item.id);
        if (item.pinnedAt === null) delete s.pinnedAt;
        else s.pinnedAt = item.pinnedAt;
        if (item.archivedAt === null) delete s.archivedAt;
        else s.archivedAt = item.archivedAt;
        if (item.archivedUpdated === null) delete s.archivedUpdated;
        else s.archivedUpdated = item.archivedUpdated;
        if (item.unread === null) delete s.unread;
        else s.unread = item.unread;
        cleanSessionEntry(p, item.id, s);
      }
      unarchiveFoldersOf(p, (a.snapshot || []).filter(x => x.archivedAt === null).map(x => x.id));
      if (a.folderId && p.folders[a.folderId]) delete p.folders[a.folderId].archivedAt;
      break;
    }
    case 'read': {
      const s = getS(row.id);
      s.readAt = Math.max(s.readAt || 0, row.updated || now);
      delete s.unread;
      cleanSessionEntry(p, row.id, s);
      break;
    }
    case 'unread': {
      const s = getS(row.id);
      s.unread = true;
      cleanSessionEntry(p, row.id, s);
      break;
    }
    case 'create-folder': {
      const id = a.id;
      const name = cleanName(a.name || '新分组', 80) || '新分组';
      if (!id || !a.projectId) throw Error('无效分组参数');
      p.folders[id] = { projectId: a.projectId, name, createdAt: now };
      p.fold['group:' + a.projectId] = false;
      p.fold['folder:' + id] = false;
      for (const sid of a.ids || []) {
        p.folderOf[sid] = id;
        delete p.sessionRanks[sid];
      }
      break;
    }
    case 'rename-folder': {
      const f = p.folders[a.folderId];
      if (!f) return false;
      const name = cleanName(a.value, 80);
      if (!name || name === f.name) return false;
      f.name = name;
      break;
    }
    case 'delete-folder': {
      if (!p.folders[a.folderId]) return false;
      const pid = p.folders[a.folderId].projectId;
      delete p.folders[a.folderId];
      delete p.fold['folder:' + a.folderId];
      for (const [sid, fid] of Object.entries(p.folderOf)) {
        if (fid === a.folderId) {
          delete p.folderOf[sid];
          if (pid) p.projectOf[sid] = pid;
        }
      }
      break;
    }
    case 'archive-folder': {
      const f = p.folders[a.folderId];
      if (!f) return false;
      const rows = a.rows || [];
      for (const r of rows) {
        if (busy(r) || r.status === 'unknown') continue;
        const s = getS(r.id);
        s.archivedAt = now;
        s.archivedUpdated = r.updated;
        delete s.pinnedAt;
        delete s.unread;
        s.readAt = Math.max(s.readAt || 0, r.updated || 0);
        cleanSessionEntry(p, r.id, s);
      }
      f.archivedAt = now;
      break;
    }
    case 'move-to-folder': {
      const fid = a.folderId;
      if (fid !== null && !p.folders[fid]) throw Error('分组不存在');
      const targetProjectId = fid ? p.folders[fid].projectId : a.projectId || null;
      let changed = false;
      for (const sid of a.ids || []) {
        if (fid === null) {
          if (Object.hasOwn(p.folderOf, sid)) {
            delete p.folderOf[sid];
            changed = true;
          }
          if (targetProjectId && p.projectOf[sid] !== targetProjectId) {
            p.projectOf[sid] = targetProjectId;
            changed = true;
          }
        } else {
          if (p.folderOf[sid] !== fid) {
            p.folderOf[sid] = fid;
            changed = true;
          }
          if (targetProjectId) p.projectOf[sid] = targetProjectId;
        }
        delete p.sessionRanks[sid];
      }
      if (fid !== null && a.expand) p.fold['folder:' + fid] = false;
      if (!changed) return false;
      break;
    }
    case 'place-sessions': {
      const fid = a.folderId;
      if (fid !== null && !p.folders[fid]) throw Error('分组不存在');
      const targetProjectId = fid ? p.folders[fid].projectId : a.projectId || null;
      for (const sid of a.ids || []) {
        if (fid === null) delete p.folderOf[sid];
        else p.folderOf[sid] = fid;
        if (targetProjectId) p.projectOf[sid] = targetProjectId;
      }
      if (Array.isArray(a.ranks)) {
        (a.ids || []).forEach((sid, i) => {
          if (Number.isFinite(a.ranks[i])) p.sessionRanks[sid] = a.ranks[i];
        });
      } else {
        for (const sid of a.ids || []) delete p.sessionRanks[sid];
      }
      if (fid !== null && a.expand) p.fold['folder:' + fid] = false;
      break;
    }
    case 'move-folder': {
      const f = p.folders[a.folderId];
      if (!f || !Number.isFinite(a.rank)) return false;
      f.rank = a.rank;
      f.rankedAt = now;
      break;
    }
    default:
      throw Error('未知操作');
  }
  p.revision++;
  return true;
}

export function dateBucket(row, now) {
  if (busy(row)) return '今天';
  if (!row.updated) return '更早';
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (row.updated >= +midnight) return '今天';
  midnight.setDate(midnight.getDate() - 1);
  if (row.updated >= +midnight) return '昨天';
  midnight.setDate(midnight.getDate() - 6);
  return row.updated >= +midnight ? '过去 7 天' : '更早';
}

export function present(row, p, validProjectIds = null) {
  const s = p.sessions[row.id] || {};
  const title = s.alias || row.title;
  const archived = Boolean(s.archivedAt) && !busy(row) && (row.updated || 0) <= (s.archivedUpdated ?? s.archivedAt);
  const pinned = !archived && Boolean(s.pinnedAt);
  const unread = !archived && (Boolean(s.unread) || (Boolean(row.unread) && (!s.readAt || row.updated > s.readAt)));
  const folderId = folderOfSession(p, row.id);
  const folderProjectId = folderId ? p.folders[folderId]?.projectId : null;
  const overrideProjectId = p.projectOf && Object.hasOwn(p.projectOf, row.id) ? p.projectOf[row.id] : null;
  let effectiveProjectId = row.projectId;
  if (folderProjectId && (!validProjectIds || validProjectIds.has(folderProjectId))) {
    effectiveProjectId = folderProjectId;
  } else if (overrideProjectId && (!validProjectIds || validProjectIds.has(overrideProjectId))) {
    effectiveProjectId = overrideProjectId;
  }
  return {
    ...row,
    nativeProjectId: row.projectId,
    projectId: effectiveProjectId,
    title,
    original: row.title,
    meta: s,
    archived,
    pinned,
    unread,
    folderId,
  };
}

function summarize(items) {
  let waiting = 0, running = 0, unread = 0;
  for (const r of items) {
    if (r.status === 'waiting') waiting++;
    else if (r.status === 'running') running++;
    if (r.unread) unread++;
  }
  return { waiting, running, unread };
}

/** Keep selected (0) and busy (1) items inside the page budget, not as extra rows (matches Pi-Web). */
function folderPage(items, baseLimit, shown, priority) {
  const limit = baseLimit + shown;
  if (items.length <= limit) return new Set(items);
  const buckets = [[], [], []];
  for (const item of items) buckets[priority(item)].push(item);
  return new Set(buckets.flat().slice(0, limit));
}

export function locateSessionTarget(data, p, id, now = Date.now()) {
  if (!id || !data?.rows) return null;
  const raw = data.rows.find(r => r.id === id);
  if (!raw) return null;
  const validProjectIds = new Set((data.projects || []).map(pr => pr.id));
  for (const r of data.rows) validProjectIds.add(r.projectId);
  const row = present(raw, p, validProjectIds);
  if (row.archived) {
    return {
      archived: true,
      projectId: row.projectId,
      rowKey: 'session:archive:' + row.id,
      unfoldKeys: p.fold['archive:' + row.projectId] ? ['archive:' + row.projectId] : [],
    };
  }
  if (row.pinned) {
    return {
      archived: false,
      projectId: row.projectId,
      rowKey: 'session:pinned:' + row.id,
      unfoldKeys: p.fold.pinned ? ['pinned'] : [],
    };
  }
  if (p.listMode === 'recent') {
    const bucket = dateBucket(row, now);
    const rk = 'recent:' + bucket;
    return {
      archived: false,
      projectId: row.projectId,
      rowKey: 'session:recent:' + row.id,
      unfoldKeys: p.fold[rk] ? [rk] : [],
    };
  }
  const unfoldKeys = [];
  const gk = 'group:' + row.projectId;
  if (p.fold[gk]) unfoldKeys.push(gk);
  const fid = row.folderId;
  if (fid && !isFolderExpanded(p, fid)) unfoldKeys.push('folder:' + fid);
  return {
    archived: false,
    projectId: row.projectId,
    folderId: fid || null,
    rowKey: 'session:group:' + row.id,
    unfoldKeys,
  };
}

export function computeScopes(data, p, presentedAll = null) {
  const rows = presentedAll || (data.rows || []).map(r => present(r, p));
  const hasCloudProject = (data.projects || []).some(pr => projectScope(pr) === 'cloud');
  const statsOf = scopeId => {
    let liveCount = 0;
    let archivedCount = 0;
    let hasBusy = false;
    let hasUnread = false;
    for (const r of rows) {
      if (rowScope(r) !== scopeId) continue;
      if (r.archived) archivedCount++;
      else {
        liveCount++;
        if (busy(r)) hasBusy = true;
        if (r.unread) hasUnread = true;
      }
    }
    return { liveCount, archivedCount, hasBusy, hasUnread };
  };
  const localStats = statsOf('local');
  const cloudStats = statsOf('cloud');
  const scopes = [{ id: 'local', label: '本地', ...localStats }];
  if (hasCloudProject || cloudStats.liveCount > 0 || cloudStats.archivedCount > 0) {
    scopes.push({ id: 'cloud', label: '云端', ...cloudStats });
  }
  return scopes;
}

export function model(data, p, ui = {}, now = Date.now()) {
  const terms = parseSearchTerms(ui.query);
  const filter = ui.filter || '';
  const searching = terms.length > 0 || Boolean(filter);
  const openedSet = ui.openedProjects || new Set();

  const fullProjectMap = new Map();
  for (const pr of data.projects || []) {
    fullProjectMap.set(pr.id, {
      id: pr.id,
      defaultName: pr.name,
      name: p.projectNames[pr.id] || pr.name,
      customName: p.projectNames[pr.id] || null,
      pinned: Boolean(p.projects[pr.id]?.pinnedAt),
      pinnedAt: p.projects[pr.id]?.pinnedAt || 0,
      isDefault: Boolean(pr.isDefault),
      kind: pr.kind || 'project',
      scope: projectScope(pr),
    });
  }
  for (const r of data.rows) {
    if (!fullProjectMap.has(r.projectId)) {
      const ps = r.projectId === 'outside-of-project' ? 'shared' : rowScope(r);
      fullProjectMap.set(r.projectId, {
        id: r.projectId,
        defaultName: r.project,
        name: p.projectNames[r.projectId] || r.project,
        customName: p.projectNames[r.projectId] || null,
        pinned: Boolean(p.projects[r.projectId]?.pinnedAt),
        pinnedAt: p.projects[r.projectId]?.pinnedAt || 0,
        isDefault: false,
        kind: 'project',
        scope: ps,
      });
    }
  }
  const validProjectIds = new Set(fullProjectMap.keys());
  const allUnscoped = data.rows.map(r => {
    const pr = present(r, p, validProjectIds);
    pr.scope = rowScope(r);
    return pr;
  });
  const totalCount = allUnscoped.filter(r => !r.archived).length;
  const scopes = computeScopes(data, p, allUnscoped);
  const requestedScope = ui.scope || p.activeScope || 'local';
  const activeScope = scopes.some(s => s.id === requestedScope) ? requestedScope : 'local';

  const projectMap = new Map();
  for (const [pid, pr] of fullProjectMap.entries()) {
    if (pr.scope === activeScope || pr.scope === 'shared') projectMap.set(pid, pr);
  }
  const all = allUnscoped.filter(r => r.scope === activeScope);
  for (const r of all) {
    if (!projectMap.has(r.projectId) && fullProjectMap.has(r.projectId)) {
      projectMap.set(r.projectId, fullProjectMap.get(r.projectId));
    }
  }

  const activeRow = all.find(r => r.id === data.active);
  const currentProjectId =
    activeRow?.projectId ||
    (data.activeProjectId && projectMap.has(data.activeProjectId) ? data.activeProjectId : null) ||
    (data.defaultProjectId && projectMap.has(data.defaultProjectId) ? data.defaultProjectId : null);
  for (const pr of projectMap.values()) pr.current = pr.id === currentProjectId;

  const matches = r => {
    if (filter && !(filter === 'unread' ? r.unread : r.status === filter)) return false;
    if (!terms.length) return true;
    const prName = projectMap.get(r.projectId)?.name || r.project;
    const folderName = r.folderId ? p.folders[r.folderId]?.name || '' : '';
    const hay = [r.title, r.original, r.project, prName, folderName].join(' ').toLowerCase();
    return terms.every(t => hay.includes(t));
  };

  const archivedAll = all.filter(r => r.archived);
  const liveAll = all.filter(r => !r.archived);
  const byRecent = (a, b) => (b.updated || 0) - (a.updated || 0) || (b.created || 0) - (a.created || 0) || a.id.localeCompare(b.id);

  // Archive view
  if (ui.archive) {
    const byProject = new Map();
    for (const r of archivedAll) {
      if (!matches(r)) continue;
      if (!byProject.has(r.projectId)) byProject.set(r.projectId, []);
      byProject.get(r.projectId).push(r);
    }
    const groups = [...byProject.entries()]
      .map(([projectId, items]) => {
        items.sort((a, b) => (b.meta.archivedAt || 0) - (a.meta.archivedAt || 0));
        return { project: projectMap.get(projectId), items };
      })
      .sort((a, b) => (b.items[0].meta.archivedAt || 0) - (a.items[0].meta.archivedAt || 0));

    const lines = [];
    let count = 0;
    groups.forEach((g, idx) => {
      if (idx > 0) lines.push({ type: 'spacer', key: 'arch-spacer:' + g.project.id });
      const k = 'archive:' + g.project.id;
      const collapsed = !searching && Boolean(p.fold[k]);
      lines.push({ type: 'archive-group', key: k, project: g.project, count: g.items.length, collapsed });
      if (!collapsed) {
        for (const row of g.items) {
          lines.push({ type: 'session', key: 'session:archive:' + row.id, row, project: g.project, context: 'archive' });
        }
      }
      count += g.items.length;
    });
    return { lines, projects: groups.map(g => g.project), hiddenProjects: [], archiveCount: archivedAll.length, count, totalCount, scopes, activeScope, orderKeys: [] };
  }

  const lines = [];
  let matchedCount = 0;

  // 1. Pinned section
  const pinnedRows = liveAll
    .filter(r => r.pinned && matches(r))
    .sort((a, b) => (b.meta.pinnedAt || 0) - (a.meta.pinnedAt || 0));
  if (pinnedRows.length) {
    matchedCount += pinnedRows.length;
    const k = 'pinned';
    const collapsed = !searching && Boolean(p.fold[k]);
    lines.push({ type: 'pinned-header', key: k, count: pinnedRows.length, collapsed, counts: summarize(pinnedRows) });
    if (!collapsed) {
      const limit = searching ? Infinity : ui.more?.[k] ?? PINNED_LIMIT;
      const hidden = [];
      pinnedRows.forEach((row, i) => {
        if (i < limit || row.id === data.active || busy(row) || row.unread) {
          lines.push({ type: 'session', key: 'session:pinned:' + row.id, row, project: projectMap.get(row.projectId), context: 'pinned' });
        } else {
          hidden.push(i);
        }
      });
      if (hidden.length || limit > PINNED_LIMIT) {
        lines.push({
          type: 'more',
          key: 'more:' + k,
          moreKey: k,
          amount: hidden.length,
          next: hidden.length ? hidden[Math.min(SHOW_MORE_STEP - 1, hidden.length - 1)] + 1 : limit,
          less: limit > PINNED_LIMIT,
        });
      }
    }
    lines.push({ type: 'spacer', key: 'pinned-spacer' });
  }

  const nonPinnedLive = liveAll.filter(r => !r.pinned);

  // 2. Recent (Sort by date) mode
  if (p.listMode === 'recent') {
    const order = ['今天', '昨天', '过去 7 天', '更早'];
    const buckets = new Map(order.map(b => [b, []]));
    for (const r of nonPinnedLive) {
      if (!matches(r)) continue;
      matchedCount++;
      buckets.get(dateBucket(r, now)).push(r);
    }
    let added = 0;
    for (const label of order) {
      const items = buckets.get(label);
      if (!items.length) continue;
      if (added++ > 0) lines.push({ type: 'spacer', key: 'recent-spacer:' + label });
      items.sort((a, b) => Number(busy(b)) - Number(busy(a)) || (busy(a) ? (b.created || 0) - (a.created || 0) : byRecent(a, b)));
      const k = 'recent:' + label;
      const collapsed = !searching && Boolean(p.fold[k]);
      lines.push({ type: 'recent-header', key: k, label, count: items.length, collapsed, counts: summarize(items) });
      if (!collapsed) {
        for (const row of items) {
          lines.push({ type: 'session', key: 'session:recent:' + row.id, row, project: projectMap.get(row.projectId), context: 'recent' });
        }
      }
    }
    if (!searching) {
      if (added > 0) lines.push({ type: 'spacer', key: 'footer-spacer' });
      lines.push({ type: 'footer-open', key: 'footer-open' });
      if (archivedAll.length > 0) lines.push({ type: 'footer-archived', key: 'footer-archived', count: archivedAll.length });
    }
    return { lines, projects: [...projectMap.values()], hiddenProjects: [], archiveCount: archivedAll.length, count: matchedCount, totalCount, scopes, activeScope, orderKeys: [] };
  }

  // 3. Project groups mode (strict Pi-Web visibility: live sessions / pinned / current / default / has folders / explicitly opened)
  const sessionsByProject = new Map();
  const archivedByProject = new Map();
  for (const r of nonPinnedLive) {
    if (!sessionsByProject.has(r.projectId)) sessionsByProject.set(r.projectId, []);
    sessionsByProject.get(r.projectId).push(r);
  }
  for (const r of archivedAll) {
    archivedByProject.set(r.projectId, (archivedByProject.get(r.projectId) || 0) + 1);
  }

  const visibleProjects = [];
  const hiddenProjects = [];
  for (const pr of projectMap.values()) {
    const rawItems = sessionsByProject.get(pr.id) || [];
    const matchedItems = rawItems.filter(matches);
    const hasFolders = projectFolders(p, pr.id, false).length > 0;
    const include = searching
      ? matchedItems.length > 0
      : rawItems.length > 0 || pr.pinned || pr.current || pr.isDefault || hasFolders || openedSet.has(pr.id);
    if (!include) {
      hiddenProjects.push(pr);
      continue;
    }
    const latest = rawItems.reduce((m, r) => Math.max(m, r.updated || r.created || 0), 0);
    visibleProjects.push({
      ...pr,
      allItems: rawItems,
      items: matchedItems,
      archivedCount: archivedByProject.get(pr.id) || 0,
      latest,
    });
  }

  const posMap = new Map(p.projectOrder.map((k, i) => [k, i]));
  visibleProjects.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const pa = posMap.has(a.id) ? posMap.get(a.id) : -1;
    const pb = posMap.has(b.id) ? posMap.get(b.id) : -1;
    if (pa !== pb) return pa - pb;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.pinned) return b.pinnedAt - a.pinnedAt;
    return b.latest - a.latest || a.name.localeCompare(b.name);
  });

  // Only truly active (running/waiting) sessions float above idle ones;
  // merely clicking/selecting an idle session (data.active) must NOT reorder it temporarily.
  const rowActiveTier = row => (busy(row) ? 1 : 0);
  const entryActiveTier = e =>
    e.kind === 'session' ? rowActiveTier(e.row) : e.members.reduce((m, r) => Math.max(m, rowActiveTier(r)), 0);
  const priority = row => (row.id === data.active ? 0 : busy(row) ? 1 : 2);

  const appendEntries = (items, folders, moreKey, fallbackProject, allowEmpty = false) => {
    const folderIds = new Set(folders.map(f => f.id));
    const inFolder = new Map();
    const ungrouped = [];
    for (const r of items) {
      if (r.folderId && folderIds.has(r.folderId)) {
        if (!inFolder.has(r.folderId)) inFolder.set(r.folderId, []);
        inFolder.get(r.folderId).push(r);
      } else {
        ungrouped.push(r);
      }
    }
    const activeFolders = folders.filter(f => {
      const members = inFolder.get(f.id) || [];
      if (searching) return members.length > 0;
      return !f.archivedAt || members.length > 0;
    });

    const sortMembers = list =>
      list.sort((a, b) => rowActiveTier(b) - rowActiveTier(a) || sessionSortKey(p, b) - sessionSortKey(p, a) || byRecent(a, b));
    sortMembers(ungrouped);
    for (const members of inFolder.values()) sortMembers(members);

    if (!activeFolders.length && !ungrouped.length) {
      if (allowEmpty && fallbackProject) lines.push({ type: 'empty', key: 'empty:' + fallbackProject.id, project: fallbackProject });
      return;
    }

    const entries = [];
    ungrouped.forEach((row, i) => entries.push({ kind: 'session', row, sortKey: sessionSortKey(p, row), i }));
    activeFolders.forEach((folder, i) => {
      const members = inFolder.get(folder.id) || [];
      entries.push({ kind: 'folder', folder, members, sortKey: folderSortKey(p, folder, members, now), i: ungrouped.length + i });
    });
    entries.sort((a, b) => entryActiveTier(b) - entryActiveTier(a) || b.sortKey - a.sortKey || a.i - b.i);

    const shownMore = ui.more?.[moreKey] ?? 0;
    const folderEntries = entries.filter(e => e.kind === 'folder');
    const visibleFolders = searching
      ? new Set(folderEntries)
      : folderPage(folderEntries, FOLDER_LIMIT, shownMore, e =>
          e.members.reduce((best, m) => Math.min(best, priority(m)), 2)
        );
    let outside = 0;
    let overflow = 0;
    const visibleEntries = entries.filter(e => {
      if (e.kind === 'folder') return visibleFolders.has(e);
      if (searching || outside++ < GROUP_LIMIT) return true;
      return e.row.id === data.active || busy(e.row) || e.row.unread || overflow++ < shownMore;
    });
    const revealed = Math.min(overflow, shownMore) + Math.max(0, visibleFolders.size - FOLDER_LIMIT);

    for (const e of visibleEntries) {
      if (e.kind === 'session') {
        const pr = projectMap.get(e.row.projectId) || fallbackProject;
        lines.push({ type: 'session', key: 'session:group:' + e.row.id, row: e.row, project: pr, context: 'group', sortKey: e.sortKey });
      } else {
        const pr = projectMap.get(e.folder.projectId) || fallbackProject;
        const fk = 'folder:' + e.folder.id;
        const fExpanded = searching ? true : isFolderExpanded(p, e.folder.id);
        lines.push({
          type: 'folder',
          key: fk,
          folder: e.folder,
          project: pr,
          members: e.members,
          expanded: fExpanded,
          counts: summarize(e.members),
          sortKey: e.sortKey,
        });
        if (fExpanded) {
          const extra = ui.more?.[fk] ?? 0;
          const memberPage = searching
            ? new Set(e.members)
            : folderPage(e.members, FOLDER_SESSION_LIMIT, extra, priority);
          for (const row of e.members) {
            if (!memberPage.has(row)) continue;
            lines.push({
              type: 'session',
              key: 'session:group:' + row.id,
              row,
              project: pr,
              context: 'group',
              folderId: e.folder.id,
              sortKey: sessionSortKey(p, row),
            });
          }
          const fHidden = e.members.length - memberPage.size;
          const fRevealed = Math.max(0, memberPage.size - FOLDER_SESSION_LIMIT);
          if (!searching && (fHidden > 0 || fRevealed > 0)) {
            lines.push({
              type: 'more',
              key: 'more:' + fk,
              moreKey: fk,
              inFolder: true,
              amount: fHidden,
              next: extra + SHOW_MORE_STEP,
              less: fRevealed > 0,
            });
          }
        }
      }
    }
    const hiddenCount = entries.length - visibleEntries.length;
    if (!searching && (hiddenCount > 0 || revealed > 0)) {
      lines.push({
        type: 'more',
        key: 'more:' + moreKey,
        moreKey,
        amount: hiddenCount,
        next: shownMore + SHOW_MORE_STEP,
        less: revealed > 0,
      });
    }
  };

  if (activeScope === 'local') {
    const flatItems = nonPinnedLive.filter(matches);
    matchedCount += flatItems.length;
    const flatFolders = [];
    for (const pr of projectMap.values()) {
      for (const f of projectFolders(p, pr.id, true)) flatFolders.push(f);
    }
    const fallbackProject =
      visibleProjects.find(pr => pr.id !== 'outside-of-project') || visibleProjects[0] || [...projectMap.values()][0] || null;
    appendEntries(flatItems, flatFolders, 'group:local-flat', fallbackProject, false);
  } else {
    visibleProjects.forEach((pr, idx) => {
      if (idx > 0) lines.push({ type: 'spacer', key: 'group-spacer:' + pr.id });
      matchedCount += pr.items.length;
      const gk = 'group:' + pr.id;
      const expanded = searching ? true : isGroupExpanded(p, pr.id, pr.current || pr.isDefault || pr.allItems.length > 0 || openedSet.has(pr.id));
      const counts = summarize(pr.items);
      lines.push({
        type: 'group',
        key: gk,
        project: pr,
        expanded,
        count: pr.items.length,
        counts,
      });
      if (!expanded) return;
      appendEntries(pr.items, projectFolders(p, pr.id, true), gk, pr, true);
    });
  }

  if (!searching) {
    if (visibleProjects.length > 0) lines.push({ type: 'spacer', key: 'footer-spacer' });
    lines.push({ type: 'footer-open', key: 'footer-open' });
    if (archivedAll.length > 0) lines.push({ type: 'footer-archived', key: 'footer-archived', count: archivedAll.length });
  }

  return {
    lines,
    projects: visibleProjects,
    hiddenProjects,
    archiveCount: archivedAll.length,
    count: matchedCount,
    totalCount,
    scopes,
    activeScope,
    orderKeys: visibleProjects.map(pr => pr.id),
  };
}
