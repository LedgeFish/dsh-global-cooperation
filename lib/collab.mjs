/**
 * 全局协作 · P1 数据层（collab.json）
 *
 * 协议依据：全局协作协议冻结稿 v1.0（2026-12-26 评审通过）。
 * P1 只做数据与纯策略：不注册 Host 服务、不做 pre-step 注入、followup 唤醒、
 * 确认卡、HTTP 路由或页面（这些是 P2/P3）。同一进程内只有一个 store 实例，
 * 每次变更先写临时文件再 rename；损坏文件只备份并抛 STORE_DAMAGED，绝不用空数据覆盖。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const COLLAB_PERMISSION_FIELDS = Object.freeze({
  sameWorkspace: true,
  crossWorkspace: false,
  idleWake: true,
  confirmIrreversible: true,
});
export const COLLAB_PERMISSION_KEYS = Object.freeze(Object.keys(COLLAB_PERMISSION_FIELDS));

export const COLLAB_STATUSES = Object.freeze([
  'pending_confirm', 'confirm_timeout', 'pending', 'delivered', 'in_progress',
  'waiting', 'completed', 'failed', 'cancelled', 'expired',
]);
export const COLLAB_TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled', 'expired']);
export const GRANT_ACTIONS = Object.freeze(['accept', 'progress', 'clarify', 'result', 'fail', 'answer']);
export const TARGET_REPLY_ACTIONS = Object.freeze(['accept', 'progress', 'clarify', 'result', 'fail']);
export const DELIVERABLE_TYPES = Object.freeze(['path', 'branch', 'url', 'note']);

export const COLLAB_ERROR_CODES = Object.freeze([
  'SELF_TARGET', 'TARGET_NOT_FOUND', 'TARGET_NOT_ELIGIBLE', 'SAME_WORKSPACE_DISABLED', 'SENDER_NOT_ELIGIBLE',
  'NOT_PARTICIPANT', 'OWNER_QUOTE_REQUIRED', 'OWNER_QUOTE_INVALID', 'TARGET_AMBIGUOUS',
  'INVALID_INPUT', 'NOT_FOUND', 'STATE_CONFLICT', 'GRANT_DENIED', 'GRANT_REVOKED',
  'RE_DELEGATION_BLOCKED', 'LIMIT_EXCEEDED', 'RATE_LIMITED', 'TARGET_ARCHIVED', 'STORE_DAMAGED',
]);

/**
 * TTL 建议初值（评审 §4.2：§5.1 的 30min/15min/30min 未冻结，待确认）。
 *
 * 默认 idleWake=true（2026-12-27 P4 收口产品要求）时目标会被主动唤醒，用短 TTL；
 * 若主人手动关闭 idleWake（false）则只等自然轮次，不能用短 TTL 把未看见的请求判过期。因此仍按“等待方是否会被空闲唤醒”分两档：
 *   - idleWake=true（会被主动唤醒）：用 pendingTtlMs / waitingTtlMs 短档；
 *   - idleWake=false（只等自然轮次）：用 pendingIdleTtlMs / waitingIdleTtlMs 长档（7 天）。
 * delivered / in_progress 都是已被看见、正在处理的状态，用固定档。
 * 这些只是待确认的建议初值；代码读 settings 里保存的值。
 */
export const COLLAB_DEFAULTS = Object.freeze({
  confirmPromptMs: 10 * 60 * 1000,
  confirmRetentionMs: 24 * 60 * 60 * 1000,
  pendingTtlMs: 2 * 60 * 60 * 1000,
  pendingIdleTtlMs: 7 * 24 * 60 * 60 * 1000,
  deliveredTtlMs: 60 * 60 * 1000,
  inProgressTtlMs: 24 * 60 * 60 * 1000,
  waitingTtlMs: 2 * 60 * 60 * 1000,
  waitingIdleTtlMs: 7 * 24 * 60 * 60 * 1000,
  wakeCooldownMs: 30 * 1000,
  maxWakeAttempts: 3,
  terminalRetentionMs: 30 * 24 * 60 * 60 * 1000,
  maxTerminalThreads: 500,
  titleMax: 120,
  briefMax: 4000,
  acceptanceMaxItems: 8,
  acceptanceItemMax: 200,
  quoteMax: 2000,
  replyTextMax: 4000,
  deliverablesMax: 12,
  deliverableRefMax: 1000,
  maxClarifications: 3,
  maxRepliesPerThread: 50,
});

export class CollabError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CollabError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) { throw new CollabError(code, message, details); }
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function iso(ms) { return new Date(ms).toISOString(); }
function chars(text) { return Array.from(String(text ?? '')).length; }
function snap(value) { return value === undefined ? undefined : structuredClone(value); }
function summarize(text, max = 120) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const list = Array.from(flat);
  return list.length <= max ? list.join('') : list.slice(0, max - 1).join('') + '…';
}

/** 目标白名单：只有 origin 缺省（undefined/null）的普通主会话，普通 fork 也一样。 */
export function eligibleMain(header) { return header?.origin == null; }

/** 短 ID（协议 §1 + §12）：去掉开头的 session- 前缀后取前 8 位；无该前缀取原串前 8 位。 */
export function shortSessionId(sessionId) {
  const id = String(sessionId ?? '');
  return (id.startsWith('session-') ? id.slice(8) : id).slice(0, 8);
}

/** 展示格式：[会话标题 · 短ID] @ 工作区「工作区标题」。只用于快照/展示，不用于路由或权限。 */
export function collabLabel(party) {
  const title = String(party?.title ?? '').trim() || '未命名会话';
  const short = shortSessionId(party?.sessionId);
  const workspaceTitle = String(party?.workspaceTitle ?? '').trim() || '未命名工作区';
  return '[' + title + ' · ' + short + '] @ 工作区「' + workspaceTitle + '」';
}

/** 缺失的权限字段按常量补齐，已有布尔值不动。 */
export function normalizePermissions(raw) {
  const out = {};
  for (const key of COLLAB_PERMISSION_KEYS) {
    out[key] = typeof raw?.[key] === 'boolean' ? raw[key] : COLLAB_PERMISSION_FIELDS[key];
  }
  return out;
}

/**
 * 主人原话一次性授权的纯校验（协议 §3.2）。不抛错，失败用 basis 原因码返回，
 * 由调用方生成 pending_confirm 线程（绝不丢任务）。
 *
 * @param {object} args
 * @param {string} args.ownerQuote 模型摘的主人原话
 * @param {{text:string, seq:number, turnStartSeq:number}|null|undefined} args.ownerTurn
 *        当前会话最近一条 source.kind=user 的 user/message 与最近 turn/start.seq
 * @param {{sessionId:string, title?:string}} args.target
 * @param {{sessionId:string, title?:string}[]} [args.candidates] 全部登记候选会话（判标题/短 ID 是否唯一）
 * @param {number[]} [args.usedOwnerSeqs] 已被 user_explicit 线程消费的 ownerMessageSeq
 */
