/**
 * 全局协作 · P2 Host 接入层
 *
 * 把 P1 数据层（collab.mjs）接到 DSH Host：
 *   - 5 个模型工具的纯执行体（global_collab_list/read/send/reply/cancel）
 *   - §13 忙时等待：awaitRecipientIdle + activeWaits + waiting_idle + abort
 *   - inbox 注入：idleWake=true → followup；false → inject（只在 idle 时）
 *   - messageId 对账、等待取消提醒（waitCancelled）
 *   - GlobalCollabService 的 8 个方法 + /global-collab/api 的 HTTP 路由
 *
 * 不依赖 Cordis；index.mjs 负责注册 Service 类、工具、actionCards 与 webServer。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CollabError, eligibleMain, shortSessionId, collabLabel } from './collab.mjs';

const TARGET_REPLY_KINDS = ['accept', 'progress', 'clarify', 'result', 'fail'];

function errorText(error) {
  if (error && typeof error.code === 'string') return '错误 ' + error.code + '：' + (error.message || String(error));
  return '错误 INTERNAL：' + (error && error.message ? error.message : String(error));
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('');
}

function abortError() {
  const error = new Error('等待已被用户停止。');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  return error;
}

/** 模型可见的请求信封（协议 §4 + §13；messageId 在投递时由 createUserMessage 生成）。 */
export function requestEnvelopeText(thread, recipientPermissions) {
  const auth = thread.authorization || {};
  const lines = [
    '【全局协作请求 #' + thread.requestId + ' · thread ' + thread.threadId + '】',
    '来自：' + thread.from.labelAtSend + '（sessionId=' + thread.from.sessionId + '）',
    '你可在本任务内按需使用 global_collab_reply 记录回复（accept / progress / clarify / result / fail；不要求逐条回执，有明确结果或阻塞时记录即可），不要转委托。',
    '回复说明：你的回复只写入线程，不会自动唤醒或注入发起方；发起方需要时会用 global_collab_read 或页面查看。',
    '标题：' + thread.title,
    '说明：' + thread.brief,
  ];
  if (Array.isArray(thread.acceptance) && thread.acceptance.length) {
    lines.push('验收：' + thread.acceptance.map((text, i) => (i + 1) + ') ' + text).join(' '));
  }
  lines.push('授权方式：' + (auth.mode || 'unknown'));
  if (auth.mode === 'user_confirm') {
    lines.push('授权备注：由主人确认后发出（confirmedVia=' + String(auth.confirmedVia || '') + '）。');
  }
  if (recipientPermissions && recipientPermissions.confirmIrreversible === true) {
    lines.push('不可逆提示：部署、推送、删除等不可逆动作须先征得主人确认；插件不替代 DSH 原生权限询问。');
  }
  lines.push('提示：结果只传路径/分支/链接/说明，不搬运文件；不能读取/修改其他工作区独立记忆、不能改权限；任务终态后本授权失效。');
  return lines.join('\n');
}

/** 给对侧的回复/回执信封。 */
export function replyEnvelopeText(thread, event) {
  const fromParty = event.fromSessionId === thread.from.sessionId ? thread.from : thread.to;
  const lines = [
    '【全局协作回复 #' + thread.requestId + ' · thread ' + thread.threadId + '】',
    '来自：' + fromParty.labelAtSend + '（sessionId=' + fromParty.sessionId + '）',
    '标题：' + thread.title,
    '回复类型：' + event.kind,
    '内容：' + (event.text || event.summary || ''),
  ];
  if (Array.isArray(event.deliverables) && event.deliverables.length) {
    lines.push('交付物：' + event.deliverables.map((d) => '[' + d.type + '] ' + d.ref + (d.description ? '（' + d.description + '）' : '')).join('；'));
  }
  lines.push('当前状态：' + thread.status);
  lines.push('请用 global_collab_read 查看线程详情；此回执只对应本线程，不能转委托或改权限。');
  return lines.join('\n');
}

/** 等待取消提醒摘要（§13.2）。 */
export function waitCancelledText(items) {
  if (!items || !items.length) return '';
  const lines = ['【全局协作 · 等待取消提醒】'];
  for (const it of items) {
    const to = it.to && it.to.labelAtSend ? it.to.labelAtSend : '目标会话';
    if (it.kind === 'reply_wait_cancelled') {
      lines.push('上一条给 ' + to + ' 的回执（「' + it.title + '」，' + it.requestId + '）在等待中被停止，尚未送达。');
    } else {
      lines.push('上一轮向 ' + to + ' 的「' + it.title + '」在等待中被停止，尚未发送（' + it.requestId + '）。');
    }
  }
  lines.push('如需继续，请重新发起一条新请求；本条只提醒一次。');
  return lines.join('\n');
}

