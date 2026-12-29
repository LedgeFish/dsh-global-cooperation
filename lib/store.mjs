import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/** Defaults agreed with the owner: one concise global line, longer workspace conclusions. */
export const DEFAULT_SETTINGS = Object.freeze({
  globalMaxChars: 120,
  workspaceMaxChars: 400,
  compactionRemindRatio: 0.6,
});

export const WORKSPACE_KINDS = ['project', 'progress', 'change', 'access', 'note'];
export const KIND_LABELS = {
  project: '项目概述', progress: '进度结论', change: '改动方法', access: '跨区记录', note: '补充结论',
};
export const SCOPE_LABELS = {
  global_project: '全局项目', global_impression: '全局印象', workspace: '工作区记忆',
};

const MAX_PENDING = 200;
const MAX_AUDIT = 200;

/** A user-facing failure that can be returned to both the model and the page without a stack. */
export class MemoryError extends Error {
  constructor(code, message, hint = '') {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

export function shortText(text, max = 88) {
  const chars = Array.from(String(text ?? '').replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

function charsOf(text) { return Array.from(text).length; }
function newId(prefix) { return `${prefix}_${randomUUID().slice(0, 8)}`; }
function nowIso() { return new Date().toISOString(); }
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

function defaultWorkspace(id, name, dir) {
  const label = `${name || ''} ${dir || ''}`.toLowerCase();
  // Aurabot's private QQ workspace stays outside the shared layer until the owner explicitly opts it in.
  const excluded = label.includes('aurabot') || label.includes('#_qq_chats');
  return {
    id, name: name || dir || id, path: dir || '', enabled: !excluded,
    permissions: { readGlobal: true, writeGlobal: true, readOthers: false, writeOthers: false },
    memories: [], stages: [], pending: [], seq: 0, sessionCursors: {}, audit: [],
  };
}

function normalizeEntry(entry) {
  return {
    id: String(entry?.id || newId('mem')),
    kind: WORKSPACE_KINDS.includes(entry?.kind) ? entry.kind : 'note',
    text: String(entry?.text || ''),
    createdAt: entry?.createdAt || nowIso(),
    updatedAt: entry?.updatedAt || entry?.createdAt || nowIso(),
    source: { sessionId: String(entry?.source?.sessionId || 'user'), title: String(entry?.source?.title || '主人') },
  };
}

function normalizeWorkspace(id, raw) {
  const generic = defaultWorkspace(id, '工作区', '');
  const ws = { ...generic, ...(isPlainObject(raw) ? raw : {}) };
  ws.id = id;
  ws.name = String(ws.name || ws.path || id);
  ws.path = String(ws.path || '');
  ws.enabled = ws.enabled !== false;
  ws.permissions = {
    readGlobal: ws.permissions?.readGlobal !== false,
    writeGlobal: ws.permissions?.writeGlobal !== false,
    readOthers: ws.permissions?.readOthers === true,
    writeOthers: ws.permissions?.writeOthers === true,
  };
  ws.memories = Array.isArray(ws.memories) ? ws.memories.map(normalizeEntry) : [];
  ws.stages = Array.isArray(ws.stages) ? ws.stages.map((stage) => ({
    id: String(stage?.id || newId('stage')),
    title: String(stage?.title || ''),
    note: String(stage?.note || ''),
    status: stage?.status === 'done' ? 'done' : 'open',
    approvers: Array.isArray(stage?.approvers) ? stage.approvers.map((a) => ({
      sessionId: String(a?.sessionId || ''), title: String(a?.title || '') })).filter((a) => a.sessionId) : [],
    createdAt: stage?.createdAt || nowIso(), updatedAt: stage?.updatedAt || nowIso(),
    createdBy: { sessionId: String(stage?.createdBy?.sessionId || 'user'), title: String(stage?.createdBy?.title || '主人') },
    ...(stage?.doneAt ? { doneAt: stage.doneAt } : {}),
    ...(stage?.doneBy ? { doneBy: { sessionId: String(stage.doneBy.sessionId || ''), title: String(stage.doneBy.title || '') } } : {}),
  })) : [];
  ws.pending = Array.isArray(ws.pending) ? ws.pending : [];
  ws.seq = Number.isFinite(ws.seq) ? ws.seq : ws.pending.reduce((max, item) => Math.max(max, Number(item?.seq) || 0), 0);
  ws.sessionCursors = isPlainObject(ws.sessionCursors) ? ws.sessionCursors : {};
  ws.audit = Array.isArray(ws.audit) ? ws.audit : [];
  return ws;
}

function emptyData() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    global: { projects: [], impressions: [] },
    workspaces: {},
    sessions: {},
    workspaceAliases: {},
    updatedAt: nowIso(),
  };
}

function normalizeData(raw) {
  const data = emptyData();
  if (!isPlainObject(raw)) return data;
  data.version = 1;
  data.settings = { ...DEFAULT_SETTINGS, ...(isPlainObject(raw.settings) ? raw.settings : {}) };
  data.global = {
    projects: Array.isArray(raw.global?.projects) ? raw.global.projects.map(normalizeEntry) : [],
    impressions: Array.isArray(raw.global?.impressions) ? raw.global.impressions.map(normalizeEntry) : [],
  };
  for (const [id, ws] of Object.entries(isPlainObject(raw.workspaces) ? raw.workspaces : {})) {
    data.workspaces[id] = normalizeWorkspace(id, ws);
  }
  data.sessions = isPlainObject(raw.sessions) ? raw.sessions : {};
  data.workspaceAliases = {};
  if (isPlainObject(raw.workspaceAliases)) {
    for (const [alias, canonical] of Object.entries(raw.workspaceAliases)) {
      const from = String(alias || ''); const to = String(canonical || '');
      if (from && to && from !== to) data.workspaceAliases[from] = to;
    }
  }
  data.updatedAt = raw.updatedAt || nowIso();
  return data;
}

/** File-backed memory. One process, one file; every mutation is written synchronously before it is reported. */
export function createMemoryStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let data = normalizeData(readFile());

  function readFile() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
      if (error?.code === 'ENOENT') return null;
      // Keep the damaged file for inspection instead of silently replacing it with an empty notebook.
      const backup = `${file}.damaged-${Date.now()}`;
      try { fs.copyFileSync(file, backup); } catch { /* best effort only */ }
      throw new MemoryError('STORE_DAMAGED', `记忆文件无法读取：${file}`, `已保留副本 ${backup}，请修复或恢复后重试。`);
    }
  }

  function write() {
    data.updatedAt = nowIso();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, file);
  }

  function saveIfChanged(before) {
    if (JSON.stringify(before) !== JSON.stringify(data)) write();
  }

  function ensureWorkspace(info) {
    const id = String(info?.id || '');
    if (!id) throw new MemoryError('INVALID_WORKSPACE', '缺少工作区 ID。');
    const before = JSON.stringify(data.workspaces[id] || null);
    let ws = data.workspaces[id];
    const name = String(info.name || info.title || ws?.name || '');
    const dir = String(info.path || ws?.path || '');
    if (!ws) ws = defaultWorkspace(id, name, dir);
    ws.name = name || ws.name; ws.path = dir || ws.path;
    data.workspaces[id] = normalizeWorkspace(id, ws);
    saveIfChanged(before);
    return data.workspaces[id];
  }

  function getWorkspace(id) { return data.workspaces[String(id || '')]; }

  function ensureSession(workspaceId, sessionId, title, isNew = true) {
    if (!sessionId || sessionId === 'user') return null;
    const ws = data.workspaces[workspaceId] || ensureWorkspace({ id: workspaceId });
    const info = data.sessions[sessionId] || { id: sessionId, workspaceId, title: '', lastSeenAt: 0 };
    const before = JSON.stringify({ info, cursor: ws.sessionCursors[sessionId], title: info.title });
    info.workspaceId = workspaceId;
    if (title) info.title = title;
    info.title = info.title || '未命名会话';
    info.lastSeenAt = Date.now();
    if (!Object.hasOwn(ws.sessionCursors, sessionId) && isNew) ws.sessionCursors[sessionId] = ws.seq;
    data.sessions[sessionId] = info;
    saveIfChanged(before);
    return info;
  }

  function setSessionTitle(sessionId, title) {
    if (!sessionId || !title) return;
    const info = data.sessions[sessionId];
    if (!info || info.title === title) return;
    info.title = title;
    write();
  }

  /** 持久化展示用标题缓存；只补空缺，不覆盖已经从实时会话或标题事件得到的名字。 */
  function cacheSessionTitles(entries) {
    let changed = false;
    for (const item of Array.isArray(entries) ? entries : []) {
      const id = String(item?.id || '');
      const title = String(item?.title || '');
      if (!id || !title) continue;
      const existing = data.sessions[id];
      if (existing) {
        if ((!existing.title || existing.title === '未命名会话') && existing.title !== title) { existing.title = title; changed = true; }
        continue;
      }
      data.sessions[id] = { id, workspaceId: String(item?.workspaceId || ''), title, lastSeenAt: 0 };
      changed = true;
    }
    if (changed) write();
    return changed;
  }

  function recordAccess(workspaceId, action, source, detail = '') {
    const ws = getWorkspace(workspaceId);
    if (!ws) return;
    ws.audit.push({ at: nowIso(), action, detail: shortText(detail, 140), source: { ...source } });
    if (ws.audit.length > MAX_AUDIT) ws.audit.splice(0, ws.audit.length - MAX_AUDIT);
  }

  function purgeDelivered(ws) {
    const cursors = Object.values(ws.sessionCursors).filter(Number.isFinite);
    const oldestUndelivered = cursors.length === 0 ? ws.seq : Math.min(...cursors);
    ws.pending = ws.pending.filter((entry) => entry.seq > oldestUndelivered);
    if (ws.pending.length > MAX_PENDING) ws.pending = ws.pending.slice(-MAX_PENDING);
  }

  function enqueueChange(ws, type, summary, source) {
    const seq = ++ws.seq;
    const at = nowIso();
    ws.pending.push({
      seq, at, type, summary, source: { sessionId: source.sessionId, title: source.title },
    });
    // A session never receives its own change; the actor already knows what it just wrote.
    if (Object.hasOwn(ws.sessionCursors, source.sessionId)) ws.sessionCursors[source.sessionId] = seq;
    purgeDelivered(ws);
  }

  function checkText(text, scope, kind) {
    const value = String(text ?? '').trim();
    if (!value) throw new MemoryError('EMPTY_TEXT', '记忆内容不能为空。', '用一句话写下结论。');
    const limit = scope === 'workspace' ? data.settings.workspaceMaxChars : data.settings.globalMaxChars;
    if (charsOf(value) > limit) {
      throw new MemoryError('TOO_LONG', `内容有 ${charsOf(value)} 字，超过当前上限 ${limit} 字。`,
        '请拆成一条只讲一件事的短句，或到“全局记忆”页的设置里提高上限。');
    }
    if (scope === 'workspace' && kind !== undefined && !WORKSPACE_KINDS.includes(kind)) {
      throw new MemoryError('INVALID_KIND', `未知的工作区记忆类型：${kind}。`, `可用类型：${WORKSPACE_KINDS.join('、')}。`);
    }
    return value;
  }

  function sourceOf(source) {
    return { sessionId: String(source?.sessionId || 'user'), title: String(source?.title || '主人') };
  }

  function findList(scope, workspaceId) {
    if (scope === 'global_project') return { list: data.global.projects, scope };
    if (scope === 'global_impression') return { list: data.global.impressions, scope };
    if (scope === 'workspace') {
      const ws = getWorkspace(workspaceId);
      if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。', '先到“全局记忆”页查看当前工作区，或不要传 workspace_id。');
      return { list: ws.memories, scope, ws };
    }
    throw new MemoryError('INVALID_SCOPE', `未知的记忆范围：${scope}。`, '可用范围：global_project、global_impression、workspace。');
  }

  function saveEntry({ scope, workspaceId, id, kind, text, source }) {
    const actor = sourceOf(source);
    const target = findList(scope, workspaceId);
    const value = checkText(text, scope, kind);
    if (id) {
      const found = target.list.find((entry) => entry.id === id);
      if (!found) throw new MemoryError('NOT_FOUND', `记忆 ${id} 不存在。`, '先调用 global_memory_list 查最新 ID，不要重复重试同一个 ID。');
      found.text = value;
      if (scope === 'workspace' && kind !== undefined) found.kind = kind;
      found.updatedAt = nowIso(); found.source = actor;
      if (target.ws) enqueueChange(target.ws, 'memory_updated', `更新${KIND_LABELS[found.kind]}：${shortText(value)}`, actor);
      write();
      return { ...found };
    }
    const entry = {
      id: newId('mem'), kind: scope === 'workspace' ? (kind || 'note') : (scope === 'global_project' ? 'project' : 'impression'),
      text: value, createdAt: nowIso(), updatedAt: nowIso(), source: actor,
    };
    target.list.push(entry);
    if (target.ws) enqueueChange(target.ws, 'memory_added', `新增${KIND_LABELS[entry.kind]}：${shortText(value)}`, actor);
    write();
    return { ...entry };
  }

  function removeEntry({ scope, workspaceId, id, source }) {
    const actor = sourceOf(source);
    const target = findList(scope, workspaceId);
    const index = target.list.findIndex((entry) => entry.id === id);
    if (index < 0) throw new MemoryError('NOT_FOUND', `记忆 ${id} 不存在。`, '先调用 global_memory_list 查最新 ID；不要重复删除。');
    const [removed] = target.list.splice(index, 1);
    if (target.ws) enqueueChange(target.ws, 'memory_removed', `移除${KIND_LABELS[removed.kind]}：${shortText(removed.text)}`, actor);
    write();
    return { ...removed };
  }

  function normalizeApprovers(approvers) {
    const out = [];
    for (const item of Array.isArray(approvers) ? approvers : []) {
      const sessionId = String(typeof item === 'string' ? item : item?.sessionId || '').trim();
      if (!sessionId) continue;
      const title = String(item?.title || data.sessions[sessionId]?.title || sessionId);
      out.push({ sessionId, title });
    }
    return out.filter((item, index) => out.findIndex((x) => x.sessionId === item.sessionId) === index);
  }

  function stageAction({ workspaceId, action, stageId, title, note, approvers, done, source }) {
    const actor = sourceOf(source);
    const ws = getWorkspace(workspaceId);
    if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。', '先调用 global_memory_list 查看工作区。');
    if (action === 'add') {
      const cleanTitle = String(title ?? '').trim();
      if (!cleanTitle) throw new MemoryError('EMPTY_TITLE', '阶段标题不能为空。');
      const stage = {
        id: newId('stage'), title: cleanTitle, note: String(note ?? '').trim(), status: 'open',
        approvers: normalizeApprovers(approvers), createdAt: nowIso(), updatedAt: nowIso(), createdBy: actor,
      };
      ws.stages.push(stage);
      enqueueChange(ws, 'stage_added', `新增阶段「${cleanTitle}」`, actor);
      write();
      return { ...stage };
    }
    const stage = ws.stages.find((item) => item.id === stageId);
    if (!stage) throw new MemoryError('NOT_FOUND', `阶段 ${stageId || ''} 不存在。`, '先调用 global_memory_list 查看当前阶段与 ID；不要重复重试。');
    if (action === 'update') {
      if (title !== undefined) {
        const cleanTitle = String(title).trim();
        if (!cleanTitle) throw new MemoryError('EMPTY_TITLE', '阶段标题不能为空。');
        stage.title = cleanTitle;
      }
      if (note !== undefined) stage.note = String(note).trim();
      if (approvers !== undefined) stage.approvers = normalizeApprovers(approvers);
      stage.updatedAt = nowIso();
      enqueueChange(ws, 'stage_updated', `更新阶段「${stage.title}」`, actor);
      write();
      return { ...stage };
    }
    if (action === 'remove') {
      ws.stages = ws.stages.filter((item) => item.id !== stage.id);
      enqueueChange(ws, 'stage_removed', `移除阶段「${stage.title}」`, actor);
      write();
      return { ...stage };
    }
    if (action === 'check' || action === 'uncheck') {
      const nextDone = action === 'check';
      if (done !== undefined && Boolean(done) !== nextDone) throw new MemoryError('INVALID_ACTION', 'done 与 action 不一致。');
      if (stage.status === (nextDone ? 'done' : 'open')) return { ...stage };
      stage.status = nextDone ? 'done' : 'open';
      stage.updatedAt = nowIso();
      if (nextDone) { stage.doneAt = nowIso(); stage.doneBy = actor; }
      else { delete stage.doneAt; delete stage.doneBy; }
      enqueueChange(ws, nextDone ? 'stage_done' : 'stage_reopened', `${nextDone ? '完成' : '重新打开'}阶段「${stage.title}」`, actor);
      write();
      return { ...stage };
    }
    throw new MemoryError('INVALID_ACTION', `未知的阶段操作：${action}。`, '可用操作：add、update、remove、check、uncheck。');
  }

  function updateSettings(patch) {
    const next = { ...data.settings };
    for (const key of ['globalMaxChars', 'workspaceMaxChars']) {
      if (patch[key] === undefined) continue;
      const value = Number(patch[key]);
      const lo = 20, hi = key === 'globalMaxChars' ? 2000 : 10000;
      if (!Number.isInteger(value) || value < lo || value > hi) {
        throw new MemoryError('INVALID_SETTING', `${key} 需为 ${lo}–${hi} 的整数。`);
      }
      next[key] = value;
    }
    if (patch.compactionRemindRatio !== undefined) {
      const value = Number(patch.compactionRemindRatio);
      if (!Number.isFinite(value) || value < 0.3 || value > 0.95) {
        throw new MemoryError('INVALID_SETTING', '压缩提醒阈值需在 0.30–0.95 之间。');
      }
      next.compactionRemindRatio = Math.round(value * 100) / 100;
    }
    data.settings = next; write(); return { ...next };
  }

  function setWorkspaceEnabled(workspaceId, enabled) {
    const ws = getWorkspace(workspaceId);
    if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。');
    ws.enabled = Boolean(enabled); write(); return { ...ws };
  }

  function setPermissions(workspaceId, patch) {
    const ws = getWorkspace(workspaceId);
    if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。');
    for (const key of ['readGlobal', 'writeGlobal', 'readOthers', 'writeOthers']) {
      if (patch[key] !== undefined) ws.permissions[key] = Boolean(patch[key]);
    }
    write(); return { ...ws };
  }

  function pendingFor(workspaceId, sessionId) {
    const ws = getWorkspace(workspaceId);
    if (!ws) return [];
    const cursor = Object.hasOwn(ws.sessionCursors, sessionId) ? ws.sessionCursors[sessionId] : ws.seq;
    return ws.pending.filter((entry) => entry.seq > cursor).sort((a, b) => a.seq - b.seq);
  }

  function markDelivered(workspaceId, sessionId) {
    const ws = getWorkspace(workspaceId);
    if (!ws || !sessionId || sessionId === 'user') return;
    ws.sessionCursors[sessionId] = ws.seq;
    purgeDelivered(ws); write();
  }

  function sessionState(sessionId) { return data.sessions[sessionId]; }
  function setNeedsBrief(sessionId, value, reason = 'compact') {
    const info = data.sessions[sessionId]; if (!info) return;
    const nextReason = reason === 'new' ? 'new' : 'compact';
    if (info.needsBrief === value && (!value || info.briefReason === nextReason)) return;
    info.needsBrief = value;
    if (value) info.briefReason = nextReason; else delete info.briefReason;
    write();
  }
  /** 简报已注入：清除待注入标记和原因，避免下一轮重复注入。 */
  function consumeBrief(sessionId) { setNeedsBrief(sessionId, false); }
  function setThresholdPending(sessionId, value) {
    const info = data.sessions[sessionId]; if (!info) return;
    if (info.thresholdPending === value) return; info.thresholdPending = value; write();
  }
  function afterCompaction(sessionId) {
    const info = data.sessions[sessionId]; if (!info) return;
    info.needsBrief = true; info.briefReason = 'compact';
    info.thresholdPending = false; info.thresholdReminded = false; write();
  }
  function markThresholdReminded(sessionId) {
    const info = data.sessions[sessionId]; if (!info || info.thresholdReminded) return;
    info.thresholdReminded = true; write();
  }
  function sessionContextWindow(sessionId, contextWindow) {
    const info = data.sessions[sessionId]; if (!info) return;
    info.contextWindow = contextWindow; // in-memory-ish; persisted to survive a short restart
  }

  function forgetSession(sessionId) {
    const id = String(sessionId || '');
    if (!id || !Object.hasOwn(data.sessions, id)) return false;
    delete data.sessions[id];
    for (const ws of Object.values(data.workspaces)) if (ws && ws.sessionCursors && Object.hasOwn(ws.sessionCursors, id)) delete ws.sessionCursors[id];
    write();
    return true;
  }

  return {
    get data() { return data; }, file,
    ensureWorkspace, getWorkspace, ensureSession, setSessionTitle, cacheSessionTitles, recordAccess,
    saveEntry, removeEntry, stageAction, updateSettings, setWorkspaceEnabled, setPermissions,
    pendingFor, markDelivered, sessionState, setNeedsBrief, consumeBrief, setThresholdPending,
    afterCompaction, markThresholdReminded, sessionContextWindow, write, forgetSession,
  };
}