export function checkOwnerQuote(args = {}) {
  const quote = String(args.ownerQuote ?? '').trim();
  if (!quote) return { ok: false, basis: 'OWNER_QUOTE_REQUIRED', reason: '主人原话引用为空，转为待确认。' };
  if (chars(quote) < 2) return { ok: false, basis: 'OWNER_QUOTE_INVALID', reason: '主人原话引用少于 2 个字。' };
  const turn = args.ownerTurn;
  if (!turn || typeof turn.text !== 'string' || !turn.text) {
    return { ok: false, basis: 'OWNER_QUOTE_INVALID', reason: '当前没有可核验的主人消息。' };
  }
  const ownerSeq = Number(turn.seq);
  const turnStartSeq = Number(turn.turnStartSeq);
  if (!Number.isFinite(ownerSeq) || !Number.isFinite(turnStartSeq) || ownerSeq <= turnStartSeq) {
    return { ok: false, basis: 'OWNER_QUOTE_INVALID', reason: '最近一条主人消息不在当前轮次（seq 不晚于 turn/start）。' };
  }
  if (!turn.text.includes(quote)) {
    return { ok: false, basis: 'OWNER_QUOTE_INVALID', reason: '引用不是当前主人消息的逐字子串。' };
  }
  const used = Array.isArray(args.usedOwnerSeqs) ? args.usedOwnerSeqs.map(Number) : [];
  if (used.includes(ownerSeq)) {
    return { ok: false, basis: 'OWNER_QUOTE_INVALID', reason: '本轮主人原话已经被另一条 user_explicit 请求消费。' };
  }

  const target = args.target || {};
  const targetId = String(target.sessionId ?? '');
  const targetTitle = String(target.title ?? '').trim();
  const candidates = (Array.isArray(args.candidates) && args.candidates.length > 0
    ? args.candidates
    : [{ sessionId: targetId, title: targetTitle }]);
  let mention = null;
  if (targetId && quote.includes(targetId)) {
    mention = 'sessionId';
  } else {
    const short = shortSessionId(targetId);
    if (short && quote.includes(short)) {
      const hits = candidates.filter((c) => shortSessionId(c.sessionId) === short);
      if (hits.length > 1) return { ok: false, basis: 'TARGET_AMBIGUOUS', reason: '短 ID 匹配多个候选会话。' };
      mention = 'shortId';
    } else if (targetTitle && quote.includes(targetTitle)) {
      const hits = candidates.filter((c) => String(c.title ?? '').trim() === targetTitle);
      if (hits.length > 1) return { ok: false, basis: 'TARGET_AMBIGUOUS', reason: '目标标题不唯一，不能算点名。' };
      mention = 'title';
    }
  }
  if (!mention) return { ok: false, basis: 'TARGET_AMBIGUOUS', reason: '主人原话没有点名目标（sessionId / 8 位短 ID / 唯一标题）。' };
  return { ok: true, targetMention: mention, ownerQuote: quote, ownerMessageSeq: ownerSeq };
}

export function isTerminal(status) { return COLLAB_TERMINAL_STATUSES.includes(status); }

/**
 * P2 定时器骨架：每隔 intervalMs 调一次数据层 sweep()（P1 不接 Host，也不在模块内自动起定时器）。
 * 返回 stop()。定时器 unref，不阻止进程退出。
 */
export function createCollabSweeper(store, intervalMs = 30 * 1000) {
  const timer = setInterval(() => { try { store.sweep(); } catch { /* P2 负责记录日志 */ } }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return () => clearInterval(timer);
}

function freshData(now) {
  return {
    version: 1,
    updatedAt: iso(now),
    nextSeq: 0,
    nextThreadNo: 1,
    nextGrantNo: 1,
    settings: { ...COLLAB_DEFAULTS },
    workspaces: {},
    threads: {},
    grants: {},
    inboxes: {},
    waitCancelled: {},
    migrations: { idleWakeDefaultOn: false },
  };
}

function toPositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function normalizeData(raw, now) {
  const data = freshData(now);
  data.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : iso(now);
  if (isPlainObject(raw.migrations)) {
    for (const [key, value] of Object.entries(raw.migrations)) if (typeof value === 'boolean') data.migrations[key] = value;
  }
  data.nextSeq = toPositiveInt(raw.nextSeq, 0);
  data.nextThreadNo = Math.max(1, toPositiveInt(raw.nextThreadNo, 1));
  data.nextGrantNo = Math.max(1, toPositiveInt(raw.nextGrantNo, 1));
  if (isPlainObject(raw.settings)) {
    for (const key of Object.keys(COLLAB_DEFAULTS)) {
      const value = Number(raw.settings[key]);
      if (Number.isInteger(value) && value > 0) data.settings[key] = value;
    }
  }
  if (isPlainObject(raw.workspaces)) {
    for (const [id, row] of Object.entries(raw.workspaces)) {
      data.workspaces[id] = { ...normalizePermissions(row), updatedAt: typeof row?.updatedAt === 'string' ? row.updatedAt : iso(now) };
    }
  }
  if (isPlainObject(raw.threads)) {
    for (const [id, row] of Object.entries(raw.threads)) {
      if (!isPlainObject(row)) continue;
      const thread = snap(row);
      if (!thread.threadId) thread.threadId = id;
      if (!Array.isArray(thread.events)) thread.events = [];
      if (!Array.isArray(thread.acceptance)) thread.acceptance = [];
      if (!isPlainObject(thread.delivery)) thread.delivery = { state: 'reserved', agentMessageId: null, attempts: 0, mode: null, lastError: null, enqueuedAt: null, deliveredAt: null };
      data.threads[thread.threadId] = thread;
    }
  }
  if (isPlainObject(raw.grants)) {
    for (const [id, row] of Object.entries(raw.grants)) if (isPlainObject(row)) data.grants[id] = snap(row);
  }
  if (isPlainObject(raw.inboxes)) {
    for (const [id, row] of Object.entries(raw.inboxes)) {
      data.inboxes[id] = {
        seenThroughSeq: toPositiveInt(row?.seenThroughSeq, 0),
        ackedSeqs: Array.isArray(row?.ackedSeqs) ? [...new Set(row.ackedSeqs.map(Number).filter(Number.isInteger))] : [],
      };
    }
  }
  if (isPlainObject(raw.waitCancelled)) {
    for (const [wid, group] of Object.entries(raw.waitCancelled)) {
      if (!isPlainObject(group)) continue;
      const items = Array.isArray(group.items) ? group.items.filter(isPlainObject).map((it) => snap(it)) : [];
      const cursors = {};
      if (isPlainObject(group.cursors)) for (const [sid, n] of Object.entries(group.cursors)) cursors[sid] = toPositiveInt(n, 0);
      data.waitCancelled[wid] = { nextSeq: toPositiveInt(group.nextSeq, 0), cursors, items };
      for (const it of items) data.waitCancelled[wid].nextSeq = Math.max(data.waitCancelled[wid].nextSeq, Number(it.seq) || 0);
    }
  }
  let maxEvent = 0;
  let maxThread = 0;
  let maxGrant = 0;
  for (const thread of Object.values(data.threads)) {
    for (const event of thread.events) maxEvent = Math.max(maxEvent, Number(event?.seq) || 0);
    const m = /^th_([0-9]+)$/.exec(String(thread.threadId));
    if (m) maxThread = Math.max(maxThread, Number(m[1]));
  }
  for (const id of Object.keys(data.grants)) {
    const m = /^grant_([0-9]+)$/.exec(String(id));
    if (m) maxGrant = Math.max(maxGrant, Number(m[1]));
  }
  data.nextSeq = Math.max(data.nextSeq, maxEvent);
  data.nextThreadNo = Math.max(data.nextThreadNo, maxThread + 1);
  data.nextGrantNo = Math.max(data.nextGrantNo, maxGrant + 1);
  return data;
}

function readState(file, now) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const raw = JSON.parse(text);
    if (!isPlainObject(raw) || raw.version !== 1) throw new Error('unsupported collab store');
    return normalizeData(raw, now);
  } catch {
    const backup = file + '.damaged-' + Date.now();
    try { fs.copyFileSync(file, backup); } catch { /* best effort：至少不覆盖原文件 */ }
    throw new CollabError('STORE_DAMAGED', 'collab.json 无法读取，已保留副本 ' + backup + '，不使用空数据覆盖。', { backup });
  }
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2);
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* ignore */ }
    throw error;
  }
}

/**
 * 建一个 collab 数据层 store。
 *
 * @param {object} options
 * @param {string} options.file collab.json 路径（与 memory.json 同目录，本模块不碰 memory.json）
 * @param {() => number|Date} [options.now] 可注入时钟（便于确定性调用）
 * @param {(sessionId:string) => object|null} [options.lookupSession]
 *        Host 提供的会话描述：{sessionId, workspaceId, title, workspaceTitle?, origin?, archived?}。
 *        不给时 createRequest 信任 from/to 里的字段（纯数据层用法）。
 * @param {() => object[]} [options.listSessions] 全部登记会话描述（标题/短 ID 歧义判定用）
 * @param {(sessionId:string) => object|null|Promise<object|null>} [options.readOwnerTurn]
 *        返回 {text, seq, turnStartSeq}（Host 从 sessionQuery 读；P2 接）
 */