export function createCollabHost(options = {}) {
  const ctx = options.ctx;
  const store = options.store;
  if (!ctx || !store) throw new Error('createCollabHost requires ctx and store');
  const createUserMessage = options.createUserMessage;
  const titleOf = typeof options.titleOf === 'function' ? options.titleOf : () => '';
  const logger = options.logger || { warn() {}, info() {} };
  let descriptorCache = new Map();
  let disposed = false;

  function warn(text, error) {
    try { logger.warn('global-collab: ' + text + ' %s', error && error.message ? error.message : error); } catch { /* logging must not break */ }
  }

  function registryWorkspaces() {
    try { return ctx.workspaceRegistry.list() || []; } catch { return []; }
  }

  function archivedHas(sessionId) {
    try {
      const raw = ctx.workspaceRegistry.archivedSessionIds;
      if (raw && typeof raw.has === 'function') return raw.has(sessionId);
      if (Array.isArray(raw)) return raw.includes(sessionId);
    } catch { /* ignore */ }
    return false;
  }

  function archivedSessionIdList() {
    try {
      const raw = ctx.workspaceRegistry.archivedSessionIds;
      if (!raw) return [];
      if (Array.isArray(raw)) return [...new Set(raw.map(String))];
      if (typeof raw[Symbol.iterator] === 'function') return [...new Set(Array.from(raw, String))];
    } catch { /* ignore */ }
    return [];
  }

  function workspaceIdForSession(sessionId) {
    for (const reg of registryWorkspaces()) {
      if (Array.isArray(reg.sessionIds) && reg.sessionIds.includes(sessionId)) return String(reg.id);
    }
    return null;
  }

  /** 同步描述表：由异步 list() 刷新；store.lookupSession / listSessions 用同一份。 */
  async function refreshDescriptors() {
    const nextDescriptors = new Map();
    const regs = registryWorkspaces();
    const rows = new Map();
    for (const reg of regs) {
      for (const sid of reg.sessionIds || []) {
        rows.set(String(sid), { workspaceId: String(reg.id), workspaceTitle: reg.title || '' });
      }
    }
    for (const agent of ctx.agents.list() || []) if (agent && agent.id) rows.set(agent.id, rows.get(agent.id) || { workspaceId: '', workspaceTitle: '' });
    let listItems = [];
    try {
      const result = await ctx.sessionController.list({});
      listItems = Array.isArray(result) ? result : ((result && result.items) || []);
    } catch (error) { warn('sessionController.list failed', error); }
    const originBy = new Map();
    for (const item of listItems) originBy.set(String(item.sessionId), item);
    // archivedSessionIds is the authoritative recycle-bin universe, including Ungrouped sessions
    // that no longer appear in any workspace.sessionIds.
    for (const aid of archivedSessionIdList()) if (!rows.has(aid)) rows.set(aid, { workspaceId: '', workspaceTitle: '' });
    for (const [sid, base] of rows) {
      const item = originBy.get(sid) || {};
      const live = ctx.agents.get(sid);
      const origin = item.origin !== undefined ? item.origin : live && live.session && live.session.header ? live.session.header.origin : undefined;
      let wid = String(base.workspaceId || ''); let wtitle = String(base.workspaceTitle || '');
      if (!wid && item.cwd) {
        const cwdNorm = path.resolve(String(item.cwd)).toLowerCase();
        const matched = regs.find((r) => r && typeof r.path === 'string' && r.path && path.resolve(r.path).toLowerCase() === cwdNorm);
        if (matched) { wid = String(matched.id); wtitle = String(matched.title || ''); }
      }
      nextDescriptors.set(sid, {
        sessionId: sid,
        workspaceId: wid,
        workspaceTitle: wtitle,
        title: String(titleOf(sid) || item.title || ''),
        origin: origin === undefined ? null : origin,
        archived: archivedHas(sid),
      });
    }
    descriptorCache = nextDescriptors;
    return descriptorCache;
  }

  function lookupSession(sessionId) { return descriptorCache.get(String(sessionId || '')) || null; }
  function listSessions() { return [...descriptorCache.values()]; }

  async function readOwnerTurn(sessionId) {
    try {
      const snap = await ctx.sessionQuery.readSession(sessionId);
      let lastOwner = null;
      let lastTurnStart = -1;
      for (const event of snap.events || []) {
        if (event.type === 'turn/start') lastTurnStart = event.seq;
        if (event.type === 'user/message' && event.data && event.data.source && event.data.source.kind === 'user') lastOwner = event;
      }
      if (!lastOwner) return null;
      return { text: contentText(lastOwner.data.content), seq: lastOwner.seq, turnStartSeq: lastTurnStart };
    } catch { return null; }
  }

  async function ensureAgent(sessionId) {
    const live = ctx.agents.get(sessionId);
    if (live) return live;
    try {
      const result = await ctx.sessionController.resolveAgent(sessionId);
      if (result && result.agent) return result.agent;
    } catch { /* not resolvable */ }
    return null;
  }

  /** §13.1 等待：status==='idle' 或没有 live agent → 立即可用；running → 订阅 agent/status 等 idle。 */
  async function awaitRecipientIdle(sessionId, signal) {
    if (signal && signal.aborted) throw abortError();
    const agent = await ensureAgent(sessionId);
    if (!agent) return null;
    if (agent.status === 'idle') return agent;
    await new Promise((resolve, reject) => {
      let settled = false;
      let off;
      function finish(error) {
        if (settled) return;
        settled = true;
        try { if (typeof off === 'function') off(); } catch { /* ignore */ }
        try { if (signal) signal.removeEventListener('abort', onAbort); } catch { /* ignore */ }
        if (error) reject(error); else resolve();
      }
      function onAbort() { finish(abortError()); }
      off = ctx.on('agent/status', (payload) => {
        const a = payload && payload.agent;
        const id = a ? (a.id || (a.session && a.session.id)) : null;
        if (id === sessionId && payload.status === 'idle') finish();
      });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (signal && signal.aborted) onAbort();
    });
    return agent;
  }

  async function ackRequestEvent(threadView) {
    try {
      const events = threadView.events || [];
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i];
        if (e.type === 'request' && e.audienceSessionId === threadView.to.sessionId) {
          store.ackInbox(threadView.to.sessionId, { receiptIds: [threadView.threadId + ':' + e.seq] });
          return;
        }
      }
    } catch (error) { warn('ack request event failed', error); }
  }

  async function reconcileDelivered(threadId, messageId, sessionId) {
    try {
      const snap = await ctx.sessionQuery.readSession(sessionId);
      const hit = (snap.events || []).some((e) => e.type === 'user/message' && e.data && e.data.id === messageId);
      if (!hit) return false;
      const current = store.getRequest(threadId);
      if (current && current.status === 'pending') {
        store.markDelivered(threadId, { agentMessageId: messageId });
        await ackRequestEvent(store.getRequest(threadId));
      }
      return true;
    } catch { return false; }
  }

  /** 目标 idle 后实际投递请求信封。idleWake=true → followup；false → inject。返回刷新后的 thread view。 */
  async function injectRequest(thread, agent) {
    const toId = thread.to.sessionId;
    const perm = store.getPermissions(thread.to.workspaceId);
    const idleWake = perm.idleWake === true;
    const message = createUserMessage({ source: { kind: 'global-collab' }, content: [{ type: 'text', text: requestEnvelopeText(thread, perm) }] });
    const mode = idleWake ? 'followup' : 'pre-step';
    store.beginDelivery(thread.threadId, { mode, agentMessageId: message.id });
    try {
      if (idleWake) agent.followup(message); else agent.inject(message);
    } catch (error) {
      try { store.markDeliveryFailed(thread.threadId, { reason: String(error && error.message || error) }); } catch { /* ignore */ }
      return store.getRequest(thread.threadId);
    }
    try { await ctx.sessions.flush(agent.session); } catch (error) { warn('sessions.flush failed', error); }
    await reconcileDelivered(thread.threadId, message.id, toId);
    return store.getRequest(thread.threadId);
  }

  /**
   * send 的投递阶段：目标 running → 同步占位 activeWaits + waiting_idle，await idle 后重查。
   * 只有 delivery.state==='reserved' 的新线程走这里；重复 idempotencyKey 不会重复注入。
   */
  async function deliverRequestThread(threadId, signal) {
    let thread = store.getRequest(threadId);
    if (!thread) throw new CollabError('NOT_FOUND', '协作线程不存在：' + threadId);
    if (thread.status !== 'pending') return thread;
    if (((thread.delivery && thread.delivery.state) || 'reserved') !== 'reserved') return thread;
    const fromId = thread.from.sessionId;
    const toId = thread.to.sessionId;

    for (let pass = 0; pass < 4; pass++) {
      thread = store.getRequest(threadId);
      if (!thread || thread.status !== 'pending') return thread;
      const agent = await ensureAgent(toId);
      if (!agent) {
        store.markDeliveryFailed(threadId, { reason: 'TARGET_NOT_FOUND', terminal: true });
        return store.getRequest(threadId);
      }
      if (agent.status === 'running') {
        if (store.isSessionWaiting(toId)) throw new CollabError('TARGET_IS_WAITING', '目标会话正在等待其他会话，暂停本次分派。');
        const wait = store.beginWait({ sessionId: fromId, targetSessionId: toId, kind: 'send', threadId, requestId: thread.requestId });
        let aborted = false;
        try {
          store.markWaitingIdle(threadId);
          await awaitRecipientIdle(toId, signal);
          aborted = Boolean(signal && signal.aborted);
        } catch (error) {
          if (error && error.name === 'AbortError') aborted = true; else throw error;
        } finally {
          store.endWait(fromId, wait.token);
        }
        if (aborted) {
          try { store.abortWaitByUser(threadId); } catch { /* already terminal */ }
          throw abortError();
        }
        continue;
      }
      return injectRequest(thread, agent);
    }
    store.recoverWaitingIdle(threadId, 'WAIT_RETRY_EXHAUSTED');
    return store.getRequest(threadId);
  }

  /** reply 后把回复事件投给对侧。与 send 对称：对侧 running 则 await idle；abort 时只记提醒。 */
  async function deliverReplyToRecipient(thread, event, actorSessionId, recipientId, signal) {
    if (!recipientId) return thread;
    if (signal && signal.aborted) { recordReplyWaitCancelled(thread, actorSessionId, recipientId); throw abortError(); }
    const agent = await ensureAgent(recipientId);
    if (!agent) return thread;
    if (agent.status === 'running') {
      if (store.isSessionWaiting(recipientId)) throw new CollabError('TARGET_IS_WAITING', '目标会话正在等待其他会话，暂停本次分派。');
      const wait = store.beginWait({ sessionId: actorSessionId, targetSessionId: recipientId, kind: 'reply', threadId: thread.threadId, requestId: thread.requestId });
      let aborted = false;
      try {
        await awaitRecipientIdle(recipientId, signal);
        aborted = Boolean(signal && signal.aborted);
      } catch (error) {
        if (error && error.name === 'AbortError') aborted = true; else throw error;
      } finally {
        store.endWait(actorSessionId, wait.token);
      }
      if (aborted) {
        recordReplyWaitCancelled(thread, actorSessionId, recipientId);
        throw abortError();
      }
    }
    const fresh = store.getRequest(thread.threadId);
    if (!fresh) return thread;
    const targetParty = event.fromSessionId === fresh.from.sessionId ? fresh.to : fresh.from;
    const targetPerm = store.getPermissions(targetParty.workspaceId);
    const message = createUserMessage({ source: { kind: 'global-collab' }, content: [{ type: 'text', text: replyEnvelopeText(fresh, event) }] });
    try { store.beginReplyDelivery(thread.threadId, event.seq, { mode: targetPerm.idleWake === true ? 'followup' : 'pre-step', agentMessageId: message.id }); } catch (error) { warn('beginReplyDelivery failed', error); }
    let delivered = false;
    try {
      if (targetPerm.idleWake === true) agent.followup(message); else agent.inject(message);
      await ctx.sessions.flush(agent.session);
      delivered = true;
    } catch (error) { warn('reply inject/flush failed', error); }
    if (delivered) try { store.ackInbox(recipientId, { receiptIds: [thread.threadId + ':' + event.seq] }); } catch { /* ignore */ }
    return thread;
  }

  function recordReplyWaitCancelled(thread, actorSessionId, recipientId) {
    try {
      const rec = descriptorCache.get(recipientId) || { workspaceId: workspaceIdForSession(recipientId) };
      const actor = actorSessionId === thread.from.sessionId ? thread.from : thread.to;
      if (!rec || !rec.workspaceId) return;
      store.addWaitCancelled({
        workspaceId: rec.workspaceId, sessionId: recipientId, threadId: thread.threadId,
        requestId: thread.requestId, to: actor, title: thread.title,
        kind: 'reply_wait_cancelled',
      });
    } catch (error) { warn('recordReplyWaitCancelled failed', error); }
  }

  const waitCancelledInFlight = new Set();

  async function deliverWaitCancelled(sessionId) {
    if (disposed || waitCancelledInFlight.has(sessionId)) return;
    const agent = ctx.agents.get(sessionId);
    if (!agent) return;
    let wid = workspaceIdForSession(sessionId);
    if (!wid) { await refreshDescriptors(); wid = workspaceIdForSession(sessionId); }
    if (!wid) return;
    let peek;
    try { peek = store.getWaitCancelled(wid, sessionId); } catch { return; }
    if (!peek.items || !peek.items.length) return;
    const items = peek.items;
    if (!items.length) return;
    const through = items[items.length - 1].seq;
    waitCancelledInFlight.add(sessionId);
    try {
      const message = createUserMessage({ source: { kind: 'global-collab' }, content: [{ type: 'text', text: waitCancelledText(items) }] });
      try {
        await agent.inject(message);
        await ctx.sessions.flush(agent.session);
      } catch (error) { warn('waitCancelled inject failed', error); return; }
      // Only consume after a successful inject+flush; otherwise keep it retryable.
      store.consumeWaitCancelled(wid, sessionId, through);
    } finally { waitCancelledInFlight.delete(sessionId); }
  }
  /** session/event 监听：① user/message.id 对账 delivered；② turn/end 后投下一自然轮等待取消摘要。 */
  function onSessionEvent(session, event) {
    if (disposed || !event) return;
    try {
      const sid = session && session.id;
      if (event.type === 'user/message' && event.data && event.data.source && event.data.source.kind === 'global-collab') {
        const messageId = event.data.id;
        const thread = messageId ? store.findThreadByAgentMessageId(messageId) : null;
        if (thread && thread.status === 'pending') {
          store.markDelivered(thread.threadId, { agentMessageId: messageId });
          void ackRequestEvent(store.getRequest(thread.threadId));
        }
        const replyDelivery = messageId ? store.findReplyDeliveryByAgentMessageId(messageId) : null;
        if (replyDelivery) store.markReplyDelivered(replyDelivery.threadId, replyDelivery.seq, { agentMessageId: messageId });
      }
      if (event.type === 'turn/start' && sid) { void deliverWaitCancelled(sid).catch(() => {}); void recoverQueuedNotices(sid).catch(() => {}); }
      if (event.type === 'turn/end' && sid) void deliverWaitCancelled(sid).catch(() => {});
    } catch (error) { warn('session event handling failed', error); }
  }

  function onAgentStatus(payload) {
    if (disposed) return;
    try {
      if (payload && payload.status === 'idle' && payload.agent) void deliverWaitCancelled(payload.agent.id);
    } catch { /* ignore */ }
  }

  // D1: a DSH restart cancels the next-step inbox, but collab.json still has queued /
  // enqueued delivery state. Rebuild a lost envelope only when session-log evidence shows
  // it is neither a user/message nor currently in the next-step / next-turn inbox.
  const noticeRecoveryInFlight = new Set();

  function inboxIdsFromEvents(events) {
    // Replay DSH's inbox projection, plus a conservative "claimed but not yet a
    // user/message" set: a non-canceled splice can claim a message and step/start
    // clears the claim before user/message is appended. In that window neither
    // the queue nor deliveredIds contains the id, so treating it as lost would
    // inject a duplicate. Such ids stay uncertain until delivered/canceled/reinserted.
    const queues = { 'next-step': [], 'next-turn': [] };
    const claims = { pending: [], interrupted: [] };
    const uncertain = new Set();
    for (const ev of events || []) {
      if (!ev || !ev.data) continue;
      if (ev.type === 'agent/inbox/spliced') {
        const q = queues[ev.data.target];
        if (!q) continue;
        const start = Number(ev.data.start) || 0;
        const removedCount = Number(ev.data.removedCount) || 0;
        const inserted = Array.isArray(ev.data.inserted) ? ev.data.inserted : [];
        const insertedIds = inserted.map((m) => m && m.id).filter(Boolean);
        const removed = q.splice(start, removedCount, ...insertedIds);
        if (removed.length) {
          if (ev.data.outcome === 'canceled') {
            const kept = new Set(insertedIds);
            for (const id of removed) if (!kept.has(id)) {
              uncertain.delete(id);
              claims.pending = claims.pending.filter((x) => x !== id);
              claims.interrupted = claims.interrupted.filter((x) => x !== id);
            }
          } else {
            for (const id of removed) { if (!claims.pending.includes(id)) claims.pending.push(id); uncertain.add(id); }
          }
        }
        for (const id of insertedIds) {
          uncertain.delete(id);
          claims.pending = claims.pending.filter((x) => x !== id);
          claims.interrupted = claims.interrupted.filter((x) => x !== id);
        }
      } else if (ev.type === 'step/start') { claims.pending = []; }
      else if (ev.type === 'turn/end') {
        const pending = claims.pending; claims.pending = [];
        claims.interrupted = (ev.data.reason && ev.data.reason.kind === 'interrupted') ? pending : [];
      } else if (ev.type === 'session/end-seed' && ev.data.inherited === true) { claims.pending = []; claims.interrupted = []; }
    }
    const inboxIds = new Set([...queues['next-step'], ...queues['next-turn'], ...claims.pending, ...claims.interrupted]);
    return { inboxIds, uncertainIds: uncertain };
  }

  async function recoverQueuedNotices(sessionId) {
    const sid = String(sessionId || '');
    if (disposed || !sid || noticeRecoveryInFlight.has(sid)) return;
    const agent = ctx.agents.get(sid);
    if (!agent) return;
    noticeRecoveryInFlight.add(sid);
    try {
      let snap;
      try { snap = await ctx.sessionQuery.readSession(sid); } catch { return; }
      const evs = (snap && snap.events) || [];
      const { inboxIds, uncertainIds } = inboxIdsFromEvents(evs);
      const deliveredIds = new Set(evs.filter((e) => e.type === 'user/message' && e.data && e.data.id).map((e) => e.data.id));
      for (const t of store.listRequests()) {
        const d = t.delivery || {};
        if (t.status === 'pending' && t.to.sessionId === sid && (d.state === 'queued' || d.state === 'enqueued') && d.agentMessageId) {
          if (deliveredIds.has(d.agentMessageId)) {
            store.markDelivered(t.threadId, { agentMessageId: d.agentMessageId });
            try { await ackRequestEvent(store.getRequest(t.threadId)); } catch { /* ignore */ }
            continue;
          }
          if (inboxIds.has(d.agentMessageId) || uncertainIds.has(d.agentMessageId)) continue;
          const perm = store.getPermissions(t.to.workspaceId);
          const mode = perm.idleWake === true ? 'followup' : 'pre-step';
          const base = createUserMessage({ source: { kind: 'global-collab' }, content: [{ type: 'text', text: requestEnvelopeText(t, perm) }] });
          const message = { ...base, id: d.agentMessageId };
          store.beginDelivery(t.threadId, { mode, agentMessageId: d.agentMessageId });
          try {
            if (mode === 'followup') agent.followup(message); else agent.inject(message);
            await ctx.sessions.flush(agent.session);
          } catch (error) {
            try { store.markDeliveryFailed(t.threadId, { reason: String(error && error.message || error) }); } catch { /* ignore */ }
            warn('D1 queued request recovery inject failed', error);
          }
        }
        for (const ev of t.events || []) {
          if (ev.type !== 'reply' || ev.audienceSessionId !== sid) continue;
          // D2: only initiator→target replies (answers) are auto-delivered/recoverable; target→initiator replies are thread-only.
          if (ev.fromSessionId !== t.from.sessionId) continue;
          const dd = ev.delivery || {};
          if (dd.state !== 'queued' && dd.state !== 'enqueued') continue;
          if (!dd.agentMessageId) continue;
          if (deliveredIds.has(dd.agentMessageId)) { store.markReplyDelivered(t.threadId, ev.seq, { agentMessageId: dd.agentMessageId }); continue; }
          if (inboxIds.has(dd.agentMessageId) || uncertainIds.has(dd.agentMessageId)) continue;
          const wsid = ev.audienceSessionId === t.from.sessionId ? t.from.workspaceId : t.to.workspaceId;
          const perm = store.getPermissions(wsid);
          const mode = perm.idleWake === true ? 'followup' : 'pre-step';
          const base = createUserMessage({ source: { kind: 'global-collab' }, content: [{ type: 'text', text: replyEnvelopeText(t, ev) }] });
          const message = { ...base, id: dd.agentMessageId };
          store.beginReplyDelivery(t.threadId, ev.seq, { mode, agentMessageId: dd.agentMessageId });
          try {
            if (mode === 'followup') agent.followup(message); else agent.inject(message);
            await ctx.sessions.flush(agent.session);
          } catch (error) { warn('D1 queued reply recovery inject failed', error); }
        }
      }
    } finally { noticeRecoveryInFlight.delete(sid); }
  }

  function installListeners() {
    const off1 = ctx.on('session/event', onSessionEvent);
    const off2 = ctx.on('agent/status', onAgentStatus);
    const off3 = ctx.on('agent/created', (payload) => {
      try { const id = payload && payload.agent && payload.agent.id; if (id) { void deliverWaitCancelled(id).catch(() => {}); void recoverQueuedNotices(id).catch(() => {}); } } catch { /* ignore */ }
    });
    // Missed-reminder catch-up: a waitCancelled persisted before DSH restart must be in the
    // next natural turn's step 1, not only injected after that turn ends. Sweep current agents
    // right after listeners are installed (idempotent via store cursor + in-flight guard).
    const sweep = () => {
      try { for (const agent of ctx.agents.list() || []) if (agent && agent.id) { void deliverWaitCancelled(agent.id).catch(() => {}); void recoverQueuedNotices(agent.id).catch(() => {}); } } catch { /* ignore */ }
    };
    sweep();
    return () => {
      try { if (typeof off1 === 'function') off1(); } catch { /* ignore */ }
      try { if (typeof off2 === 'function') off2(); } catch { /* ignore */ }
      try { if (typeof off3 === 'function') off3(); } catch { /* ignore */ }
    };
  }
  // ---------------- tools ----------------

  function isParticipant(thread, sid) { return thread.from.sessionId === sid || thread.to.sessionId === sid; }

  async function toolList(agent, args) {
    await refreshDescriptors();
    const me = agent.id;
    const scope = args && args.scope ? String(args.scope) : 'targets';
    if (scope === 'targets') {
      let rows = [...descriptorCache.values()].filter((d) => d.sessionId !== me && !d.archived && eligibleMain({ origin: d.origin }));
      if (args.workspaceId) rows = rows.filter((d) => d.workspaceId === String(args.workspaceId));
      if (args.query) {
        const q = String(args.query).toLowerCase();
        rows = rows.filter((d) => (d.title || '').toLowerCase().includes(q) || d.sessionId.toLowerCase().includes(q) || shortSessionId(d.sessionId).toLowerCase().includes(q) || (d.workspaceTitle || '').toLowerCase().includes(q));
      }
      rows.sort((a, b) => (a.workspaceTitle + a.title).localeCompare(b.workspaceTitle + b.title));
      const lines = ['可派活的目标会话（' + rows.length + '）：'];
      for (const d of rows) {
        lines.push('- ' + collabLabel({ sessionId: d.sessionId, title: d.title, workspaceTitle: d.workspaceTitle }) + ' sessionId=' + d.sessionId + ' workspaceId=' + d.workspaceId + ' isLive=' + (ctx.agents.get(d.sessionId) ? 'yes' : 'no'));
      }
      if (!rows.length) lines.push('（没有符合条件的可派活目标；side / rewind / subagent / 归档不在列表中）');
      return lines.join('\n');
    }
    if (scope === 'threads') {
      let list = store.listRequests({ sessionId: me, ...(args.status ? { status: args.status } : {}) });
      if (args.workspaceId) list = list.filter((t) => t.from.workspaceId === args.workspaceId || t.to.workspaceId === args.workspaceId);
      const lines = ['当前会话参与的协作线程（' + list.length + '）：'];
      for (const t of list) {
        const other = t.from.sessionId === me ? t.to : t.from;
        const needsMe = (t.to.sessionId === me && ['pending', 'delivered', 'in_progress'].includes(t.status))
          || (t.from.sessionId === me && (t.status === 'waiting' || t.status === 'pending_confirm' || t.status === 'confirm_timeout'));
        lines.push('- requestId=' + t.requestId + ' threadId=' + t.threadId + ' 状态=' + t.status + ' 对方=' + other.labelAtSend + ' 标题=' + t.title + ' 待我处理=' + (needsMe ? '是' : '否'));
      }
      if (!list.length) lines.push('（空）');
      return lines.join('\n');
    }
    throw new CollabError('INVALID_INPUT', 'scope 只能是 targets 或 threads。');
  }

  function threadDetailFor(thread, viewerId) {
    const copy = structuredClone(thread);
    if (viewerId !== copy.from.sessionId && copy.authorization) delete copy.authorization.ownerQuote;
    return copy;
  }

  async function toolRead(agent, args) {
    await refreshDescriptors();
    const id = args && (args.requestId || args.threadId);
    if (id) {
      const thread = store.getRequest(String(id));
      if (!thread) throw new CollabError('NOT_FOUND', '协作线程不存在：' + String(id));
      if (!isParticipant(thread, agent.id)) throw new CollabError('NOT_PARTICIPANT', '只有线程的发起方或目标可以读取。');
      return JSON.stringify(threadDetailFor(thread, agent.id), null, 2);
    }
    const inbox = store.getInbox(agent.id);
    const threads = store.listRequests({ sessionId: agent.id }).slice(0, 50).map((t) => ({
      requestId: t.requestId, threadId: t.threadId, status: t.status, title: t.title,
      from: t.from, to: t.to, updatedAt: t.updatedAt,
    }));
    let wid = workspaceIdForSession(agent.id);
    if (!wid && descriptorCache.get(agent.id)) wid = descriptorCache.get(agent.id).workspaceId;
    const waitCancelled = wid ? store.listWaitCancelled(wid).slice(-30) : [];
    return JSON.stringify({ inbox, threads, waitCancelled }, null, 2);
  }

  function targetSessionLines(t) {
    const toId = String((t.to && t.to.sessionId) || '');
    const desc = lookupSession(toId) || {};
    const to = t.to || {};
    const agent = ctx.agents.get(toId);
    const live = Boolean(agent);
    const agentStatus = live ? String(agent.status || 'unknown') : 'unknown';
    const title = String(desc.title || '').trim() || '（未命名会话）';
    const workspaceId = String(desc.workspaceId || to.workspaceId || '');
    const workspaceTitle = String(desc.workspaceTitle || '').trim() || '（未命名工作区）';
    return [
      '目标会话：sessionId=' + toId + '；短ID=' + shortSessionId(toId) + '；标题=' + title + '；工作区=' + workspaceTitle + '（workspaceId=' + (workspaceId || '?') + '）',
      '目标状态：live=' + (live ? 'yes' : 'no') + '；agentStatus=' + agentStatus,
    ];
  }
  function threadStateLine(t) {
    const d = t.delivery || {};
    return '线程：requestId=' + t.requestId + '；threadId=' + t.threadId + '；状态=' + t.status + '；授权方式=' + (t.authorization && t.authorization.mode || '?') + '；delivery.state=' + (d.state || '?') + (d.mode ? '；delivery.mode=' + d.mode : '') + (d.agentMessageId ? '；agentMessageId=' + d.agentMessageId : '');
  }
  function replyHintLine() {
    return '回执说明：目标用 global_collab_reply 的回复只写入线程，不会自动唤醒或注入本会话；需要时请调用 global_collab_read 或查看「全局协作」页面。';
  }

  async function toolSend(agent, args, exec) {
    await refreshDescriptors();
    const toId = String(args && args.toSessionId || '');
    if (!toId) throw new CollabError('INVALID_INPUT', '缺少 toSessionId。');
    if (toId === agent.id) throw new CollabError('SELF_TARGET', '不能向自己的会话发协作请求。');
    if (store.isSessionWaiting(toId)) throw new CollabError('TARGET_IS_WAITING', '目标会话正在等待其他会话，暂停本次分派。');
    const input = {
      idempotencyKey: String(args.idempotencyKey || ''),
      from: { sessionId: agent.id },
      to: { sessionId: toId },
      title: args.title, brief: args.brief,
      ...(args.acceptance !== undefined ? { acceptance: args.acceptance } : {}),
      ...(args.ownerQuote !== undefined ? { ownerQuote: args.ownerQuote } : {}),
    };
    const created = await store.createRequest(input);
    if (created.status === 'pending_confirm' || created.status === 'confirm_timeout') {
      const fences = String.fromCharCode(96).repeat(3);
      return '尚未发送，待主人确认（requestId=' + created.requestId + '，threadId=' + created.threadId + '，状态=' + created.status + '）。\n' +
        targetSessionLines(created).join('\n') + '\n' +
        threadStateLine(created) + '\n' +
        '主人同意前不会向目标发送；目标之后若回复，只写入线程，不会自动唤醒本会话。\n' +
        '请在本次最终回答末尾原样附上下面这张 action-card 代码块，由主人点击同意或拒绝；模型不能代替主人确认。\n' +
        fences + 'action-card\n' + JSON.stringify({ action: 'global_collab_confirm', title: '确认发送这条跨会话协作请求？', brief: '主人同意后才会发送给目标会话；拒绝或超时不会自动发送。', details: { requestId: created.requestId, requestTitle: created.title || '', requestBrief: created.brief || '', targetLabel: (created.to && created.to.labelAtSend) || '', ...(created.authorization && created.authorization.ownerQuote ? { ownerQuote: created.authorization.ownerQuote } : {}), reason: (created.authorization && (created.authorization.basisDetail || created.authorization.basis)) || '', confirmPromptAt: created.confirmPromptAt || '', expiresAt: created.expiresAt || '', status: created.status || '' } }) + '\n' + fences;
    }
    if (created.status === 'pending' && (created.delivery && created.delivery.state || 'reserved') === 'reserved') {
      const after = await deliverRequestThread(created.threadId, exec && exec.signal);
      return summaryAfterSend(after || created);
    }
    return summaryAfterSend(created);
  }

  function summaryAfterSend(t) {
    const lines = [
      '协作请求状态：requestId=' + t.requestId + ' threadId=' + t.threadId,
      ...targetSessionLines(t),
      threadStateLine(t),
      replyHintLine(),
    ];
    if (t.status === 'pending_confirm') lines.push('未授权：需要主人确认；确认前不会进入目标收件箱。');
    if (t.status === 'pending' && t.delivery && t.delivery.state === 'waiting_idle') lines.push('目标正在忙：本次工具会等待它空闲后再注入。');
    return lines.join('\n');
  }

  async function toolReply(agent, args, exec) {
    await refreshDescriptors();
    const requestId = String(args && (args.requestId || args.threadId) || '');
    if (!requestId) throw new CollabError('INVALID_INPUT', '缺少 requestId。');
    const pre = store.getRequest(requestId);
    if (!pre) throw new CollabError('NOT_FOUND', '协作线程不存在：' + requestId);
    const actorIsInitiator = agent.id === pre.from.sessionId;
    const actorIsTarget = agent.id === pre.to.sessionId;
    const recipientId = actorIsInitiator ? pre.to.sessionId : (actorIsTarget ? pre.from.sessionId : null);
    // D2: target→initiator replies are thread-only; only the initiator→target answer still waits/delivers.
    if (actorIsInitiator && recipientId && store.isSessionWaiting(recipientId)) throw new CollabError('TARGET_IS_WAITING', '目标会话正在等待其他会话，暂停本次分派。');
    const result = store.reply({
      requestId, actorSessionId: agent.id, kind: String(args.kind || ''), text: args.text,
      ...(args.deliverables !== undefined ? { deliverables: args.deliverables } : {}),
      messageKey: String(args.messageKey || ''),
    });
    let thread = result.thread;
    if (!result.deduped && actorIsInitiator && recipientId) {
      await deliverReplyToRecipient(thread, result.event, agent.id, recipientId, exec && exec.signal);
      thread = store.getRequest(requestId) || thread;
    }
    let out = '回复已记录：requestId=' + thread.requestId + ' threadId=' + thread.threadId + ' kind=' + result.event.kind + '；thread 状态=' + thread.status;
    if (result.deduped) out += '；重复 messageKey，返回原事件（未重复通知）';
    if (actorIsTarget) out += '；目标回复只写入线程，不会自动唤醒发起方（发起方可用 global_collab_read 或页面查看）';
    return out;
  }

  async function toolCancel(agent, args) {
    await refreshDescriptors();
    const requestId = String(args && args.requestId || '');
    const thread = store.cancel({ requestId, actorSessionId: agent.id, reason: args && args.reason || '' });
    return '已取消协作线程：requestId=' + thread.requestId + ' status=' + thread.status + '。';
  }

  async function executeTool(name, args, exec) {
    const agent = exec && exec.agent;
    if (!agent || !agent.id) return '错误 INVALID_INPUT：缺少当前会话身份。';
    try {
      if (name === 'global_collab_list') return await toolList(agent, args || {});
      if (name === 'global_collab_read') return await toolRead(agent, args || {});
      if (name === 'global_collab_send') return await toolSend(agent, args || {}, exec || {});
      if (name === 'global_collab_reply') return await toolReply(agent, args || {}, exec || {});
      if (name === 'global_collab_cancel') return await toolCancel(agent, args || {});
      return '错误 INVALID_INPUT：未知的协作工具 ' + name;
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      return errorText(error);
    }
  }

  // ---------------- service / HTTP helpers ----------------

  async function serviceCreateRequest(input) { await refreshDescriptors(); return store.createRequest(input); }
  async function serviceGetRequest(id) { return store.getRequest(id); }
  async function serviceListRequests(filter) { return store.listRequests(filter || {}); }
  async function serviceListPendingConfirmations(workspaceId) { return store.listPendingConfirmations(workspaceId); }
  async function serviceGetInbox(sessionId, opts) { return store.getInbox(sessionId, opts || {}); }
  async function serviceAckInbox(sessionId, input) { return store.ackInbox(sessionId, input || {}); }

  async function ownerConfirm(requestId, actor = {}) {
    await refreshDescriptors();
    const t = store.confirmPending(requestId, { actor: 'owner', via: actor.via || 'web', note: actor.note });
    if (t.status === 'pending') {
      void deliverRequestThread(t.threadId, undefined).catch((error) => warn('confirm delivery failed', error));
    }
    return t;
  }

  async function ownerReject(requestId, actor = {}) { await refreshDescriptors(); return store.rejectPending(requestId, { actor: 'owner', via: actor.via || 'web' }); }

  async function ownerCancel(requestId, reason) {
    await refreshDescriptors();
    return store.cancel({ requestId, owner: true, reason: reason || 'owner_cancel' });
  }

  async function retryRequest(requestId) {
    await refreshDescriptors();
    const old = store.getRequest(requestId);
    if (!old) throw new CollabError('NOT_FOUND', '协作线程不存在：' + requestId);
    return store.createRequest({
      idempotencyKey: 'retry:' + old.requestId + ':' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2, 8),
      from: { workspaceId: old.from.workspaceId, sessionId: old.from.sessionId },
      to: { workspaceId: old.to.workspaceId, sessionId: old.to.sessionId },
      title: old.title, brief: old.brief, acceptance: old.acceptance,
    });
  }

  function stateSummary(workspaceId) {
    const all = store.listRequests();
    const counts = {};
    for (const t of all) counts[t.status] = (counts[t.status] || 0) + 1;
    const regs = registryWorkspaces();
    const wss = regs.map((reg) => ({
      workspaceId: String(reg.id), title: reg.title || '',
      permissions: store.getPermissions(String(reg.id)),
      sessionIds: Array.isArray(reg.sessionIds) ? [...reg.sessionIds] : [],
    }));
    const pendingConfirmationCount = all.filter((t) => t.status === 'pending_confirm' || t.status === 'confirm_timeout').length;
    let waitCancelled = [];
    if (workspaceId) waitCancelled = store.listWaitCancelled(String(workspaceId));
    return {
      updatedAt: store.snapshot().updatedAt,
      countsByStatus: counts,
      pendingConfirmationCount,
      totalThreads: all.length,
      activeWaits: store.listActiveWaits(),
      workspaces: wss,
      ...(workspaceId ? { waitCancelled } : {}),
    };
  }

  // ---------------- 回收站（P3 新需求；只操作逐 sessionId 精确路径、先隔离） ----------------

  function hashFile(filePath) { return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'); }
  function fileManifest(filePath, root) {
    const stat = fs.statSync(filePath);
    return { rel: path.relative(root, filePath).split(path.sep).join('/'), size: stat.size, sha256: hashFile(filePath) };
  }
  function treeManifest(dir) {
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(fileManifest(p, dir)); } };
    walk(dir);
    files.sort((a, b) => a.rel.localeCompare(b.rel));
    const digest = createHash('sha256').update(files.map((f) => f.rel + ':' + f.sha256).join('\n')).digest('hex');
    return { files, sha256: digest, size: files.reduce((n, f) => n + f.size, 0) };
  }
  function findSessionLogDirs(root, sessionId) {
    const out = [];
    const walk = (dir, depth) => {
      if (depth > 3) return;
      let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (!e.isDirectory()) continue;
        const p = path.join(dir, e.name);
        if (e.name === sessionId) { out.push(p); continue; }
        walk(p, depth + 1);
      }
    };
    walk(root, 0);
    return out;
  }
  function insideRoot(root, candidate) {
    const r = path.resolve(root) + path.sep;
    return path.resolve(candidate).startsWith(r) && !path.relative(path.resolve(root), path.resolve(candidate)).split(path.sep).includes('..');
  }

  function recycleArtifacts(sessionId) {
    const homeDir = path.dirname(path.dirname(path.dirname(path.resolve(store.file))));
    const sessionsRoot = path.join(homeDir, 'sessions');
    const projRoot = path.join(homeDir, 'storages', 'session_projcache', 'sessions');
    const projFile = path.join(projRoot, sessionId + '.json');
    const logDirs = findSessionLogDirs(sessionsRoot, sessionId).filter((p) => insideRoot(sessionsRoot, p));
    return { homeDir, sessionsRoot, projRoot, projFile, logDirs };
  }
  function findQuarantineMatches(sessionId) {
    const out = [];
    const qroot = path.join(path.dirname(store.file), 'recycle');
    try {
      for (const e of fs.readdirSync(qroot, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const manifestPath = path.join(qroot, e.name, sessionId, 'manifest.json');
        if (fs.existsSync(manifestPath)) out.push({ quarantineId: e.name + '/' + sessionId, manifestPath });
      }
    } catch { /* no quarantine yet */ }
    return out;
  }
  function appendRecycleAudit(record) {
    try {
      const file = path.join(path.dirname(store.file), 'recycle-audit.jsonl');
      fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...record }) + '\n', 'utf8');
      return file;
    } catch (error) { warn('recycle audit append failed', error); return null; }
  }

  async function recycleList(workspaceId) {
    await refreshDescriptors();
    const filter = workspaceId ? String(workspaceId) : '';
    const archiveIds = archivedSessionIdList();
    const all = archiveIds.map((sid) => descriptorCache.get(sid) || { sessionId: sid, workspaceId: '', workspaceTitle: '', title: '', archived: true });
    const items = all.filter((d) => !filter || d.workspaceId === filter).map((d) => {
      const art = recycleArtifacts(d.sessionId);
      const orphan = art.logDirs.length === 0 && !fs.existsSync(art.projFile);
      return {
        sessionId: d.sessionId,
        shortId: shortSessionId(d.sessionId),
        title: d.title || '',
        workspaceId: d.workspaceId || '',
        workspaceTitle: d.workspaceTitle || '未分组',
        label: collabLabel({ sessionId: d.sessionId, title: d.title, workspaceTitle: d.workspaceTitle || '未分组' }),
        orphan,
      };
    });
    // The session list has no top-level title field; ask sessionQuery title snapshots for any missing titles.
    const missing = items.filter((it) => !it.title).map((it) => it.sessionId);
    if (missing.length && ctx.sessionQuery && typeof ctx.sessionQuery.readTitleSnapshots === 'function') {
      for (let i = 0; i < missing.length; i += 32) {
        const batch = missing.slice(i, i + 32);
        let resolved = []; try { resolved = await ctx.sessionQuery.readTitleSnapshots(batch); } catch { /* titles optional */ }
        if (Array.isArray(resolved)) resolved.forEach((result, idx) => {
          if (!result || result.status !== 'fulfilled') return;
          const value = result.value || {};
          const title = typeof value.title === 'string' ? value.title : (value.title && value.title.title);
          if (!title) return;
          const id = result.sessionId || batch[idx];
          const it = items.find((x) => x.sessionId === id);
          if (it) { it.title = String(title); it.label = collabLabel({ sessionId: id, title: it.title, workspaceTitle: it.workspaceTitle }); }
        });
      }
    }
    for (const it of items) if (!it.title) it.title = '未命名会话';
    return { items, total: archiveIds.length, filteredTotal: items.length };
  }

  async function activeScheduleRefs(sessionId) {
    let svc = null;
    try { svc = typeof ctx.get === 'function' ? ctx.get('schedule') : null; } catch { /* optional service */ }
    if (!svc || typeof svc.list !== 'function') return { known: false, hits: [] };
    try {
      const res = await svc.list({ active: true });
      const items = Array.isArray(res) ? res : ((res && Array.isArray(res.items)) ? res.items : []);
      const hits = items.filter((t) => t && (t.sessionId === sessionId || (t.target && t.target.sessionId === sessionId) || (Array.isArray(t.involvedSessionIds) && t.involvedSessionIds.includes(sessionId))));
      return { known: true, hits: hits.map((t) => String(t.id || (t.record && t.record.id) || '')) };
    } catch (error) { return { known: false, hits: [], error: String(error && error.message || error) }; }
  }

  async function recycleDelete(sessionId) {
    const sid = String(sessionId || '');
    await refreshDescriptors();
    const d = descriptorCache.get(sid);
    if (!d || !d.archived) throw new CollabError('ARCHIVE_NOT_FOUND', '该会话不在归档集合中，不能从回收站删除。');
    if (ctx.agents.get(sid)) throw new CollabError('ARCHIVE_BUSY', '该会话有 live Agent / 正在运行，不能删除。');
    const activeStatuses = new Set(['pending_confirm', 'confirm_timeout', 'pending', 'delivered', 'in_progress', 'waiting']);
    const active = store.listRequests({ sessionId: sid }).filter((t) => activeStatuses.has(t.status));
    if (active.length) throw new CollabError('ARCHIVE_HAS_ACTIVE_THREADS', '该会话仍有未终态协作线程，先处理或取消后再删除。', { requests: active.map((t) => t.requestId) });
    const sched = await activeScheduleRefs(sid);
    if (sched.known && sched.hits.length) throw new CollabError('ARCHIVE_HAS_ACTIVE_SCHEDULE', '该会话仍被活跃的自动化任务引用，先暂停或删除这些任务后再删除。', { schedules: sched.hits });

    const art = recycleArtifacts(sid);
    const { sessionsRoot, projRoot, projFile, logDirs } = art;
    if (!logDirs.length && !fs.existsSync(projFile)) {
      // P3.1: archivedSessionIds can retain orphan ids after files went to quarantine.
      // Nothing to move: safely remove only the archive registration via the public
      // workspaceRegistry method, never touch .dsh files or the existing quarantine.
      let persistenceHas = false;
      try { const sp = typeof ctx.get === 'function' ? ctx.get('sessionPersistence') : null; if (sp && typeof sp.stat === 'function') persistenceHas = (await sp.stat(sid)) !== undefined; } catch { persistenceHas = false; }
      if (persistenceHas) throw new CollabError('ARCHIVE_DELETE_FAILED', '会话持久化仍存在该 session，但未找到日志/projcache 路径；未清理孤儿登记。');
      const quarantineMatches = findQuarantineMatches(sid);
      try {
        if (typeof ctx.workspaceRegistry.unarchiveSession !== 'function') throw new Error('workspaceRegistry.unarchiveSession 不可用');
        await ctx.workspaceRegistry.unarchiveSession(sid);
        if (d.workspaceId) {
          const wsObj = typeof ctx.workspaceRegistry.get === 'function' ? ctx.workspaceRegistry.get(d.workspaceId) : null;
          if (wsObj && typeof wsObj.detachSession === 'function') await wsObj.detachSession(sid);
        }
        await refreshDescriptors();
      } catch (error) {
        throw new CollabError('ARCHIVE_DELETE_FAILED', '清理孤儿归档登记失败：' + String(error && error.message || error));
      }
      try { if (typeof options.onRecycleDeleted === 'function') await options.onRecycleDeleted(sid); } catch (error) { warn('onRecycleDeleted failed', error); }
      try { if (typeof ctx.emit === 'function') ctx.emit('api-session/removed', sid); } catch (error) { warn('api-session/removed emit failed', error); }
      const auditFile = appendRecycleAudit({ action: 'orphan_archive_removed', sessionId: sid, quarantineMatches, title: d.title || '', workspaceId: d.workspaceId || '', reason: 'ARCHIVED_WITHOUT_ARTIFACTS' });
      return { deleted: true, orphan: true, removedArchiveRegistration: true, quarantineMatches: quarantineMatches.map((x) => x.quarantineId), auditFile, sessionId: sid };
    }
    for (const p of logDirs) if (!insideRoot(sessionsRoot, p)) throw new CollabError('ARCHIVE_DELETE_FAILED', '会话日志路径不在允许的 sessions 根内。');
    if (fs.existsSync(projFile) && !insideRoot(projRoot, projFile)) throw new CollabError('ARCHIVE_DELETE_FAILED', 'projcache 路径不在允许的根内。');

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const quarantineId = stamp + '/' + sid;
    const qroot = path.join(path.dirname(store.file), 'recycle');
    const qdir = path.join(qroot, stamp, sid);
    fs.mkdirSync(path.join(qdir, 'files'), { recursive: true });
    const entries = [];
    let idx = 0;
    const plan = [];
    for (const src of logDirs) plan.push({ src, kind: 'session-log' });
    if (fs.existsSync(projFile)) plan.push({ src: projFile, kind: 'session-projcache' });
    for (const item of plan) {
      const isDir = fs.statSync(item.src).isDirectory();
      const name = String(idx++) + '-' + item.kind + (isDir ? '' : '.json');
      const dest = path.join(qdir, 'files', name);
      entries.push({ kind: item.kind, isDirectory: isDir, originalPath: item.src, quarantinePath: dest });
    }
    // manifest is written with the intended final paths before moving (then verified)
    const manifest = {
      quarantineId, sessionId: sid, title: d.title || '', workspaceId: d.workspaceId, workspaceTitle: d.workspaceTitle || '',
      createdAt: new Date().toISOString(), entries: [],
    };
    for (const e of entries) {
      const m = e.isDirectory ? treeManifest(e.originalPath) : { files: [fileManifest(e.originalPath, path.dirname(e.originalPath))], ...(() => { const st=fs.statSync(e.originalPath); return { sha256: hashFile(e.originalPath), size: st.size }; })() };
      e.size = m.size; e.sha256 = m.sha256; e.files = m.files;
    }
    const moved = [];
    try {
      for (const e of entries) {
        try { fs.renameSync(e.originalPath, e.quarantinePath); }
        catch (error) {
          if (error && error.code === 'EXDEV') {
            fs.cpSync(e.originalPath, e.quarantinePath, { recursive: true, errorOnExist: true, force: false });
            const after = e.isDirectory ? treeManifest(e.quarantinePath) : { sha256: hashFile(e.quarantinePath), size: fs.statSync(e.quarantinePath).size };
            if (after.sha256 !== e.sha256) throw new Error('copy hash mismatch');
            fs.rmSync(e.originalPath, { recursive: true, force: true });
          } else throw error;
        }
        moved.push(e);
      }
      manifest.entries = entries;
      fs.writeFileSync(path.join(qdir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    } catch (error) {
      // best-effort rollback: move anything already moved back
      for (const e of moved.reverse()) { try { fs.renameSync(e.quarantinePath, e.originalPath); } catch {} }
      throw new CollabError('ARCHIVE_DELETE_FAILED', '隔离区移动失败，已尝试还原：' + String(error && error.message || error));
    }

    try {
      if (typeof ctx.workspaceRegistry.unarchiveSession === 'function') await ctx.workspaceRegistry.unarchiveSession(sid);
      if (d.workspaceId) {
        const wsObj = typeof ctx.workspaceRegistry.get === 'function' ? ctx.workspaceRegistry.get(d.workspaceId) : null;
        if (!wsObj || typeof wsObj.detachSession !== 'function') throw new Error('workspace detachSession 不可用');
        await wsObj.detachSession(sid);
      }
      await refreshDescriptors();
    } catch (error) {
      throw new CollabError('ARCHIVE_DELETE_FAILED', '文件已移入隔离区，但解除归档/摘除工作区失败：' + String(error && error.message || error) + '；隔离区：' + qdir);
    }
    try { if (typeof options.onRecycleDeleted === 'function') await options.onRecycleDeleted(sid); } catch (error) { warn('onRecycleDeleted failed', error); }
    try { if (typeof ctx.emit === 'function') ctx.emit('api-session/removed', sid); } catch (error) { warn('api-session/removed emit failed', error); }
    appendRecycleAudit({ action: 'quarantine_deleted', sessionId: sid, quarantineId, quarantinePath: qdir, title: d.title || '', workspaceId: d.workspaceId || '' });
    return { deleted: true, quarantineId, quarantinePath: qdir, sessionId: sid };
  }

  function filterLogs(query) {
    let list = store.listRequests({});
    const workspaceId = query.workspaceId ? String(query.workspaceId) : '';
    const status = query.status ? String(query.status) : '';
    const sessionId = query.sessionId ? String(query.sessionId) : '';
    const scope = query.scope || query.kind || '';
    if (workspaceId) list = list.filter((t) => t.from.workspaceId === workspaceId || t.to.workspaceId === workspaceId);
    if (status) list = list.filter((t) => t.status === status);
    if (sessionId) list = list.filter((t) => t.from.sessionId === sessionId || t.to.sessionId === sessionId);
    if (scope === 'same') list = list.filter((t) => t.from.workspaceId === t.to.workspaceId);
    if (scope === 'cross') list = list.filter((t) => t.from.workspaceId !== t.to.workspaceId);
    if (query.limit) list = list.slice(0, Math.max(0, Number(query.limit) || 0));
    return list;
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 256 * 1024) throw new CollabError('INVALID_INPUT', '请求内容过大。');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8') || '{}';
    try { return JSON.parse(text); } catch { throw new CollabError('INVALID_INPUT', '请求内容不是有效 JSON。'); }
  }

  function send(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  }

  /** /global-collab/api 的全部路由。调用方（index）已做 DSH Web 认证/来源检查。 */
  async function handleHttp(req, res) {
    const url = new URL(req.url || '/', 'http://dsh.local');
    const p = url.pathname;
    const base = '/global-collab/api';
    const method = String(req.method || 'GET').toUpperCase();
    const q = Object.fromEntries(url.searchParams.entries());
    try {
      if (p === base + '/recycle' && method === 'GET') { send(res, 200, { ok: true, ...(await recycleList(q.workspaceId)) }); return; }
      let mrec = p.match(/^\/global-collab\/api\/recycle\/([^/]+)\/delete$/);
      if (mrec && method === 'POST') { const out = await recycleDelete(decodeURIComponent(mrec[1])); send(res, 200, { ok: true, ...out }); return; }
      if (p === base + '/health' && method === 'GET') { send(res, 200, { ok: true, service: 'globalCollab' }); return; }
      if (p === base + '/state' && method === 'GET') { send(res, 200, { ok: true, state: stateSummary(q.workspaceId) }); return; }
      if (p === base + '/logs' && method === 'GET') { send(res, 200, { ok: true, logs: filterLogs(q) }); return; }
      if (p === base + '/wait-cancelled' && method === 'GET') { send(res, 200, { ok: true, items: store.listWaitCancelled(String(q.workspaceId || '')) }); return; }
      if (p === base + '/workspaces' && method === 'GET') {
        send(res, 200, { ok: true, workspaces: registryWorkspaces().map((reg) => ({ workspaceId: String(reg.id), title: reg.title || '', permissions: store.getPermissions(String(reg.id)), sessionIds: reg.sessionIds || [] })) });
        return;
      }
      let m = p.match(/^\/global-collab\/api\/workspaces\/([^/]+)\/permissions$/);
      if (m) {
        const wid = decodeURIComponent(m[1]);
        if (method === 'GET') { send(res, 200, { ok: true, workspaceId: wid, permissions: store.getPermissions(wid) }); return; }
        if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
          const body = await readBody(req);
          const patch = body && body.permissions && typeof body.permissions === 'object' ? body.permissions : body;
          const permissions = store.setPermissions(wid, patch || {});
          send(res, 200, { ok: true, workspaceId: wid, permissions });
          return;
        }
      }
      if (p === base + '/requests' && method === 'POST') {
        const body = await readBody(req);
        await refreshDescriptors();
        if (body && body.from && typeof body.from === 'object' && !body.from.workspaceId) {
          const d = descriptorCache.get(String(body.from.sessionId || ''));
          if (d) body.from.workspaceId = d.workspaceId;
        }
        if (body && body.to && typeof body.to === 'object' && !body.to.workspaceId) {
          const d = descriptorCache.get(String(body.to.sessionId || ''));
          if (d) body.to.workspaceId = d.workspaceId;
        }
        const t = await serviceCreateRequest(body);
        send(res, 200, { ok: true, request: t });
        return;
      }
      if (p === base + '/requests' && method === 'GET') {
        const filter = {};
        for (const k of ['status', 'workspaceId', 'sessionId']) if (q[k] !== undefined) filter[k] = q[k];
        if (q.limit !== undefined) filter.limit = Number(q.limit);
        send(res, 200, { ok: true, requests: store.listRequests(filter) });
        return;
      }
      if (p === base + '/pending-confirmations' && method === 'GET') {
        send(res, 200, { ok: true, pendingConfirmations: store.listPendingConfirmations(q.workspaceId) });
        return;
      }
      m = p.match(/^\/global-collab\/api\/requests\/([^/]+)$/);
      if (m && method === 'GET') {
        const t = store.getRequest(decodeURIComponent(m[1]));
        if (!t) { send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '协作线程不存在。' } }); return; }
        send(res, 200, { ok: true, request: t });
        return;
      }
      m = p.match(/^\/global-collab\/api\/requests\/([^/]+)\/(confirm|reject|cancel|retry)$/);
      if (m && method === 'POST') {
        const id = decodeURIComponent(m[1]); const verb = m[2]; const body = await readBody(req);
        if (verb === 'confirm') { send(res, 200, { ok: true, request: await ownerConfirm(id, { via: 'web', note: body.note }) }); return; }
        if (verb === 'reject') { send(res, 200, { ok: true, request: await ownerReject(id, { via: 'web' }) }); return; }
        if (verb === 'cancel') { send(res, 200, { ok: true, request: await ownerCancel(id, body.reason) }); return; }
        send(res, 200, { ok: true, request: await retryRequest(id) }); return;
      }
      m = p.match(/^\/global-collab\/api\/sessions\/([^/]+)\/inbox$/);
      if (m && method === 'GET') {
        const sid = decodeURIComponent(m[1]);
        const opts = {};
        if (q.afterSeq !== undefined) opts.afterSeq = Number(q.afterSeq);
        if (q.limit !== undefined) opts.limit = Number(q.limit);
        send(res, 200, { ok: true, inbox: store.getInbox(sid, opts) }); return;
      }
      m = p.match(/^\/global-collab\/api\/sessions\/([^/]+)\/inbox\/ack$/);
      if (m && method === 'POST') {
        const sid = decodeURIComponent(m[1]); const body = await readBody(req);
        send(res, 200, { ok: true, ack: store.ackInbox(sid, { receiptIds: body.receiptIds, throughSeq: body.throughSeq }) }); return;
      }
      send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未知的 /global-collab/api 路由。' } });
    } catch (error) {
      send(res, error instanceof CollabError ? 400 : 500, { ok: false, error: { code: error && error.code || 'INTERNAL', message: error && error.message || String(error) } });
    }
  }

  return {
    store,
    toolNames: ['global_collab_list', 'global_collab_read', 'global_collab_send', 'global_collab_reply', 'global_collab_cancel'],
    executeTool,
    awaitRecipientIdle,
    deliverRequestThread,
    deliverWaitCancelled,
    onSessionEvent,
    onAgentStatus,
    installListeners,
    refreshDescriptors,
    lookupSession,
    listSessions,
    readOwnerTurn,
    service: {
      createRequest: serviceCreateRequest,
      getRequest: serviceGetRequest,
      listRequests: serviceListRequests,
      listPendingConfirmations: serviceListPendingConfirmations,
      confirmPending: ownerConfirm,
      rejectPending: ownerReject,
      getInbox: serviceGetInbox,
      ackInbox: serviceAckInbox,
    },
    ownerConfirm, ownerReject, ownerCancel, retryRequest,
    stateSummary, filterLogs, handleHttp, recycleList, recycleDelete, recoverQueuedNotices,
    dispose() { disposed = true; },
    get descriptors() { return descriptorCache; },
  };
}