export function createCollabStore(options = {}) {
  const file = String(options.file || '');
  if (!file) fail('INVALID_INPUT', 'createCollabStore 需要 file。');
  const now = () => {
    const value = typeof options.now === 'function' ? options.now() : Date.now();
    return typeof value === 'number' ? value : new Date(value).getTime();
  };
  const lookupSession = typeof options.lookupSession === 'function' ? options.lookupSession : null;
  const listSessions = typeof options.listSessions === 'function' ? options.listSessions : null;
  const readOwnerTurn = typeof options.readOwnerTurn === 'function' ? options.readOwnerTurn : null;

  let data = readState(file, now());
  if (!data) {
    data = freshData(now());
    writeAtomic(file, data);
  }
  {
    const boot = sweepInternal(now());
    if (boot.confirmTimeouts || boot.expired || boot.cleaned) persist();
  }

  let activeWaits = new Map(); // §13: in-memory only; waits cannot survive a restart
  let waitToken = 0;
  if (recoverOrphanedWaitingThreads(now())) persist();
  let queue = Promise.resolve();
  function serialize(task) {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  function persist() {
    data.updatedAt = iso(now());
    writeAtomic(file, data);
  }

  function getThread(threadIdOrRequestId) {
    const key = String(threadIdOrRequestId || '');
    const direct = data.threads[key];
    if (direct) return direct;
    return Object.values(data.threads).find((thread) => thread.requestId === key) || null;
  }

  function requireThread(id) {
    const thread = getThread(id);
    if (!thread) fail('NOT_FOUND', '协作线程不存在：' + String(id || ''));
    return thread;
  }

  function threadView(thread) {
    const grant = thread.replyGrantId ? data.grants[thread.replyGrantId] : null;
    return {
      ...snap(thread),
      replyGrant: grant ? {
        grantId: grant.grantId,
        actions: [...grant.actions],
        multipleReplies: grant.multipleReplies === true,
        expiresWithThread: grant.expiresWithThread === true,
        revokedAt: grant.revokedAt || null,
      } : null,
    };
  }

  function grantView(grant) { return grant ? snap(grant) : null; }

  function ensureWorkspacePermissions(workspaceId, atMs) {
    let row = data.workspaces[workspaceId];
    if (!row) { row = { ...normalizePermissions(null), updatedAt: iso(atMs) }; data.workspaces[workspaceId] = row; }
    for (const key of COLLAB_PERMISSION_KEYS) {
      if (typeof row[key] !== 'boolean') row[key] = COLLAB_PERMISSION_FIELDS[key];
    }
    return row;
  }

  /**
   * One-time product migration (P4 close-out): existing canonical workspace rows get idleWake=true once.
   * A persistent marker in collab.json ensures a later owner toggle back to false is never overwritten.
   * Only the idleWake field (and updatedAt) of the listed workspace rows is touched.
   */
  function migrateIdleWakeDefaultOn(workspaceIds) {
    if (data.migrations && data.migrations.idleWakeDefaultOn === true) return { migrated: false, changed: 0, marker: true };
    const ids = Array.isArray(workspaceIds) ? [...new Set(workspaceIds.map(String).filter(Boolean))] : [];
    if (!ids.length) return { migrated: false, changed: 0, marker: false };
    const atMs = now();
    let changed = 0;
    for (const id of ids) {
      const row = data.workspaces[id];
      if (!row) continue;
      if (row.idleWake !== true) { row.idleWake = true; row.updatedAt = iso(atMs); changed++; }
    }
    data.migrations = { ...(data.migrations || {}), idleWakeDefaultOn: true };
    persist();
    return { migrated: true, changed, marker: true };
  }

  function idleWakeOf(workspaceId) {
    return data.workspaces[workspaceId]?.idleWake === true;
  }

  function ttlFor(status, thread, atMs) {
    const s = data.settings;
    if (status === 'pending') return idleWakeOf(thread.to.workspaceId) ? s.pendingTtlMs : s.pendingIdleTtlMs;
    if (status === 'waiting') return idleWakeOf(thread.from.workspaceId) ? s.waitingTtlMs : s.waitingIdleTtlMs;
    if (status === 'delivered') return s.deliveredTtlMs;
    if (status === 'in_progress') return s.inProgressTtlMs;
    return null;
  }

  function nextExpiry(status, thread, atMs) {
    const ttl = ttlFor(status, thread, atMs);
    return ttl == null ? null : iso(atMs + ttl);
  }

  function pushEvent(thread, atMs, fields) {
    const seq = ++data.nextSeq;
    const event = { seq, ...fields, createdAt: iso(atMs) };
    thread.events.push(event);
    thread.updatedAt = iso(atMs);
    return event;
  }

  function makeGrant(thread, atMs) {
    const grantId = 'grant_' + data.nextGrantNo++;
    const grant = {
      grantId,
      threadId: thread.threadId,
      requestId: thread.requestId,
      fromSessionId: thread.from.sessionId,
      toSessionId: thread.to.sessionId,
      actions: [...GRANT_ACTIONS],
      multipleReplies: true,
      expiresWithThread: true,
      issuedAt: iso(atMs),
    };
    data.grants[grantId] = grant;
    thread.replyGrantId = grantId;
    return grant;
  }

  function revokeGrant(thread, reason, atMs) {
    const grant = thread.replyGrantId ? data.grants[thread.replyGrantId] : null;
    if (grant && !grant.revokedAt) { grant.revokedAt = iso(atMs); grant.revokeReason = reason; }
  }

  function notifyBoth(thread, atMs, fields) {
    pushEvent(thread, atMs, { ...fields, audienceSessionId: thread.from.sessionId, fromSessionId: thread.to.sessionId });
    pushEvent(thread, atMs, { ...fields, audienceSessionId: thread.to.sessionId, fromSessionId: thread.from.sessionId });
  }

  function expireThread(thread, atMs) {
    const old = thread.status;
    thread.status = 'expired';
    thread.terminalAt = iso(atMs);
    thread.updatedAt = iso(atMs);
    thread.expiresAt = null;
    revokeGrant(thread, 'expired', atMs);
    // pending_confirm / confirm_timeout 从未进目标收件箱：不写任何收件箱事件。
    if (old !== 'pending_confirm' && old !== 'confirm_timeout') {
      notifyBoth(thread, atMs, { type: 'status', kind: 'expired', summary: '协作请求已过期（' + old + '），不自动重试。' });
    }
    thread.status = 'expired';
    thread.terminalAt = iso(atMs);
  }

  function sweepInternal(atMs) {
    let confirmTimeouts = 0;
    let expired = 0;
    let cleaned = 0;
    const s = data.settings;
    for (const thread of Object.values(data.threads)) {
      if (!isTerminal(thread.status) && thread.status === 'pending_confirm' && thread.confirmPromptAt) {
        const promptAt = Date.parse(thread.confirmPromptAt);
        if (Number.isFinite(promptAt) && atMs >= promptAt) {
          thread.status = 'confirm_timeout';
          thread.updatedAt = iso(atMs);
          thread.expiresAt = iso(promptAt + s.confirmRetentionMs);
          confirmTimeouts++;
        }
      }
      // §13.1.5: a thread waiting for the recipient to become idle has its TTL clock paused.
      if (!isTerminal(thread.status) && thread.expiresAt && thread.delivery?.state !== 'waiting_idle') {
        const expiresAt = Date.parse(thread.expiresAt);
        if (Number.isFinite(expiresAt) && atMs >= expiresAt) { expireThread(thread, atMs); expired++; }
      }
    }
    const terminal = Object.values(data.threads)
      .filter((thread) => isTerminal(thread.status))
      .sort((a, b) => (Date.parse(a.terminalAt || a.updatedAt) || 0) - (Date.parse(b.terminalAt || b.updatedAt) || 0));
    const remaining = [];
    for (const thread of terminal) {
      const terminalAt = Date.parse(thread.terminalAt || thread.updatedAt) || 0;
      if (atMs - terminalAt >= s.terminalRetentionMs) {
        delete data.threads[thread.threadId];
        for (const [grantId, grant] of Object.entries(data.grants)) if (grant.threadId === thread.threadId) delete data.grants[grantId];
        cleaned++;
      } else remaining.push(thread);
    }
    while (remaining.length > s.maxTerminalThreads) {
      const oldest = remaining.shift();
      delete data.threads[oldest.threadId];
      for (const [grantId, grant] of Object.entries(data.grants)) if (grant.threadId === oldest.threadId) delete data.grants[grantId];
      cleaned++;
    }
    return { confirmTimeouts, expired, cleaned };
  }

  function ensureSwept() {
    const result = sweepInternal(now());
    if (result.confirmTimeouts || result.expired || result.cleaned) persist();
    return result;
  }

  function sweep() { return ensureSwept(); }

  function ensureInbox(sessionId) {
    let inbox = data.inboxes[sessionId];
    if (!inbox) { inbox = { seenThroughSeq: 0, ackedSeqs: [] }; data.inboxes[sessionId] = inbox; }
    return inbox;
  }

  function unreadCount(sessionId) {
    const inbox = data.inboxes[sessionId] || { seenThroughSeq: 0, ackedSeqs: [] };
    let n = 0;
    for (const thread of Object.values(data.threads)) {
      for (const event of thread.events) {
        if (event.audienceSessionId === sessionId && event.seq > inbox.seenThroughSeq && !inbox.ackedSeqs.includes(event.seq) && !event.withdrawnAt) n++;
      }
    }
    return n;
  }

  function inboxItems(sessionId) {
    const inbox = data.inboxes[sessionId] || { seenThroughSeq: 0, ackedSeqs: [] };
    const items = [];
    for (const thread of Object.values(data.threads)) {
      for (const event of thread.events) {
        if (event.audienceSessionId !== sessionId) continue;
        if (event.withdrawnAt) continue; // §13 abort: withdrawn request is not in the target inbox anymore
        if (event.seq <= inbox.seenThroughSeq || inbox.ackedSeqs.includes(event.seq)) continue;
        const fromParty = event.fromSessionId === thread.from.sessionId ? thread.from : thread.to;
        items.push({
          receiptId: thread.threadId + ':' + event.seq,
          seq: event.seq,
          threadId: thread.threadId,
          requestId: thread.requestId,
          kind: event.type,
          action: event.kind,
          status: thread.status,
          from: snap(fromParty),
          title: thread.title,
          summary: event.summary || '',
          createdAt: event.createdAt,
          unread: true,
        });
      }
    }
    items.sort((a, b) => a.seq - b.seq);
    return items;
  }

  function getInbox(sessionId, options2 = {}) {
    ensureSwept();
    const id = String(sessionId || '');
    if (!id) fail('INVALID_INPUT', 'getInbox 需要 sessionId。');
    const inbox = data.inboxes[id] || { seenThroughSeq: 0, ackedSeqs: [] };
    let items = inboxItems(id);
    if (options2.afterSeq !== undefined) {
      const after = Number(options2.afterSeq);
      if (!Number.isFinite(after)) fail('INVALID_INPUT', 'afterSeq 需为数字。');
      items = items.filter((item) => item.seq > after);
    }
    const unread = unreadCount(id);
    if (options2.limit !== undefined) {
      const limit = Number(options2.limit);
      if (!Number.isFinite(limit) || limit < 0) fail('INVALID_INPUT', 'limit 需为非负数字。');
      items = items.slice(0, Math.floor(limit));
    }
    return { sessionId: id, cursor: inbox.seenThroughSeq, unreadCount: unread, items };
  }

  function ackInbox(sessionId, input = {}) {
    ensureSwept();
    const id = String(sessionId || '');
    if (!id) fail('INVALID_INPUT', 'ackInbox 需要 sessionId。');
    const inbox = ensureInbox(id);
    let changed = false;
    const receiptIds = input.receiptIds === undefined ? [] : input.receiptIds;
    if (!Array.isArray(receiptIds)) fail('INVALID_INPUT', 'receiptIds 需为数组。');
    for (const raw of receiptIds) {
      const receiptId = String(raw || '');
      const cut = receiptId.lastIndexOf(':');
      if (cut <= 0) fail('INVALID_INPUT', 'receiptId 格式应为 threadId:seq。');
      const threadId = receiptId.slice(0, cut);
      const seq = Number(receiptId.slice(cut + 1));
      const thread = data.threads[threadId];
      const event = thread?.events.find((item) => item.seq === seq);
      if (!thread || !event || event.audienceSessionId !== id) fail('INVALID_INPUT', 'receiptId 不属于该会话：' + receiptId);
      if (!inbox.ackedSeqs.includes(seq)) { inbox.ackedSeqs.push(seq); changed = true; }
    }
    if (input.throughSeq !== undefined) {
      const through = Math.min(Number(input.throughSeq), data.nextSeq);
      if (!Number.isFinite(through) || through < 0) fail('INVALID_INPUT', 'throughSeq 需为非负数字。');
      if (through > inbox.seenThroughSeq) { inbox.seenThroughSeq = Math.floor(through); changed = true; }
    }
    const kept = inbox.ackedSeqs.filter((seq) => seq > inbox.seenThroughSeq);
    if (kept.length !== inbox.ackedSeqs.length) { inbox.ackedSeqs = kept; changed = true; }
    if (changed) persist();
    return { sessionId: id, cursor: inbox.seenThroughSeq, unreadCount: unreadCount(id) };
  }

  function getPermissions(workspaceId) {
    const id = String(workspaceId || '');
    if (!id) fail('INVALID_INPUT', 'workspaceId 不能为空。');
    if (!data.workspaces[id]) { ensureWorkspacePermissions(id, now()); persist(); }
    return { ...normalizePermissions(data.workspaces[id]), updatedAt: data.workspaces[id].updatedAt };
  }

  function setPermissions(workspaceId, patch = {}) {
    ensureSwept();
    const id = String(workspaceId || '');
    if (!id) fail('INVALID_INPUT', 'workspaceId 不能为空。');
    if (!isPlainObject(patch)) fail('INVALID_INPUT', '权限 patch 需为对象。');
    for (const key of Object.keys(patch)) {
      if (!COLLAB_PERMISSION_KEYS.includes(key)) fail('INVALID_INPUT', '不支持的协作权限字段：' + key);
      if (typeof patch[key] !== 'boolean') fail('INVALID_INPUT', '权限 ' + key + ' 需为布尔值。');
    }
    const row = ensureWorkspacePermissions(id, now());
    let changed = false;
    for (const key of COLLAB_PERMISSION_KEYS) {
      if (patch[key] !== undefined && row[key] !== patch[key]) { row[key] = patch[key]; changed = true; }
    }
    if (changed) { row.updatedAt = iso(now()); persist(); }
    return getPermissions(id);
  }

  function getSettings() { return { ...data.settings }; }

  function updateSettings(patch = {}) {
    ensureSwept();
    if (!isPlainObject(patch)) fail('INVALID_INPUT', 'settings patch 需为对象。');
    for (const key of Object.keys(patch)) {
      if (!Object.hasOwn(COLLAB_DEFAULTS, key)) fail('INVALID_INPUT', '未知设置项：' + key);
      const value = Number(patch[key]);
      if (!Number.isInteger(value) || value <= 0) fail('INVALID_INPUT', '设置 ' + key + ' 需为正整数。');
    }
    data.settings = { ...data.settings, ...patch };
    persist();
    return getSettings();
  }

  function findThreadForSend(fromSessionId, idempotencyKey) {
    return Object.values(data.threads).find((thread) => thread.from.sessionId === fromSessionId && thread.idempotencyKey === idempotencyKey) || null;
  }

  function hasActiveInbound(sessionId) {
    return Object.values(data.threads).some((thread) => thread.to.sessionId === sessionId
      && ['pending', 'delivered', 'in_progress', 'waiting'].includes(thread.status));
  }

  function partyFrom(sessionId, hint, desc) {
    const workspaceId = String(desc?.workspaceId ?? hint?.workspaceId ?? '');
    if (!workspaceId) fail('INVALID_INPUT', '参与者缺少 workspaceId：' + sessionId);
    return {
      workspaceId,
      sessionId,
      labelAtSend: String(hint?.labelAtSend || '').trim() || collabLabel({
        title: desc?.title, sessionId, workspaceTitle: desc?.workspaceTitle,
      }),
    };
  }

  function descriptor(sessionId, hint) {
    if (lookupSession) {
      const desc = lookupSession(sessionId);
      return desc || null;
    }
    if (!hint) return null;
    return { ...hint, sessionId, origin: hint.origin ?? null, archived: hint.archived === true };
  }

  function createGrantAndRequestEvent(thread, atMs) {
    if (!thread.replyGrantId) makeGrant(thread, atMs);
    pushEvent(thread, atMs, {
      type: 'request', kind: 'request', audienceSessionId: thread.to.sessionId, fromSessionId: thread.from.sessionId,
      summary: thread.title, text: thread.brief,
    });
    thread.expiresAt = nextExpiry('pending', thread, atMs);
  }

  function createRequestInner(input) {
    ensureSwept();
    const atMs = now();
    const fromHint = input?.from || {};
    const toHint = input?.to || {};
    const fromId = String(fromHint.sessionId || '');
    const toId = String(toHint.sessionId || '');
    const idempotencyKey = String(input?.idempotencyKey || '').trim();
    if (!fromId || !toId) fail('INVALID_INPUT', 'from.sessionId 与 to.sessionId 必填。');
    if (!idempotencyKey) fail('INVALID_INPUT', 'idempotencyKey 必填。');
    if (chars(idempotencyKey) > 200) fail('LIMIT_EXCEEDED', 'idempotencyKey 过长。');

    const existing = findThreadForSend(fromId, idempotencyKey);
    if (existing) return threadView(existing);

    if (fromId === toId) fail('SELF_TARGET', '不能向自己的会话发协作请求。');

    const fromDesc = descriptor(fromId, fromHint);
    const toDesc = descriptor(toId, toHint);
    if (lookupSession) {
      if (!fromDesc) fail('NOT_FOUND', '发送方会话不存在：' + fromId);
      if (!eligibleMain({ origin: fromDesc.origin })) fail('SENDER_NOT_ELIGIBLE', '发送方只能是 origin 缺省的普通主会话（含普通 fork）。');
      if (!toDesc) fail('TARGET_NOT_FOUND', '目标会话不存在：' + toId);
      if (!eligibleMain({ origin: toDesc.origin })) fail('TARGET_NOT_ELIGIBLE', '目标只能是 origin 缺省的普通主会话（含普通 fork）。');
      if (toDesc.archived === true) fail('TARGET_ARCHIVED', '目标会话已归档。');
      if (toHint.workspaceId && String(toHint.workspaceId) !== String(toDesc.workspaceId)) fail('TARGET_NOT_FOUND', '目标会话不在此工作区。');
    } else {
      if (!eligibleMain({ origin: fromDesc?.origin })) fail('SENDER_NOT_ELIGIBLE', '发送方只能是 origin 缺省的普通主会话（含普通 fork）。');
      if (toDesc?.archived === true) fail('TARGET_ARCHIVED', '目标会话已归档。');
      if (!eligibleMain({ origin: toDesc?.origin })) fail('TARGET_NOT_ELIGIBLE', '目标只能是 origin 缺省的普通主会话（含普通 fork）。');
    }

    if (hasActiveInbound(fromId)) fail('RE_DELEGATION_BLOCKED', '当前会话持有活动入站任务，不能转委托；请用 reply 澄清或回结果。');

    const from = partyFrom(fromId, fromHint, fromDesc);
    const to = partyFrom(toId, toHint, toDesc);
    const fromPerm = ensureWorkspacePermissions(from.workspaceId, atMs);

    const s = data.settings;
    const title = String(input.title ?? '').trim();
    if (!title) fail('INVALID_INPUT', 'title 不能为空。');
    if (chars(title) > s.titleMax) fail('LIMIT_EXCEEDED', 'title 超过上限 ' + s.titleMax + ' 字。');
    const brief = String(input.brief ?? '').trim();
    if (!brief) fail('INVALID_INPUT', 'brief 不能为空。');
    if (chars(brief) > s.briefMax) fail('LIMIT_EXCEEDED', 'brief 超过上限 ' + s.briefMax + ' 字。');
    const acceptance = [];
    if (input.acceptance !== undefined) {
      if (!Array.isArray(input.acceptance)) fail('INVALID_INPUT', 'acceptance 需为字符串数组。');
      if (input.acceptance.length > s.acceptanceMaxItems) fail('LIMIT_EXCEEDED', 'acceptance 超过 ' + s.acceptanceMaxItems + ' 项。');
      for (const item of input.acceptance) {
        if (typeof item !== 'string') fail('INVALID_INPUT', 'acceptance 项需为字符串。');
        const value = item.trim();
        if (!value) fail('INVALID_INPUT', 'acceptance 项不能为空。');
        if (chars(value) > s.acceptanceItemMax) fail('LIMIT_EXCEEDED', 'acceptance 单条超过 ' + s.acceptanceItemMax + ' 字。');
        acceptance.push(value);
      }
    }
    const rawQuote = input.ownerQuote == null ? '' : String(input.ownerQuote);
    if (chars(rawQuote) > s.quoteMax) fail('LIMIT_EXCEEDED', 'ownerQuote 超过上限 ' + s.quoteMax + ' 字。');

    return (async () => {
      let authorization;
      if (from.workspaceId === to.workspaceId) {
        if (fromPerm.sameWorkspace !== true) fail('SAME_WORKSPACE_DISABLED', '发送工作区已关闭同工作区协作。');
        authorization = { mode: 'same_workspace', basis: 'sender_same_workspace_switch' };
      } else if (fromPerm.crossWorkspace === true) {
        authorization = { mode: 'cross_workspace_standing', basis: 'sender_cross_workspace_switch' };
      } else {
        let turn = input.ownerTurn;
        let ownerReadError = '';
        if (readOwnerTurn) {
          try { turn = await readOwnerTurn(fromId); }
          catch (error) { turn = null; ownerReadError = String(error?.message || error).slice(0, 200); }
        }
        const candidateSource = listSessions ? listSessions() : null;
        const candidates = (candidateSource || [{ sessionId: toId, title: toDesc?.title || '' }])
          .filter((c) => eligibleMain({ origin: c.origin }));
        const usedOwnerSeqs = Object.values(data.threads)
          .filter((t) => t.from.sessionId === fromId && t.authorization?.mode === 'user_explicit')
          .map((t) => Number(t.authorization.ownerMessageSeq));
        const verdict = checkOwnerQuote({
          ownerQuote: rawQuote, ownerTurn: turn,
          target: { sessionId: toId, title: toDesc?.title || '' },
          candidates, usedOwnerSeqs,
        });
        if (verdict.ok) {
          authorization = {
            mode: 'user_explicit', basis: 'owner_quote_verified',
            ownerQuote: verdict.ownerQuote, ownerMessageSeq: verdict.ownerMessageSeq,
            targetMention: verdict.targetMention,
          };
        } else {
          authorization = {
            mode: 'user_confirm', basis: verdict.basis,
            basisDetail: ownerReadError ? verdict.reason + ' 会话日志读取失败：' + ownerReadError : verdict.reason,
            ...(rawQuote.trim() ? { ownerQuote: rawQuote.trim() } : {}),
          };
        }
      }

      const no = data.nextThreadNo++;
      const threadId = 'th_' + no;
      const requestId = 'req_' + no;
      const atIso = iso(atMs);
      const needsConfirm = authorization.mode === 'user_confirm';
      const thread = {
        threadId, requestId,
        status: needsConfirm ? 'pending_confirm' : 'pending',
        from, to, title, brief, acceptance,
        authorization,
        replyGrantId: null,
        hop: 1,
        delivery: { state: 'reserved', agentMessageId: null, attempts: 0, mode: null, lastError: null, enqueuedAt: null, deliveredAt: null },
        events: [],
        idempotencyKey,
        createdAt: atIso, updatedAt: atIso, deliveredAt: null, terminalAt: null,
        expiresAt: null, confirmPromptAt: null,
      };
      data.threads[threadId] = thread;
      if (needsConfirm) {
        thread.confirmPromptAt = iso(atMs + s.confirmPromptMs);
        thread.expiresAt = iso(atMs + s.confirmPromptMs + s.confirmRetentionMs);
      } else {
        createGrantAndRequestEvent(thread, atMs);
      }
      persist();
      return threadView(thread);
    })();
  }

  function createRequest(input) { return serialize(() => createRequestInner(input)); }

  function getRequest(id) { ensureSwept(); const thread = getThread(id); return thread ? threadView(thread) : null; }
  function getGrant(grantId) { ensureSwept(); return grantView(data.grants[String(grantId || '')]); }

  function listRequests(filter = {}) {
    ensureSwept();
    let list = Object.values(data.threads);
    if (filter.status) list = list.filter((thread) => thread.status === filter.status);
    if (filter.workspaceId) list = list.filter((thread) => thread.from.workspaceId === filter.workspaceId || thread.to.workspaceId === filter.workspaceId);
    if (filter.sessionId) list = list.filter((thread) => thread.from.sessionId === filter.sessionId || thread.to.sessionId === filter.sessionId);
    list = [...list].sort((a, b) => (Date.parse(b.createdAt) - Date.parse(a.createdAt)) || String(b.threadId).localeCompare(String(a.threadId)));
    if (filter.limit !== undefined) list = list.slice(0, Math.max(0, Math.floor(Number(filter.limit) || 0)));
    return list.map(threadView);
  }

  function listPendingConfirmations(workspaceId) {
    ensureSwept();
    let list = Object.values(data.threads)
      .filter((thread) => thread.status === 'pending_confirm' || thread.status === 'confirm_timeout');
    if (workspaceId) list = list.filter((thread) => thread.from.workspaceId === workspaceId);
    list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return list.map(threadView);
  }

  function confirmPending(requestId, actor = {}) {
    ensureSwept();
    const thread = requireThread(requestId);
    if (thread.status !== 'pending_confirm' && thread.status !== 'confirm_timeout') {
      fail('STATE_CONFLICT', '只有 pending_confirm / confirm_timeout 可以确认，当前状态：' + thread.status);
    }
    const atMs = now();
    const atIso = iso(atMs);
    if (lookupSession) {
      const desc = lookupSession(thread.to.sessionId);
      if (!desc) { failThreadTerminal(thread, atMs, 'TARGET_REMOVED'); return threadView(thread); }
      if (desc.archived === true) { failThreadTerminal(thread, atMs, 'TARGET_ARCHIVED'); return threadView(thread); }
      if (!eligibleMain({ origin: desc.origin })) { failThreadTerminal(thread, atMs, 'TARGET_NOT_ELIGIBLE'); return threadView(thread); }
    }
    thread.status = 'pending';
    thread.authorization = {
      ...thread.authorization,
      confirmedAt: atIso,
      confirmedVia: String(actor?.via || 'service'),
      confirmedBy: String(actor?.actor || actor?.by || 'owner'),
    };
    thread.updatedAt = atIso;
    createGrantAndRequestEvent(thread, atMs);
    persist();
    return threadView(thread);
  }

  function failThreadTerminal(thread, atMs, reason) {
    thread.status = 'failed';
    thread.terminalAt = iso(atMs);
    thread.updatedAt = iso(atMs);
    thread.expiresAt = null;
    thread.failureReason = reason;
    revokeGrant(thread, 'failed', atMs);
    pushEvent(thread, atMs, {
      type: 'status', kind: 'failed', audienceSessionId: thread.from.sessionId, fromSessionId: thread.to.sessionId,
      summary: '目标会话不可用：' + reason,
    });
    persist();
  }

  function rejectPending(requestId, actor = {}) {
    ensureSwept();
    const thread = requireThread(requestId);
    if (thread.status !== 'pending_confirm' && thread.status !== 'confirm_timeout') {
      fail('STATE_CONFLICT', '只有 pending_confirm / confirm_timeout 可以拒绝，当前状态：' + thread.status);
    }
    const atMs = now();
    thread.status = 'cancelled';
    thread.terminalAt = iso(atMs);
    thread.updatedAt = iso(atMs);
    thread.expiresAt = null;
    thread.cancelledBy = String(actor?.actor || 'owner');
    thread.cancelReason = 'owner_rejected';
    persist();
    return threadView(thread);
  }

  function beginDelivery(threadId, meta = {}) {
    ensureSwept();
    const thread = requireThread(threadId);
    if (thread.status !== 'pending') fail('STATE_CONFLICT', '只有 pending 可以发起投递，当前状态：' + thread.status);
    const atMs = now();
    const mode = meta.mode === 'pre-step' ? 'pre-step' : 'followup';
    const delivery = thread.delivery || {};
    thread.delivery = {
      ...delivery,
      state: mode === 'pre-step' ? 'queued' : 'enqueued',
      mode,
      agentMessageId: meta.agentMessageId ?? delivery.agentMessageId ?? null,
      attempts: (Number(delivery.attempts) || 0) + 1,
      lastError: null,
      enqueuedAt: iso(atMs),
    };
    thread.updatedAt = iso(atMs);
    thread.expiresAt = nextExpiry('pending', thread, atMs); // fresh pending window after an idle wait
    persist();
    return threadView(thread);
  }

  function markDelivered(threadId, meta = {}) {
    ensureSwept();
    const thread = requireThread(threadId);
    if (thread.status === 'delivered') return threadView(thread);
    if (thread.status !== 'pending') fail('STATE_CONFLICT', '只有 pending 可以标记 delivered，当前状态：' + thread.status);
    const atMs = now();
    const atIso = iso(atMs);
    thread.status = 'delivered';
    thread.deliveredAt = atIso;
    thread.updatedAt = atIso;
    thread.delivery = {
      ...thread.delivery,
      state: 'injected',
      deliveredAt: atIso,
      agentMessageId: meta.agentMessageId ?? thread.delivery?.agentMessageId ?? null,
    };
    thread.expiresAt = nextExpiry('delivered', thread, atMs);
    pushEvent(thread, atMs, {
      type: 'status', kind: 'delivered', audienceSessionId: thread.from.sessionId, fromSessionId: thread.to.sessionId,
      summary: '目标会话已取到请求。',
    });
    persist();
    return threadView(thread);
  }

  // D1: durable delivery record for pre-step reply notifications (not only request envelopes).
  function replyEventBySeq(thread, seq) {
    const event = thread.events.find((e) => e.type === 'reply' && e.seq === Number(seq));
    if (!event) fail('NOT_FOUND', '回复事件不存在。');
    return event;
  }

  function beginReplyDelivery(threadId, seq, meta = {}) {
    const thread = requireThread(threadId);
    const event = replyEventBySeq(thread, seq);
    const mode = meta.mode === 'pre-step' ? 'pre-step' : 'followup';
    const atMs = now();
    event.delivery = {
      state: mode === 'pre-step' ? 'queued' : 'enqueued',
      mode,
      agentMessageId: meta.agentMessageId ?? event.delivery?.agentMessageId ?? null,
      attempts: (Number(event.delivery?.attempts) || 0) + 1,
      lastError: null,
      enqueuedAt: iso(atMs),
      deliveredAt: null,
    };
    thread.updatedAt = iso(atMs);
    persist();
    return snap(event.delivery);
  }

  function markReplyDelivered(threadId, seq, meta = {}) {
    const thread = requireThread(threadId);
    const event = replyEventBySeq(thread, seq);
    if (!event.delivery) return null;
    event.delivery = { ...event.delivery, state: 'injected', deliveredAt: iso(now()), ...(meta.agentMessageId ? { agentMessageId: meta.agentMessageId } : {}) };
    thread.updatedAt = iso(now());
    persist();
    return snap(event.delivery);
  }

  function findReplyDeliveryByAgentMessageId(messageId) {
    const id = String(messageId ?? '');
    if (!id) return null;
    for (const thread of Object.values(data.threads)) {
      for (const event of thread.events || []) {
        if (event.type === 'reply' && event.delivery && event.delivery.agentMessageId === id) {
          return { threadId: thread.threadId, requestId: thread.requestId, seq: event.seq, kind: event.kind, state: event.delivery.state };
        }
      }
    }
    return null;
  }

  function markDeliveryFailed(threadId, meta = {}) {
    ensureSwept();
    const thread = requireThread(threadId);
    if (isTerminal(thread.status)) fail('STATE_CONFLICT', '终态线程不能再改投递。');
    const atMs = now();
    thread.delivery = { ...thread.delivery, state: 'failed', lastError: String(meta.reason || 'DELIVERY_FAILED') };
    thread.updatedAt = iso(atMs);
    if (meta.terminal === true) {
      thread.status = 'failed'; thread.terminalAt = iso(atMs); thread.expiresAt = null;
      thread.failureReason = String(meta.reason || 'DELIVERY_FAILED');
      revokeGrant(thread, 'failed', atMs);
    }
    persist();
    return threadView(thread);
  }

  function targetUnavailable(sessionId, reason = 'TARGET_ARCHIVED') {
    ensureSwept();
    const atMs = now();
    let failed = 0;
    for (const thread of Object.values(data.threads)) {
      if (thread.to.sessionId !== sessionId || thread.status !== 'pending') continue;
      thread.status = 'failed'; thread.terminalAt = iso(atMs); thread.updatedAt = iso(atMs); thread.expiresAt = null;
      thread.failureReason = reason;
      thread.delivery = { ...thread.delivery, state: 'failed', lastError: reason };
      revokeGrant(thread, 'failed', atMs);
      pushEvent(thread, atMs, { type: 'status', kind: 'failed', audienceSessionId: thread.from.sessionId, fromSessionId: thread.to.sessionId, summary: '目标不可用：' + reason });
      failed++;
    }
    if (failed) persist();
    return failed;
  }

  function countReplies(thread) { return thread.events.filter((event) => event.type === 'reply').length; }
  function countClarifications(thread) { return thread.events.filter((event) => event.type === 'reply' && event.kind === 'clarify').length; }

  function validateDeliverables(value) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) fail('INVALID_INPUT', 'deliverables 需为数组。');
    const s = data.settings;
    if (value.length > s.deliverablesMax) fail('LIMIT_EXCEEDED', 'deliverables 超过 ' + s.deliverablesMax + ' 项。');
    const out = [];
    for (const item of value) {
      if (!isPlainObject(item)) fail('INVALID_INPUT', 'deliverable 需为对象。');
      if (!DELIVERABLE_TYPES.includes(item.type)) fail('INVALID_INPUT', 'deliverable.type 只能是 path/branch/url/note。');
      const ref = String(item.ref ?? '').trim();
      if (!ref) fail('INVALID_INPUT', 'deliverable.ref 不能为空。');
      if (chars(ref) > s.deliverableRefMax) fail('LIMIT_EXCEEDED', 'deliverable.ref 超过 ' + s.deliverableRefMax + ' 字。');
      const description = item.description === undefined ? '' : String(item.description).trim();
      if (chars(description) > s.deliverableRefMax) fail('LIMIT_EXCEEDED', 'deliverable.description 超过 ' + s.deliverableRefMax + ' 字。');
      out.push({ type: item.type, ref, description });
    }
    return out;
  }

  function nextStatusAfterReply(status, kind, isTarget) {
    if (!isTarget) {
      if (status !== 'waiting') fail('STATE_CONFLICT', 'answer 只能在 waiting 状态使用，当前：' + status);
      return 'in_progress';
    }
    if (status === 'delivered') {
      if (kind === 'accept' || kind === 'progress') return 'in_progress';
      if (kind === 'clarify') return 'waiting';
      if (kind === 'result') return 'completed';
      if (kind === 'fail') return 'failed';
      fail('STATE_CONFLICT', 'delivered 状态不支持回复 ' + kind);
    }
    if (status === 'in_progress') {
      if (kind === 'progress') return 'in_progress';
      if (kind === 'clarify') return 'waiting';
      if (kind === 'result') return 'completed';
      if (kind === 'fail') return 'failed';
      fail('STATE_CONFLICT', 'in_progress 状态不支持回复 ' + kind);
    }
    fail('STATE_CONFLICT', '当前状态 ' + status + ' 不接受回复 ' + kind);
  }

  function reply(input = {}) {
    ensureSwept();
    const actorSessionId = String(input.actorSessionId || '');
    const kind = String(input.kind || '');
    const messageKey = String(input.messageKey || '').trim();
    if (!actorSessionId) fail('INVALID_INPUT', 'reply 需要 actorSessionId。');
    if (!messageKey) fail('INVALID_INPUT', 'messageKey 必填。');
    const thread = requireThread(input.requestId);
    const prior = thread.events.find((event) => event.type === 'reply' && event.messageKey === messageKey);
    if (prior) return { thread: threadView(thread), event: snap(prior), deduped: true };
    const grant = thread.replyGrantId ? data.grants[thread.replyGrantId] : null;
    if (isTerminal(thread.status)) fail('GRANT_REVOKED', '线程已终态，回复授权失效。');
    if (!grant) fail('GRANT_DENIED', '该线程没有可用的回复授权。');
    if (grant.revokedAt) fail('GRANT_REVOKED', '回复授权已撤销：' + (grant.revokeReason || 'revoked'));
    if (grant.threadId !== thread.threadId || grant.requestId !== thread.requestId
      || grant.fromSessionId !== thread.from.sessionId || grant.toSessionId !== thread.to.sessionId) {
      fail('GRANT_DENIED', '授权与线程/请求/发起/目标不匹配。');
    }
    const isTarget = actorSessionId === grant.toSessionId;
    const isInitiator = actorSessionId === grant.fromSessionId;
    if (!isTarget && !isInitiator) fail('GRANT_DENIED', '只有本线程的发起方或目标可以回复。');
    if (isInitiator) {
      if (kind !== 'answer') fail('GRANT_DENIED', '发起方只能使用 answer，且仅限 waiting。');
    } else if (!TARGET_REPLY_ACTIONS.includes(kind)) {
      fail('GRANT_DENIED', '目标可用动作：accept/progress/clarify/result/fail。');
    }
    const newStatus = nextStatusAfterReply(thread.status, kind, isTarget);

    const s = data.settings;
    if (countReplies(thread) >= s.maxRepliesPerThread) fail('LIMIT_EXCEEDED', '同一线程回复次数超过上限 ' + s.maxRepliesPerThread + '。');
    if (kind === 'clarify' && countClarifications(thread) >= s.maxClarifications) fail('LIMIT_EXCEEDED', 'clarify 次数超过上限 ' + s.maxClarifications + '。');
    const text = String(input.text ?? '').trim();
    if (!text) fail('INVALID_INPUT', '回复 text 不能为空。');
    if (chars(text) > s.replyTextMax) fail('LIMIT_EXCEEDED', '回复 text 超过上限 ' + s.replyTextMax + ' 字。');
    const deliverables = validateDeliverables(input.deliverables);

    const atMs = now();
    const atIso = iso(atMs);
    const event = pushEvent(thread, atMs, {
      type: 'reply', kind,
      audienceSessionId: isTarget ? thread.from.sessionId : thread.to.sessionId,
      fromSessionId: actorSessionId,
      summary: summarize(text), text, messageKey,
      ...(deliverables !== undefined ? { deliverables } : {}),
    });
    thread.status = newStatus;
    thread.updatedAt = atIso;
    if (isTerminal(newStatus)) {
      thread.terminalAt = atIso;
      thread.expiresAt = null;
      revokeGrant(thread, 'terminal:' + newStatus, atMs);
    } else {
      thread.expiresAt = nextExpiry(newStatus, thread, atMs);
    }
    persist();
    return { thread: threadView(thread), event: snap(event), deduped: false };
  }

  function cancel(input = {}) {
    ensureSwept();
    const thread = requireThread(input.requestId);
    if (isTerminal(thread.status)) fail('STATE_CONFLICT', '线程已终态，不能取消：' + thread.status);
    const actorSessionId = String(input.actorSessionId || input.bySessionId || '');
    const owner = input.owner === true || input.actor === 'owner' || input.actor?.kind === 'owner';
    if (!owner && actorSessionId !== thread.from.sessionId) {
      if (actorSessionId === thread.to.sessionId) fail('GRANT_DENIED', '目标不能取消别人的任务（只能 reply 或等主人/发起方 cancel）。');
      fail('NOT_PARTICIPANT', '只有发起方或主人可以取消。');
    }
    const atMs = now();
    const atIso = iso(atMs);
    const old = thread.status;
    thread.status = 'cancelled';
    thread.terminalAt = atIso;
    thread.updatedAt = atIso;
    thread.expiresAt = null;
    thread.cancelReason = summarize(input.reason || '', 200) || 'cancelled';
    revokeGrant(thread, 'cancelled', atMs);
    if (owner) {
      notifyBoth(thread, atMs, { type: 'status', kind: 'cancelled', summary: '已由主人取消：' + (thread.cancelReason === 'cancelled' ? '无原因' : thread.cancelReason) });
    } else {
      pushEvent(thread, atMs, {
        type: 'status', kind: 'cancelled',
        audienceSessionId: thread.to.sessionId, fromSessionId: thread.from.sessionId,
        summary: '发起方已取消（之前 ' + old + '）：' + (thread.cancelReason === 'cancelled' ? '无原因' : thread.cancelReason),
      });
    }
    thread.status = 'cancelled';
    persist();
    return threadView(thread);
  }

// ---- P2 §13: active waits, waiting-idle TTL pause, wait-cancelled reminders ----

  function isSessionWaiting(sessionId) { return activeWaits.has(String(sessionId ?? '')); }

  function beginWait(input = {}) {
    const sessionId = String(input.sessionId ?? '');
    const targetSessionId = String(input.targetSessionId ?? '');
    if (!sessionId || !targetSessionId) fail('INVALID_INPUT', 'beginWait 需要 sessionId 与 targetSessionId。');
    if (activeWaits.has(targetSessionId)) fail('TARGET_IS_WAITING', '目标会话正在等待其他会话，暂停本次分派。');
    if (activeWaits.has(sessionId)) fail('STATE_CONFLICT', '当前会话已经有等待登记。');
    const record = {
      token: ++waitToken, sessionId, targetSessionId,
      kind: input.kind === 'reply' ? 'reply' : 'send',
      threadId: input.threadId ? String(input.threadId) : null,
      requestId: input.requestId ? String(input.requestId) : null,
      startedAt: iso(now()),
    };
    activeWaits.set(sessionId, record);
    return { ...record };
  }

  function endWait(sessionId, token) {
    const key = String(sessionId ?? '');
    const current = activeWaits.get(key);
    if (!current) return false;
    if (token !== undefined && current.token !== token) return false;
    activeWaits.delete(key);
    return true;
  }

  function listActiveWaits() { return [...activeWaits.values()].map((item) => ({ ...item })); }

  function markWaitingIdle(threadId) {
    ensureSwept();
    const thread = requireThread(threadId);
    if (thread.status !== 'pending') fail('STATE_CONFLICT', '只有 pending 线程可以进入 waiting_idle，当前状态：' + thread.status);
    const atMs = now();
    thread.delivery = { ...(thread.delivery || {}), state: 'waiting_idle' };
    thread.updatedAt = iso(atMs);
    persist();
    return threadView(thread);
  }

  function abortWaitByUser(threadId) {
    ensureSwept();
    const thread = requireThread(threadId);
    if (thread.status !== 'pending' || thread.delivery?.state !== 'waiting_idle') {
      fail('STATE_CONFLICT', '只有 waiting_idle 的 pending 线程可以按停止撤回，当前状态：' + thread.status + '/' + (thread.delivery?.state || ''));
    }
    const atMs = now();
    const atIso = iso(atMs);
    thread.status = 'cancelled';
    thread.cancelReason = 'wait_aborted_by_user';
    thread.terminalAt = atIso;
    thread.updatedAt = atIso;
    thread.expiresAt = null;
    thread.delivery = { ...thread.delivery, state: 'wait_aborted', lastError: null };
    revokeGrant(thread, 'wait_aborted_by_user', atMs);
    // Withdraw the never-delivered request event from the target inbox WITHOUT adding a cancelled event.
    for (const ev of thread.events) {
      if (ev.type === 'request' && ev.audienceSessionId === thread.to.sessionId && !ev.withdrawnAt) ev.withdrawnAt = atIso;
    }
    // No target inbox event: the target never saw this request. Only a reminder for the sender.
    appendWaitCancelled({
      workspaceId: thread.from.workspaceId, sessionId: thread.from.sessionId,
      threadId: thread.threadId, requestId: thread.requestId, to: thread.to, title: thread.title,
      kind: 'request_wait_cancelled', createdAt: atIso,
    });
    persist();
    return threadView(thread);
  }

  function ensureWaitGroup(workspaceId) {
    let group = data.waitCancelled[workspaceId];
    if (!group) group = data.waitCancelled[workspaceId] = { nextSeq: 0, cursors: {}, items: [] };
    if (!isPlainObject(group.cursors)) group.cursors = {};
    if (!Array.isArray(group.items)) group.items = [];
    return group;
  }

  function appendWaitCancelled(input = {}) {
    const workspaceId = String(input.workspaceId ?? '');
    const sessionId = String(input.sessionId ?? '');
    if (!workspaceId || !sessionId) fail('INVALID_INPUT', 'addWaitCancelled 需要 workspaceId 与 sessionId。');
    const group = ensureWaitGroup(workspaceId);
    const item = {
      reminderId: 'wcr_' + randomUUID().slice(0, 8),
      seq: ++group.nextSeq,
      workspaceId, sessionId,
      threadId: input.threadId ? String(input.threadId) : null,
      requestId: input.requestId ? String(input.requestId) : null,
      to: input.to ? snap(input.to) : null,
      title: String(input.title ?? ''),
      kind: input.kind || 'request_wait_cancelled',
      createdAt: input.createdAt || iso(now()),
      consumedAt: null,
    };
    group.items.push(item);
    if (group.items.length > 200) group.items.splice(0, group.items.length - 200);
    return item;
  }

  function addWaitCancelled(input = {}) {
    const item = appendWaitCancelled(input);
    persist();
    return snap(item);
  }

  /** All unread cancellation summaries due for a session (cursor per workspace+session). */
  function getWaitCancelled(workspaceId, sessionId) {
    ensureSwept();
    const wid = String(workspaceId ?? '');
    const sid = sessionId === undefined ? null : String(sessionId);
    const group = data.waitCancelled[wid];
    if (!group) return { workspaceId: wid, sessionId: sid, cursor: 0, items: [] };
    const cursor = sid ? (group.cursors[sid] || 0) : 0;
    let items = group.items;
    if (sid) items = items.filter((it) => it.sessionId === sid && it.seq > cursor && !it.consumedAt);
    return { workspaceId: wid, sessionId: sid, cursor, items: snap(items) };
  }

  /** List all reminders in a workspace (for global_collab_read summary / page). */
  function listWaitCancelled(workspaceId) {
    ensureSwept();
    const wid = String(workspaceId ?? '');
    const group = data.waitCancelled[wid];
    return group ? snap(group.items) : [];
  }

  /** Consume every pending summary for this session; advances the cursor and sets consumedAt. */
  function consumeWaitCancelled(workspaceId, sessionId, throughSeq) {
    ensureSwept();
    const wid = String(workspaceId ?? '');
    const sid = String(sessionId ?? '');
    const group = data.waitCancelled[wid];
    if (!group) return [];
    const cursor = group.cursors[sid] || 0;
    const limit = throughSeq === undefined ? Infinity : Number(throughSeq);
    const due = group.items.filter((it) => it.sessionId === sid && it.seq > cursor && it.seq <= limit && !it.consumedAt).sort((a, b) => a.seq - b.seq);
    if (!due.length) return [];
    const atIso = iso(now());
    for (const it of due) { it.consumedAt = atIso; group.cursors[sid] = Math.max(group.cursors[sid] || 0, it.seq); }
    persist();
    return snap(due);
  }

  /** §3.2 P2 review: a persisted waiting_idle without a live waiter must not pause TTL forever. */
  function recoverOrphanedWaitingThreads(atMs) {
    let changed = false;
    for (const t of Object.values(data.threads)) {
      if (t.status === 'pending' && t.delivery && t.delivery.state === 'waiting_idle') {
        t.delivery.state = 'reserved';
        t.delivery.lastError = 'WAIT_OWNER_LOST';
        t.updatedAt = iso(atMs);
        t.expiresAt = nextExpiry('pending', t, atMs);
        changed = true;
      }
    }
    return changed;
  }

  function recoverWaitingIdle(threadId, reason = 'WAIT_OWNER_LOST') {
    const thread = requireThread(threadId);
    if (thread.status !== 'pending' || thread.delivery?.state !== 'waiting_idle') return null;
    const atMs = now();
    thread.delivery = { ...thread.delivery, state: 'reserved', lastError: reason };
    thread.updatedAt = iso(atMs);
    thread.expiresAt = nextExpiry('pending', thread, atMs);
    persist();
    return threadView(thread);
  }

  function findThreadByAgentMessageId(messageId) {
    const id = String(messageId ?? '');
    if (!id) return null;
    const found = Object.values(data.threads).find((thread) => thread.delivery?.agentMessageId === id);
    return found ? threadView(found) : null;
  }

  function snapshot() { ensureSwept(); return { ...snap(data), activeWaits: listActiveWaits() }; }


  return {
    file,
    getPermissions, setPermissions, getSettings, updateSettings, sweep, snapshot,
    createRequest, getRequest, getGrant, listRequests, listPendingConfirmations,
    confirmPending, rejectPending, reply, cancel,
    beginDelivery, markDelivered, markDeliveryFailed, targetUnavailable,
    beginReplyDelivery, markReplyDelivered, findReplyDeliveryByAgentMessageId,
    getInbox, ackInbox,
    isSessionWaiting, beginWait, endWait, listActiveWaits, markWaitingIdle, abortWaitByUser, recoverWaitingIdle, recoverOrphanedWaitingThreads,
    addWaitCancelled, getWaitCancelled, listWaitCancelled, consumeWaitCancelled,
    findThreadByAgentMessageId,
    migrateIdleWakeDefaultOn,
    isTerminal,
  };
}