import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';
import {
  createMemoryStore, MemoryError, DEFAULT_SETTINGS, KIND_LABELS, WORKSPACE_KINDS, shortText,
} from './lib/store.mjs';
import { Service } from '@deepseek-ai/cordis';
import { createCollabStore, createCollabSweeper } from './lib/collab.mjs';
import { createCollabHost } from './lib/collab-host.mjs';
import { workspaceDedupPlan, workspacePathKey, mergeWorkspaceAliases } from './lib/workspace-view.mjs';
import { runLegacyLocalCleanup } from './lib/legacy-cleanup.mjs';
import { resolveDataPaths, defaultMigrationBlocker } from './lib/data-paths.mjs';

export const name = 'dsh-global-cooperation';
export const inject = ['webServer', 'tools', 'skills', 'actionCards', 'workspaceRegistry', 'agents', 'commands', 'sessionTitle', 'sessionController', 'sessionQuery', 'sessions'];

const ACTION = 'global_memory_proposal';
const COLLAB_ACTION = 'global_collab_confirm';

class GlobalCollabService extends Service {
  constructor(ctx, host) {
    super(ctx, 'globalCollab');
    this.host = host;
  }
  createRequest(input) { return this.host.service.createRequest(input); }
  getRequest(id) { return this.host.service.getRequest(id); }
  listRequests(filter) { return this.host.service.listRequests(filter); }
  listPendingConfirmations(workspaceId) { return this.host.service.listPendingConfirmations(workspaceId); }
  confirmPending(requestId, actor) { return this.host.service.confirmPending(requestId, actor); }
  rejectPending(requestId, actor) { return this.host.service.rejectPending(requestId, actor); }
  getInbox(sessionId, options) { return this.host.service.getInbox(sessionId, options); }
  ackInbox(sessionId, input) { return this.host.service.ackInbox(sessionId, input); }
  // extras (not part of the 8-method §9.1 contract) used by the P2 host probe / owner API
  getPermissions(workspaceId) { return this.host.store.getPermissions(workspaceId); }
  setPermissions(workspaceId, patch) { return this.host.store.setPermissions(workspaceId, patch); }
  getSettings() { return this.host.store.getSettings(); }
  updateSettings(patch) { return this.host.store.updateSettings(patch); }
}

function collabTool(host, name, description, parameters) {
  return defineTool({
    name, description, parameters,
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) { return host.executeTool(name, args, exec); },
  });
}

const API_PREFIX = '/global-memory/api';
const SKILL_NAME = 'global-memory';
const FENCE = String.fromCharCode(96).repeat(3);

const SKILL_TEXT = [
  '# 全局记忆建议卡',
  '',
  '只在主人明确说“记一下”，或你刚完成一个阶段、做出可复用决策、解决一个值得留存的坑，或收到“压缩阈值/压缩后简报”的提示时使用本技能。',
  '不要在每个回合都提议。一个回合最多一张卡；技术流水账、原始聊天记录、临时状态、情绪和猜测不要提议。',
  '',
  '## 先看再提',
  '- 先调用 global_memory_list 查看全局项目和全局印象、当前工作区结论与项目阶段，避免重复。',
  '- 需要更新已有条目时，把已有 ID 放进候选的 text 中并在 brief 说明“更新”；不要让主人自己找 ID。',
  '- 只提炼可复用结论：技术实现方法、架构决策、项目进度、已确认的项目约束。',
  '',
  '## 写入哪里',
  '- global_project：全局项目概述，所有已启用工作区可读；一条只讲一个项目，默认不超过 120 字。',
  '- global_impression：主人稳定的操作习惯、偏好、基准要求；不要写具体项目的技术细节，默认不超过 120 字。',
  '- workspace：当前工作区自己的结论，默认不超过 400 字，适合进度、实现方法、改动历史。其他工作区默认看不到。',
  '- 涉及主人时统一称“主人”，不要用“你/我/他”等代词造成人称错位。',
  '',
  '## 卡片格式',
  '需要提出时，在最终回答末尾只放一个顶层的 action-card 代码块，内容为一个 JSON 对象：',
  '```action-card',
  '{"action":"global_memory_proposal","title":"记住这条项目结论？","brief":"点“记住”后才写入，可先修改内容。","details":{"items":[{"target":"workspace","kind":"progress","text":"已确定用 DSH 同源路由提供页面，不占用固定端口。"}]}}',
  '```',
  '',
  '规则：',
  '- items 是 1 到 4 条；每条只讲一件事，text 是完整的一句话。',
  '- target 只能是 global_project、global_impression、workspace。',
  '- workspace 条目可选 kind：project、progress、change、access、note；默认 note。',
  '- 只有要替其他工作区写入且当前工作区有权限时，workspace 条目才带 workspaceId；否则省略。',
  '- 来源会由系统自动记为当前会话的方括号标题，例如 [工作区命名]，不需要写进 text。',
  '- 卡片是提议，不是写入。只有主人点击“记住”后，插件才会保存。主人忽略或拒绝后不要反复追问。',
  '- 如果只是主人明确口头要求“把这条记下来”，可以直接调用 global_memory_save；但若涉及跨工作区、覆盖已有条目或需要主人先确认内容，仍应先出卡片。',
  '',
  '## 压缩相关',
  '- 收到压缩阈值提醒时：只看当前对话是否已有可复用结论；有就出卡，没有就继续任务。',
  '- 收到压缩后简报时：简报含全局项目和印象、当前工作区记忆与阶段；先利用这些信息继续工作，再判断是否有真正新增的结论。不要原样重复简报中的条目。',
  '',
  '## 权限与失败',
  '- 没权限时不要绕过，告诉主人到“全局记忆”页调整对应工作区权限。',
  '- 工具返回 NOT_FOUND、TOO_LONG、PERMISSION 等错误时，先读错误提示并停止同一调用，不要重复重试。',
].join('\n');

function errorText(error) {
  if (error instanceof MemoryError) return error.message;
  return error && error.message ? error.message : String(error);
}

function failure(error) {
  if (error instanceof MemoryError) {
    return '错误 ' + error.code + '：' + error.message + (error.hint ? ' 建议：' + error.hint : '');
  }
  return '错误 INTERNAL：操作未完成（' + errorText(error) + '）。请先读取当前状态，再决定是否重试；不要重复调用同一操作。';
}

function charsOf(text) { return Array.from(String(text || '')).length; }

function sourceLabel(source) {
  if (!source || !source.sessionId || source.sessionId === 'user') return '[主人]';
  const id = String(source.sessionId);
  return '[' + (source.title || '未命名会话') + ' · ' + id.slice(0, 8) + ']';
}

function sourceOf(agent, ctx, store) {
  let title = '';
  try { title = ctx.sessionTitle.get(agent.session)?.title || ''; } catch { /* title is optional */ }
  if (!title) title = store.sessionState(agent.id)?.title || '未命名会话';
  return { sessionId: agent.id, title };
}

function formatTime(iso) {
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  } catch { return String(iso || ''); }
}

function samePath(a, b) {
  return String(a || '').replace(/[\\/]+$/, '').toLowerCase() === String(b || '').replace(/[\\/]+$/, '').toLowerCase();
}

function hostnameOf(value) {
  if (typeof value !== 'string' || !value) return '';
  const v = value.trim().toLowerCase();
  if (v.startsWith('[')) { const end = v.indexOf(']'); return end > 0 ? v.slice(1, end) : v; }
  const colon = v.lastIndexOf(':');
  if (colon > 0 && v.indexOf(':') === colon) return v.slice(0, colon);
  return v;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const IP_LITERAL = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]+$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function apply(ctx, config = {}) {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const dataPaths = resolveDataPaths({ home, config, env: process.env });
  for (const warning of dataPaths.warnings) ctx.logger.warn('global-cooperation: 数据路径：%s', warning);
  const migrationBlocker = defaultMigrationBlocker(dataPaths);
  if (migrationBlocker) {
    ctx.logger.warn('global-cooperation: %s', migrationBlocker);
    const error = new Error(migrationBlocker);
    error.code = 'MIGRATION_REQUIRED';
    throw error;
  }
  const file = dataPaths.memoryFile;
  const collabFile = dataPaths.collabFile;
  ctx.logger.info('global-cooperation: 数据源 %s（%s）', dataPaths.source, dataPaths.dataDir);
  // CL1 one-time maintenance: a no-op unless the owner-confirmation trigger file exists.
  // It runs before the stores are constructed, so both stores load the verified final files.
  try {
    const cleanupRegs = registryWorkspaces();
    const cleanupPaths = {};
    for (const reg of cleanupRegs) {
      const dir = workspacePathOf(reg);
      if (dir) cleanupPaths[String(reg.id)] = dir;
    }
    const cleanup = runLegacyLocalCleanup({
      memoryFile: file, collabFile,
      registryIds: cleanupRegs.map((reg) => String(reg.id)), registryPaths: cleanupPaths,
    });
    if (cleanup.status === 'cleaned') {
      ctx.logger.info('global-cooperation: CL1 遗留清理完成（memory %s 条 / collab %s 行，备份 %s；恢复 %s）',
        cleanup.removedMemoryWorkspaceIds.length, cleanup.removedCollabWorkspaceIds.length, cleanup.backupDir, cleanup.recovered === true);
    } else if (cleanup.status === 'failed') {
      ctx.logger.warn('global-cooperation: CL1 遗留清理失败（stage=%s，restored=%s）：%s；issues=%s', cleanup.stage, cleanup.restored, cleanup.error || '', (cleanup.issues || []).join('；'));
    }
  } catch (error) {
    ctx.logger.warn('global-cooperation: CL1 遗留清理维护异常：%s', errorText(error));
  }
  const store = createMemoryStore(file);
  let collabStore = null;
  let collabHost = null;
  try {
    collabStore = createCollabStore({
      file: collabFile,
      lookupSession: (id) => (collabHost ? collabHost.lookupSession(id) : null),
      listSessions: () => (collabHost ? collabHost.listSessions() : []),
      readOwnerTurn: (id) => (collabHost ? collabHost.readOwnerTurn(id) : null),
    });
    collabHost = createCollabHost({
      ctx, store: collabStore, createUserMessage, titleOf: (id) => cachedTitle(id), logger: ctx.logger,
      onRecycleDeleted: (sessionId) => {
        try { store.forgetSession(sessionId); } catch (error) { ctx.logger.warn('global-cooperation: forgetSession failed after recycle: %s', errorText(error)); }
        try { titleCache.delete(sessionId); titleRequested.delete(sessionId); } catch { /* ignore */ }
      },
    });
  } catch (error) {
    ctx.logger.warn('global-cooperation: collab store init failed: %s', errorText(error));
    collabHost = null;
  }
  /** P4 close-out: run the one-time idleWake=true migration for canonical registry workspaces. */
  function ensureIdleWakeMigration() {
    try {
      if (!collabStore) return;
      const ids = registryWorkspaces().map((reg) => String(reg && reg.id)).filter(Boolean);
      if (!ids.length) return;
      const res = collabStore.migrateIdleWakeDefaultOn(ids);
      if (res && res.migrated) ctx.logger.info('global-cooperation: idleWake 一次性迁移完成（更新 %s 个规范工作区）', res.changed);
    } catch (error) { ctx.logger.warn('global-cooperation: idleWake 迁移失败：%s', errorText(error)); }
  }
  ensureIdleWakeMigration();

  const contextWindows = new Map();
  // 标题只用于页面展示，不能阻塞状态读取。历史会话的标题从日志折叠而来，代价很高：
  // 每个会话都要读取并解析完整日志，旧实现还每分钟清空缓存、让每次状态查询重读全部历史。
  // 因此这里把标题改成“内存缓存 + 一次后台分批补齐”，状态接口始终立即返回。
  const titleCache = new Map();
  const titleRequested = new Set();
  let titleHydrating = false;
  let closing = false;
  for (const [id, info] of Object.entries(store.data.sessions)) {
    if (info.title && info.title !== '未命名会话') titleCache.set(id, info.title);
  }

  function registryWorkspaces() {
    try { return ctx.workspaceRegistry.list(); } catch { return []; }
  }
  function workspacePathOf(reg) {
    let resolved = '';
    try {
      const envs = ctx.workspaceRegistry && ctx.workspaceRegistry.environments;
      if (envs && typeof envs.mainDirectory === 'function' && reg && reg.defaultEnvironmentId) resolved = envs.mainDirectory(reg.defaultEnvironmentId) || '';
    } catch { /* fall back to the registry field if present */ }
    return String(resolved || (reg && reg.path) || '');
  }
  function infoOf(reg) {
    const dir = workspacePathOf(reg);
    return { id: String(reg.id), name: reg.title || path.basename(dir) || String(reg.id), path: dir };
  }
  function ensureRegistryWorkspaces() {
    const regs = registryWorkspaces();
    for (const reg of regs) store.ensureWorkspace(infoOf(reg));
    return regs;
  }
  function workspaceForAgent(agent) {
    const regs = registryWorkspaces();
    const sid = agent.id;
    const cwd = agent.session?.header?.cwd || '';
    let reg = regs.find((w) => Array.isArray(w.sessionIds) && w.sessionIds.includes(sid))
      || regs.find((w) => cwd && samePath(workspacePathOf(w), cwd));
    if (!reg) {
      const key = 'local_' + createHash('sha1').update(String(cwd || sid)).digest('hex').slice(0, 10);
      reg = { id: key, title: path.basename(cwd || '') || '其他会话', path: cwd, sessionIds: [sid] };
    }
    return store.ensureWorkspace(infoOf(reg));
  }
  function ensureAgent(agent) {
    if (!agent) throw new MemoryError('NO_SESSION', '只能在会话中操作全局记忆。');
    const existed = Boolean(store.sessionState(agent.id));
    const ws = workspaceForAgent(agent);
    let title = '';
    try { title = ctx.sessionTitle.get(agent.session)?.title || ''; } catch { /* optional */ }
    if (!title) title = store.sessionState(agent.id)?.title || '未命名会话';
    else titleCache.set(agent.id, title);
    const info = store.ensureSession(ws.id, agent.id, title, !existed);
    return { ws, info };
  }
  function saveSessionTitle(agent, title) {
    if (!agent || !title) return;
    try { ensureAgent(agent); } catch { /* best effort */ }
    titleCache.set(agent.id, title);
    store.setSessionTitle(agent.id, title);
  }
  function disabledError() {
    return new MemoryError('WORKSPACE_DISABLED', '当前工作区没有开启全局记忆共享。', '请主人打开侧栏“全局记忆” → 工作区，勾选“参与共享”并保存权限。');
  }
  function checkEnabled(ws) { if (!ws || !ws.enabled) throw disabledError(); }
  function readGlobalAllowed(ws) { return Boolean(ws && ws.enabled && ws.permissions.readGlobal); }
  function writeGlobalAllowed(ws) { return Boolean(ws && ws.enabled && ws.permissions.writeGlobal); }
  function canReadOther(current, target) {
    return Boolean(current && target && current.enabled && target.enabled && current.permissions.readOthers);
  }
  function canWriteOther(current, target) {
    return Boolean(current && target && current.enabled && target.enabled && current.permissions.writeOthers);
  }
  function sourceOfAgent(agent) { return sourceOf(agent, ctx, store); }

  function enqueueEntry(lines, entry) {
    lines.push('  - [' + entry.id + '] ' + entry.text + '（来源：' + sourceLabel(entry.source) + '，更新：' + formatTime(entry.updatedAt) + '）');
  }
  function formatGlobal(lines, ws) {
    if (!readGlobalAllowed(ws)) {
      lines.push('全局项目/印象：当前工作区未开启读取权限（或未参与共享）。');
      return;
    }
    lines.push('全局项目（所有已启用工作区共享）：');
    if (store.data.global.projects.length === 0) lines.push('  （空）');
    else for (const entry of store.data.global.projects) enqueueEntry(lines, entry);
    lines.push('全局印象（只写主人稳定的习惯、偏好和基准要求）：');
    if (store.data.global.impressions.length === 0) lines.push('  （空）');
    else for (const entry of store.data.global.impressions) enqueueEntry(lines, entry);
  }
  function formatWorkspace(lines, ws, includePending = false) {
    lines.push('工作区「' + ws.name + '」 ID：' + ws.id);
    lines.push('记忆结论：');
    if (ws.memories.length === 0) lines.push('  （空）');
    else for (const entry of ws.memories) {
      lines.push('  - [' + entry.id + '] ' + (KIND_LABELS[entry.kind] || '结论') + '：' + entry.text + '（来源：' + sourceLabel(entry.source) + '，更新：' + formatTime(entry.updatedAt) + '）');
    }
    lines.push('项目阶段总览（可由此处勾选：由审批人会话打勾；没有审批人时仅同工作区允许勾选）：');
    if (ws.stages.length === 0) lines.push('  （空）');
    else for (const stage of ws.stages) {
      const approvers = stage.approvers.length ? stage.approvers.map((a) => '[' + (a.title || a.sessionId) + ' · ' + a.sessionId.slice(0, 8) + ']').join('、') : '（未指定）';
      lines.push('  - [' + stage.id + '] ' + (stage.status === 'done' ? '[x]' : '[ ]') + ' ' + stage.title + (stage.note ? ' — ' + stage.note : '') + '。审批人：' + approvers);
    }
    if (includePending) lines.push('待注入改动：' + ws.pending.length + ' 条（仅成员会话会在下一轮收到，内容不向模型展开）。');
  }
  function listText(agent, args) {
    const { ws: current } = ensureAgent(agent);
    checkEnabled(current);
    const target = args.workspace_id ? store.getWorkspace(args.workspace_id) : current;
    if (!target) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区 ' + args.workspace_id + ' 不存在。', '先不带 workspace_id 调用 global_memory_list，查看当前工作区和可读工作区。');
    if (target.id !== current.id) {
      if (!canReadOther(current, target)) throw new MemoryError('PERMISSION', '当前工作区不能读取其他工作区的独立记忆。', '请主人到“全局记忆”页的当前工作区设置里开启“读取其他工作区”。');
      store.recordAccess(target.id, 'read', sourceOfAgent(agent), '查看工作区记忆');
      store.write();
    }
    const lines = ['全局记忆快照'];
    formatGlobal(lines, current);
    if (target.id !== current.id) lines.push('以下是另一个工作区的独立记忆（仅本次获准读取，不会自动发给其他工作区）：');
    formatWorkspace(lines, target, target.id === current.id);
    const others = registryWorkspaces().map((w) => store.getWorkspace(String(w.id))).filter((w) => w && w.id !== current.id && w.enabled);
    if (current.permissions.readOthers && others.length) {
      lines.push('可读取的其他工作区：' + others.map((w) => w.id + '「' + w.name + '」').join('、'));
    } else if (current.enabled) {
      lines.push('可读取的其他工作区：当前未开启读取权限（不能读取）。');
    }
    return lines.join('\n');
  }
  function resolveTargetWorkspace(current, args, write) {
    const targetId = args.workspace_id || current.id;
    const target = store.getWorkspace(targetId);
    if (!target) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区 ' + targetId + ' 不存在。', '先调用 global_memory_list 查看当前工作区 ID。');
    if (target.id === current.id) { checkEnabled(target); return target; }
    checkEnabled(current);
    if (write ? !canWriteOther(current, target) : !canReadOther(current, target)) {
      throw new MemoryError('PERMISSION', write ? '当前工作区不能写其他工作区的独立记忆。' : '当前工作区不能读取其他工作区的独立记忆。', '请主人到“全局记忆”页的当前工作区设置里调整对应权限。');
    }
    if (!target.enabled) throw new MemoryError('WORKSPACE_DISABLED', '目标工作区没有开启全局记忆共享。');
    return target;
  }
  function listTool() {
    return defineTool({
      name: 'global_memory_list',
      description: '查看全局项目、全局印象，以及当前（或获准查看的另一个）工作区的结论和项目阶段总览。只读；返回的短 ID 用于更新或勾选。',
      parameters: {
        workspace_id: { type: 'string', description: '可选：要查看的其他工作区 ID。省略时查看当前工作区；需要当前工作区有读取其他工作区的权限。' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        try {
          if (exec.agent.session.header.origin === 'subagent') throw new MemoryError('SUBAGENT', '子会话不参与全局记忆的读写。');
          return listText(exec.agent, args);
        } catch (error) { return failure(error); }
      },
    });
  }
  function saveTool() {
    return defineTool({
      name: 'global_memory_save',
      description: '新增或改写一条记忆。仅在主人明确要求保存时直接使用；想主动建议时先加载 global-memory 技能并用 action-card 征求点击确认。scope 为 global_project/global_impression/workspace；传 id 为改写，不传为新增。',
      parameters: {
        scope: { type: 'string', required: true, enum: ['global_project', 'global_impression', 'workspace'], description: 'global_project=全局项目概述；global_impression=主人稳定印象；workspace=当前或获准写入的工作区独立结论。' },
        text: { type: 'string', required: true, description: '一句话结论；默认全局最多 120 字，工作区最多 400 字，实际上限以页面设置为准。不要用“你/我/他”指代主人。' },
        id: { type: 'string', description: '已有条目 ID；省略则新增。必须先 global_memory_list 查证，不要凭记忆猜 ID。' },
        kind: { type: 'string', enum: ['project', 'progress', 'change', 'access', 'note'], description: '仅 workspace 使用：project 项目概述、progress 进度结论、change 改动方法、access 跨区记录、note 补充结论。' },
        workspace_id: { type: 'string', description: '仅 scope=workspace 时可选：目标工作区 ID；省略为当前工作区。写其他工作区需要“写其他工作区”权限。' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        try {
          if (exec.agent.session.header.origin === 'subagent') throw new MemoryError('SUBAGENT', '子会话不参与全局记忆的读写。');
          const { ws: current } = ensureAgent(exec.agent);
          checkEnabled(current);
          let targetWs;
          if (args.scope === 'workspace') {
            targetWs = resolveTargetWorkspace(current, args, true);
          } else {
            if (args.workspace_id) throw new MemoryError('INVALID_ARGUMENT', 'scope 为全局时不要传 workspace_id。');
            if (!writeGlobalAllowed(current)) throw new MemoryError('PERMISSION', '当前工作区没有写全局记忆的权限。', '请主人到“全局记忆”页的当前工作区设置里开启“写全局”。');
          }
          const entry = store.saveEntry({
            scope: args.scope,
            workspaceId: targetWs ? targetWs.id : undefined,
            id: args.id,
            kind: args.kind,
            text: args.text,
            source: sourceOfAgent(exec.agent),
          });
          if (targetWs && targetWs.id !== current.id) {
            store.recordAccess(targetWs.id, args.id ? 'update' : 'add', sourceOfAgent(exec.agent), (args.id ? '更新' : '新增') + '：' + shortText(entry.text));
            store.write();
          }
          const where = args.scope === 'workspace' ? '工作区「' + targetWs.name + '」' : (args.scope === 'global_project' ? '全局项目' : '全局印象');
          return (args.id ? '已更新' : '已新增') + ' ' + where + ' 条目，ID：' + entry.id + '。长度 ' + charsOf(entry.text) + ' 字。';
        } catch (error) { return failure(error); }
      },
    });
  }
  function deleteTool() {
    return defineTool({
      name: 'global_memory_delete',
      description: '删除一条已存在的记忆。必须先 global_memory_list 取得 ID；ID 不存在时不要重复调用。',
      parameters: {
        scope: { type: 'string', required: true, enum: ['global_project', 'global_impression', 'workspace'], description: '要删除的条目所属范围。' },
        id: { type: 'string', required: true, description: '已存在的条目 ID。' },
        workspace_id: { type: 'string', description: '仅 scope=workspace 时可选：目标工作区 ID；省略为当前工作区。' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        try {
          if (exec.agent.session.header.origin === 'subagent') throw new MemoryError('SUBAGENT', '子会话不参与全局记忆的读写。');
          const { ws: current } = ensureAgent(exec.agent);
          checkEnabled(current);
          let targetWs;
          if (args.scope === 'workspace') {
            targetWs = resolveTargetWorkspace(current, args, true);
          } else if (!writeGlobalAllowed(current)) {
            throw new MemoryError('PERMISSION', '当前工作区没有写全局记忆的权限。', '请主人到“全局记忆”页的当前工作区设置里开启“写全局”。');
          }
          const removed = store.removeEntry({ scope: args.scope, workspaceId: targetWs ? targetWs.id : undefined, id: args.id, source: sourceOfAgent(exec.agent) });
          if (targetWs && targetWs.id !== current.id) {
            store.recordAccess(targetWs.id, 'remove', sourceOfAgent(exec.agent), '删除：' + shortText(removed.text));
            store.write();
          }
          return '已删除条目 ' + removed.id + '（' + shortText(removed.text, 40) + '）。';
        } catch (error) { return failure(error); }
      },
    });
  }
  function stageTool() {
    return defineTool({
      name: 'global_memory_stage',
      description: '维护当前（或获准写入的）工作区的项目阶段总览：add/update/remove，以及由审批人会话 check/uncheck 标记完成。阶段不是待办本，不带时间或提醒。',
      parameters: {
        action: { type: 'string', required: true, enum: ['add', 'update', 'remove', 'check', 'uncheck'], description: '阶段操作。check=标记完成，uncheck=重新打开。' },
        workspace_id: { type: 'string', description: '可选：目标工作区 ID；省略为当前工作区。写其他工作区需要“写其他工作区”权限。' },
        stage_id: { type: 'string', description: 'update/remove/check/uncheck 时必填，来自 global_memory_list。' },
        title: { type: 'string', description: 'add 时必填；update 时可选。阶段标题，例如“P1 框架搭建”。' },
        note: { type: 'string', description: '可选：阶段的一句补充说明。' },
        approvers: { type: 'array', items: { type: 'string' }, description: '可选：允许打勾的会话 ID 列表；add/update 时使用。为空表示同工作区会话均可打勾。' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        try {
          if (exec.agent.session.header.origin === 'subagent') throw new MemoryError('SUBAGENT', '子会话不参与全局记忆的读写。');
          const { ws: current } = ensureAgent(exec.agent);
          checkEnabled(current);
          const target = resolveTargetWorkspace(current, args, true);
          const needsId = args.action !== 'add';
          if (needsId && !args.stage_id) throw new MemoryError('MISSING_ID', '这个操作需要 stage_id。', '先调用 global_memory_list 查看阶段 ID；不要重复调用。');
          let existing = null;
          if (needsId) {
            existing = target.stages.find((s) => s.id === args.stage_id);
            if (!existing) throw new MemoryError('NOT_FOUND', '阶段 ' + args.stage_id + ' 不存在。', '先调用 global_memory_list 查最新阶段 ID；不要重复重试。');
          }
          if (args.action === 'check' || args.action === 'uncheck') {
            if (existing.approvers.length > 0 && !existing.approvers.some((a) => a.sessionId === exec.agent.id)) {
              const names = existing.approvers.map((a) => '[' + (a.title || a.sessionId) + ']').join('、');
              throw new MemoryError('NOT_APPROVER', '这个阶段只允许审批人会话打勾：' + names + '。', '如果主人要换审批人，请到“全局记忆”页编辑阶段。');
            }
            if (existing.approvers.length === 0 && target.id !== current.id) {
              throw new MemoryError('NOT_APPROVER', '未指定审批人的阶段只允许本工作区会话打勾。');
            }
          }
          const stage = store.stageAction({
            workspaceId: target.id, action: args.action, stageId: args.stage_id,
            title: args.title, note: args.note, approvers: args.approvers,
            source: sourceOfAgent(exec.agent),
          });
          if (target.id !== current.id) {
            store.recordAccess(target.id, 'stage_' + args.action, sourceOfAgent(exec.agent), (args.action === 'add' ? '新增' : args.action === 'update' ? '更新' : args.action === 'remove' ? '移除' : args.action === 'check' ? '完成' : '重开') + '阶段：' + stage.title);
            store.write();
          }
          if (args.action === 'check') return '已把阶段「' + stage.title + '」标记为完成（审批人来源已记录）。';
          if (args.action === 'uncheck') return '已把阶段「' + stage.title + '」重新打开。';
          return '已' + (args.action === 'add' ? '新增' : args.action === 'update' ? '更新' : '移除') + '阶段，ID：' + stage.id + '，标题：' + stage.title + '。';
        } catch (error) { return failure(error); }
      },
    });
  }

  function buildBrief(ws, reason = 'compact') {
    const heading = reason === 'new' ? '新会话首轮简报' : '压缩后简报';
    const lines = ['【全局共享记忆 · ' + heading + '】（只注入这一次，后续不会每轮重复）'];
    if (readGlobalAllowed(ws)) {
      lines.push('全局项目：');
      if (!store.data.global.projects.length) lines.push('- （空）'); else for (const e of store.data.global.projects) lines.push('- ' + e.text);
      lines.push('全局印象：');
      if (!store.data.global.impressions.length) lines.push('- （空）'); else for (const e of store.data.global.impressions) lines.push('- ' + e.text);
    } else {
      lines.push('全局项目/印象：当前工作区未开启读取权限，故不注入。');
    }
    lines.push('当前工作区「' + ws.name + '」结论（最近 30 条）：');
    const memories = ws.memories.slice(-30);
    if (!memories.length) lines.push('- （空）'); else for (const e of memories) lines.push('- ' + (KIND_LABELS[e.kind] || '结论') + '：' + e.text + '（' + sourceLabel(e.source) + '）');
    lines.push('项目阶段总览：');
    const stages = ws.stages.slice(-30);
    if (!stages.length) lines.push('- （空）'); else for (const s of stages) lines.push('- ' + (s.status === 'done' ? '[x]' : '[ ]') + ' ' + s.title + (s.note ? ' — ' + s.note : '') + (s.approvers.length ? '（审批人：' + s.approvers.map((a) => '[' + a.title + ']').join('、') + '）' : ''));
    lines.push('如本轮出现真正新增、可复用的结论，先加载 global-memory 技能，再在最终回答末尾用一张记忆建议卡提出；没有就不要提。不要原样复述这份简报。');
    return lines.join('\n');
  }

  function buildChangeNotice(entries) {
    const lines = ['【本工作区新改动 · 只读提醒】以下改动由上一位会话或主人写入；不要原样复述，也不要因此修改其他工作区。'];
    for (const e of entries) lines.push('- [' + formatTime(e.at) + '] ' + sourceLabel(e.source) + '：' + e.summary);
    return lines.join('\n');
  }

  function takeInjection(agent) {
    if (closing || !agent) return null;
    if (agent.session.header.origin === 'subagent') return null;
    const { ws, info } = ensureAgent(agent);
    if (!ws.enabled) return null;
    const pending = store.pendingFor(ws.id, agent.id);
    const needsBrief = info?.needsBrief === true;
    const briefReason = info?.briefReason === 'new' ? 'new' : 'compact';
    const thresholdPending = info?.thresholdPending === true;
    if (!pending.length && !needsBrief && !thresholdPending) return null;
    const parts = [];
    if (needsBrief) parts.push(buildBrief(ws, briefReason));
    if (pending.length) parts.push(buildChangeNotice(pending));
    if (thresholdPending) parts.push('【压缩阈值提醒】当前上下文的用量已接近压缩阈值。若已有可复用的阶段结论，请在收尾前考虑用一张记忆建议卡提出（按 global-memory 技能格式）；没有新结论就继续当前任务。');
    if (!parts.length) return null;
    store.markDelivered(ws.id, agent.id);
    if (needsBrief) store.consumeBrief(agent.id);
    if (thresholdPending) store.setThresholdPending(agent.id, false);
    return createUserMessage({
      source: { kind: 'global-memory' },
      content: [{ type: 'text', text: parts.join('\n\n') }],
    });
  }

  ctx.on('agent/created', ({ agent, source }) => {
    if (!agent || agent.session.header.origin === 'subagent') return;
    try {
      ensureAgent(agent);
      saveSessionTitle(agent, ctx.sessionTitle.get(agent.session)?.title || '');
      // 只有真正新建或清空重建的会话才需要首轮简报；打开历史会话（resume）不应重复注入。
      // 标记存进存档，保证进程重启后仍未发出的首轮简报不会丢。
      if (source === 'startup' || source === 'clear') store.setNeedsBrief(agent.id, true, 'new');
    } catch (error) { ctx.logger.warn('global-cooperation: cannot register new session: %s', errorText(error)); }
  });

  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next();
    if (decision.kind === 'reject' || signal.aborted || closing) return decision;
    try {
      const message = takeInjection(agent);
      if (!message) return decision;
      return { ...decision, messages: [...decision.messages, message] };
    } catch (error) {
      ctx.logger.warn('global-cooperation: cannot inject pending context: %s', errorText(error));
      return decision;
    }
  }, { prepend: true });

  ctx.on('session/event', (session, event) => {
    if (closing) return;
    try {
      if (event.type === 'session/title') {
        const agent = ctx.agents.get(session.id);
        if (agent && agent.session.header.origin !== 'subagent') {
          titleCache.set(session.id, event.data.title);
          saveSessionTitle(agent, event.data.title);
        }
        return;
      }
      if (event.type === 'request/context') {
        const win = Number(event.data?.contextWindow);
        if (Number.isFinite(win) && win > 0) contextWindows.set(session.id, win);
        return;
      }
      const agent = ctx.agents.get(session.id);
      if (!agent || agent.session.header.origin === 'subagent') return;
      if (event.type === 'compaction/end') {
        const { ws } = ensureAgent(agent);
        if (ws.enabled) store.afterCompaction(agent.id);
        return;
      }
      if (event.type === 'assistant/message') {
        const usage = event.data?.usage;
        const win = contextWindows.get(session.id) || Number(store.sessionState(session.id)?.contextWindow) || 0;
        if (!usage || !win) return;
        const total = Number.isFinite(usage.totalTokens) ? usage.totalTokens
          : Number(usage.inputTokens || 0) + Number(usage.outputTokens || 0) + Number(usage.cacheReadTokens || 0) + Number(usage.cacheWriteTokens || 0);
        const ratio = total / win;
        const { ws, info } = ensureAgent(agent);
        if (!ws.enabled || info?.thresholdReminded) return;
        if (ratio >= Number(store.data.settings.compactionRemindRatio || 0.6)) {
          store.setThresholdPending(agent.id, true);
          store.markThresholdReminded(agent.id);
        }
      }
    } catch (error) { ctx.logger.warn('global-cooperation: session event handling failed: %s', errorText(error)); }
  });

  // The action-card schema is intentionally tiny: the shared service only calls safeParse and reads success/data.
  const cardDetailsSchema = {
    safeParse(input) {
      if (!input || typeof input !== 'object' || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 4) {
        return { success: false, error: new Error('items 必须是 1–4 条') };
      }
      const items = [];
      for (const raw of input.items) {
        const target = raw?.target;
        if (!['global_project', 'global_impression', 'workspace'].includes(target)) {
          return { success: false, error: new Error('target 无效') };
        }
        const text = String(raw?.text || '').trim();
        if (!text) return { success: false, error: new Error('text 不能为空') };
        const item = { target, text };
        if (raw?.workspaceId) item.workspaceId = String(raw.workspaceId);
        if (raw?.kind) item.kind = String(raw.kind);
        items.push(item);
      }
      return { success: true, data: { items } };
    },
  };

  function validateProposalItems(items, current) {
    if (!Array.isArray(items) || items.length < 1 || items.length > 4) throw new MemoryError('INVALID_PROPOSAL', '一张卡片只能包含 1–4 条记忆。');
    for (const item of items) {
      if (!['global_project', 'global_impression', 'workspace'].includes(item.target)) throw new MemoryError('INVALID_PROPOSAL', '卡片中的 target 无效，请到页面手动编辑。');
      const text = String(item.text || '').trim();
      if (!text) throw new MemoryError('INVALID_PROPOSAL', '卡片中存在空内容，请先修改再点“记住”。');
      if (item.target === 'workspace') {
        const target = item.workspaceId ? store.getWorkspace(item.workspaceId) : current;
        if (!target) throw new MemoryError('WORKSPACE_NOT_FOUND', '卡片指向的工作区不存在，请到页面手动处理。');
        if (target.id !== current.id) {
          if (!canWriteOther(current, target)) throw new MemoryError('PERMISSION', '当前工作区不能写这个工作区的记忆，卡片未保存。');
        } else checkEnabled(current);
        if (charsOf(text) > store.data.settings.workspaceMaxChars) throw new MemoryError('TOO_LONG', '工作区记忆超过 ' + store.data.settings.workspaceMaxChars + ' 字，卡片未保存。', '请先改短，或让主人调整字数上限。');
      } else {
        if (!writeGlobalAllowed(current)) throw new MemoryError('PERMISSION', '当前工作区没有写全局记忆的权限，卡片未保存。');
        if (charsOf(text) > store.data.settings.globalMaxChars) throw new MemoryError('TOO_LONG', '全局记忆超过 ' + store.data.settings.globalMaxChars + ' 字，卡片未保存。', '请先改短，或让主人调整字数上限。');
      }
    }
  }

  ctx.actionCards.register({
    action: ACTION,
    details: cardDetailsSchema,
    verbs: { remember: { global: true } },
    openPhases: [],
    statusGuidance: 'saved 表示主人点击后这些记忆已写入；不要再次提议相同条目。dismissed 表示主人没有采纳，除非主人再次明确要求，否则不要重复提议。',
    statusFields: ['count'],
    async act(agent, proposal, verb, payload) {
      try {
        if (verb !== 'remember') return { status: 'refused', reason: 'unavailable' };
        const parsed = cardDetailsSchema.safeParse(payload && payload.items ? { items: payload.items } : proposal.details);
        if (!parsed.success) return { status: 'refused', reason: 'invalid-item' };
        const { ws: current } = ensureAgent(agent);
        checkEnabled(current);
        validateProposalItems(parsed.data.items, current);
        const source = sourceOfAgent(agent);
        const saved = [];
        for (const item of parsed.data.items) {
          const entry = store.saveEntry({
            scope: item.target,
            workspaceId: item.target === 'workspace' ? (item.workspaceId || current.id) : undefined,
            kind: item.kind,
            text: item.text,
            source,
          });
          saved.push(entry);
        }
        const data = { count: saved.length };
        ctx.actionCards.record(agent, { cardId: proposal.cardId, action: ACTION, phase: 'saved', data });
        return { status: 'settled', decision: { cardId: proposal.cardId, action: ACTION, phase: 'saved', data } };
      } catch (error) {
        if (error instanceof MemoryError) {
          return { status: 'refused', reason: error.message };
        }
        ctx.logger.warn('global-cooperation: action card save failed: %s', errorText(error));
        return { status: 'refused', reason: 'save-failed' };
      }
    },
  });

  const skillCandidate = {
    name: SKILL_NAME,
    description: '在项目阶段完成、关键决策或压缩阈值/压缩后，向主人提出一条简洁记忆建议卡。仅在需要主动建议或主人要求整理时加载。',
    provider: 'dsh-global-cooperation', source: 'bundled', rank: 100, locator: null,
    invocation: { modelInvocable: true, userInvocable: false },
  };
  try {
    ctx.skills.registerProvider(ctx.actionCards.skillProvider(skillCandidate, async (_candidate, options) => {
      options?.signal?.throwIfAborted?.();
      const { rank: _rank, locator: _locator, ...summary } = skillCandidate;
      return { ...summary, content: SKILL_TEXT };
    }));
  } catch (error) { ctx.logger.warn('global-cooperation: skill registration failed: %s', errorText(error)); }

  ctx.tools.register(listTool());
  ctx.tools.register(saveTool());
  ctx.tools.register(deleteTool());
  ctx.tools.register(stageTool());

  if (collabHost) {
    try {
      ctx.tools.register(collabTool(collabHost, 'global_collab_list',
        '列出可派活的普通主会话目标（默认 scope=targets），或列当前会话参与的协作线程（scope=threads）。只列 origin 缺省的普通主会话（含普通 fork），不列 side/rewind/subagent/归档。',
        {
          scope: { type: 'string', enum: ['targets', 'threads'], description: 'targets=可派活目标（默认）；threads=当前会话参与的线程' },
          workspaceId: { type: 'string', description: '可选：按工作区 ID 过滤' },
          query: { type: 'string', description: '可选：按标题 / 短 ID / sessionId / 工作区标题过滤（targets）' },
          status: { type: 'string', description: '可选：按线程状态过滤（threads）' },
        }));
      ctx.tools.register(collabTool(collabHost, 'global_collab_read',
        '读取一条协作线程的详情（requestId 或 threadId）；不给 ID 或 inbox:true 时返回当前会话收件箱、参与线程与本工作区等待取消摘要。只有线程参与者可以读取。目标方的回复只写入线程、不会自动推送；发起方用本工具（或页面）主动查看。',
        {
          requestId: { type: 'string', description: '可选：协作请求 ID' },
          threadId: { type: 'string', description: '可选：协作线程 ID' },
          inbox: { type: 'boolean', description: '可选：true 时看当前会话收件箱' },
        }));
      ctx.tools.register(collabTool(collabHost, 'global_collab_send',
        '向可派活的主会话发送协作请求。直接返回目标会话信息（sessionId、短ID、标题、工作区、live/agent 状态）、requestId/threadId、授权方式与 delivery 状态。自动按 P1 授权规则判定：未授权会返回 pending_confirm（不是错误），并在返回值中给出要附在最终回答末尾的 global_collab_confirm action-card。目标忙碌时本次工具会等待目标空闲后注入。目标回复不会自动唤醒或注入发起方；需要时用 global_collab_read 或页面查看。必须提供 idempotencyKey 与完整请求内容。',
        {
          toSessionId: { type: 'string', required: true, description: '目标会话的 sessionId（来自 global_collab_list）' },
          title: { type: 'string', required: true, description: '请求标题' },
          brief: { type: 'string', required: true, description: '请求说明（做什么、约束）' },
          acceptance: { type: 'array', items: { type: 'string' }, description: '可选：验收项数组' },
          ownerQuote: { type: 'string', description: '可选：当前主人轮次原话引用（跨区一次性授权用；须逐字包含并点名目标）' },
          idempotencyKey: { type: 'string', required: true, description: '调用方生成的幂等键；同一个键重复调用返回原线程' },
        }));
      ctx.tools.register(collabTool(collabHost, 'global_collab_reply',
        '回复当前会话参与的协作线程。目标（to）可用 accept / progress / clarify / result / fail 按需记录回复；发起方（from）只能在 waiting 状态用 answer 补充。目标回复只写入线程，不会自动唤醒或注入发起方；发起方的 answer 仍送达目标。会按授权校验角色与状态；重复 messageKey 返回原事件不重复。',
        {
          requestId: { type: 'string', required: true, description: '协作请求 ID' },
          kind: { type: 'string', required: true, enum: ['accept', 'progress', 'clarify', 'result', 'fail', 'answer'], description: '回复类型' },
          text: { type: 'string', required: true, description: '回复正文' },
          deliverables: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: ['path', 'branch', 'url', 'note'] }, ref: { type: 'string' }, description: { type: 'string' } }, additionalProperties: false }, description: '可选：交付物引用（path/branch/url/note），不搬运文件' },
          messageKey: { type: 'string', required: true, description: '调用方生成的幂等键；同线程同键返回原事件' },
        }));
      ctx.tools.register(collabTool(collabHost, 'global_collab_cancel',
        '取消当前会话作为发起方的协作线程（或主人从页面取消）。目标不能借 cancel 取消别人的任务；终态线程不能再回复。',
        {
          requestId: { type: 'string', required: true, description: '协作请求 ID' },
          reason: { type: 'string', description: '可选：取消原因' },
        }));

      const collabCardSchema = {
        safeParse(input) {
          if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !input.requestId.trim()) {
            return { success: false, error: new Error('requestId 必须是非空字符串') };
          }
          const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
          return { success: true, data: { requestId: input.requestId.trim(), requestTitle: text(input.requestTitle, 120), requestBrief: text(input.requestBrief, 4000), targetLabel: text(input.targetLabel, 300), ownerQuote: text(input.ownerQuote, 2000), reason: text(input.reason, 500), confirmPromptAt: text(input.confirmPromptAt, 64), expiresAt: text(input.expiresAt, 64), status: text(input.status, 40) } };
        },
      };
      ctx.actionCards.register({
        action: COLLAB_ACTION,
        details: collabCardSchema,
        verbs: { confirm: { global: true }, reject: { global: true } },
        openPhases: [],
        statusGuidance: 'confirmed 表示主人点击同意，请求已转入待发送流程；rejected 表示主人拒绝。不要重复确认，也不能由模型代点；以最终线程状态为准。',
        statusFields: ['requestId', 'status'],
        async act(agent, proposal, verb, payload) {
          try {
            const parsed = collabCardSchema.safeParse(payload && payload.requestId !== undefined ? payload : proposal.details);
            if (!parsed.success) return { status: 'refused', reason: 'invalid-card' };
            const id = parsed.data.requestId;
            if (verb === 'confirm') {
              const t = await collabHost.ownerConfirm(id, { via: 'web' });
              const data = { requestId: id, status: t.status };
              ctx.actionCards.record(agent, { cardId: proposal.cardId, action: COLLAB_ACTION, phase: 'confirmed', data });
              return { status: 'settled', decision: { cardId: proposal.cardId, action: COLLAB_ACTION, phase: 'confirmed', data } };
            }
            if (verb === 'reject') {
              const t = await collabHost.ownerReject(id, { via: 'web' });
              const data = { requestId: id, status: t.status };
              ctx.actionCards.record(agent, { cardId: proposal.cardId, action: COLLAB_ACTION, phase: 'rejected', data });
              return { status: 'settled', decision: { cardId: proposal.cardId, action: COLLAB_ACTION, phase: 'rejected', data } };
            }
            return { status: 'refused', reason: 'unavailable' };
          } catch (error) {
            if (error && typeof error.code === 'string') return { status: 'refused', reason: error.message || error.code };
            ctx.logger.warn('global-collab: action card failed: %s', errorText(error));
            return { status: 'refused', reason: 'action-failed' };
          }
        },
      });

      ctx.effect(() => collabHost.installListeners(), 'global-collab: listeners');
      ctx.effect(() => createCollabSweeper(collabStore, 30 * 1000), 'global-collab: sweeper');
      ctx.effect(() => () => { try { collabHost.dispose(); } catch { /* ignore */ } }, 'global-collab: dispose');
      new GlobalCollabService(ctx, collabHost);
      ctx.logger.info('global-collab: 已启动，数据文件 %s', collabFile);
    } catch (error) {
      try { fs.writeFileSync(path.join(path.dirname(collabFile), 'collab-registration-error.txt'), String(error && error.stack || error)); } catch { /* ignore */ }
      ctx.logger.warn('global-cooperation: collab registration failed: %s', errorText(error));
    }
  }

  function cachedTitle(id) {
    const agent = ctx.agents.get(id);
    if (agent) {
      try { const live = ctx.sessionTitle.get(agent.session)?.title; if (live) return live; } catch { /* optional */ }
    }
    return titleCache.get(id) || store.sessionState(id)?.title || '';
  }

  // 补齐历史标题不占请求路径：一次最多 8 个会话，等到页面下一轮刷新时自然显示。
  // 每个 ID 只尝试一次（失败也不重试），避免坏日志或超大日志导致每轮轮询都重读。
  function hydrateTitles(ids) {
    if (titleHydrating) return;
    const pending = Array.from(new Set(ids)).filter((id) => id && !titleRequested.has(id) && !titleCache.has(id));
    if (!pending.length) return;
    const sq = ctx.get('sessionQuery');
    for (const id of pending) titleRequested.add(id);
    if (!sq || typeof sq.readTitleSnapshots !== 'function') return;
    const workspaceById = new Map();
    for (const reg of registryWorkspaces()) for (const id of reg.sessionIds || []) workspaceById.set(id, String(reg.id));
    titleHydrating = true;
    void (async () => {
      const found = [];
      try {
        for (let i = 0; i < pending.length && !closing; i += 8) {
          const batch = pending.slice(i, i + 8);
          let results = [];
          try { results = await sq.readTitleSnapshots(batch); } catch { /* 标题失败不影响记忆读写 */ }
          results.forEach((result, index) => {
            if (result?.status !== 'fulfilled') return;
            const value = result.value || {};
            const title = typeof value.title === 'string' ? value.title : value.title?.title;
            if (title) {
              const id = result.sessionId || batch[index];
              titleCache.set(id, title);
              found.push({ id, title, workspaceId: workspaceById.get(id) || '' });
            }
          });
        }
      } finally {
        titleHydrating = false;
        try { store.cacheSessionTitles(found); } catch { /* 内存里的标题仍可用；下次启动再补 */ }
      }
    })();
  }

  function sessionTitles(ids) {
    const map = new Map();
    for (const [id, info] of Object.entries(store.data.sessions)) map.set(id, info.title || id);
    for (const id of ids) {
      const title = cachedTitle(id);
      if (title) map.set(id, title);
    }
    hydrateTitles(ids);
    return map;
  }

  async function buildState() {
    const regs = ensureRegistryWorkspaces();
    ensureIdleWakeMigration();
    const allSessionIds = new Set();
    for (const reg of regs) for (const id of reg.sessionIds || []) allSessionIds.add(id);
    const liveAgentIds = new Set((typeof ctx.agents.list === 'function' ? ctx.agents.list() : []).map((a) => a && a.id).filter(Boolean));
    const authoritativeSessionId = (id) => allSessionIds.has(id) || liveAgentIds.has(id);
    for (const id of Object.keys(store.data.sessions)) if (authoritativeSessionId(id)) allSessionIds.add(id);
    const titleMap = sessionTitles([...allSessionIds]);
    const registryIds = regs.map((reg) => String(reg.id));
    const registryPaths = {};
    for (const reg of regs) {
      const dir = workspacePathOf(reg) || (store.getWorkspace(String(reg.id)) || {}).path || '';
      if (dir) registryPaths[String(reg.id)] = dir;
    }
    const dedup = workspaceDedupPlan({ registryIds, registryPaths, storeWorkspaces: Object.values(store.data.workspaces) });
    const workspaceAliases = mergeWorkspaceAliases(store.data.workspaceAliases, dedup.aliases, registryIds);
    const hiddenLegacy = new Set(dedup.hiddenIds);
    const workspaces = [];
    const seen = new Set();
    const wsStateView = (wsObj, sessionIds) => {
      const view = { ...wsObj, sessions: sessionIds.map((id) => ({ id, title: titleMap.get(id) || store.sessionState(id)?.title || id, live: Boolean(ctx.agents.get(id)) })) };
      if (view.sessionCursors && typeof view.sessionCursors === 'object') view.sessionCursors = Object.fromEntries(Object.entries(view.sessionCursors).filter(([id]) => sessionIds.includes(id)));
      return view;
    };
    for (const reg of regs) {
      const ws = store.getWorkspace(String(reg.id)) || store.ensureWorkspace(infoOf(reg));
      seen.add(ws.id);
      const sessionIds = Array.from(new Set([...(reg.sessionIds || []), ...Object.entries(store.data.sessions).filter(([id, info]) => info.workspaceId === ws.id && authoritativeSessionId(id)).map(([id]) => id)]));
      workspaces.push(wsStateView(ws, sessionIds));
    }
    for (const ws of Object.values(store.data.workspaces)) {
      if (seen.has(ws.id) || hiddenLegacy.has(ws.id)) continue;
      const sessionIds = Object.entries(store.data.sessions).filter(([id, info]) => info.workspaceId === ws.id && authoritativeSessionId(id)).map(([id]) => id);
      workspaces.push(wsStateView(ws, sessionIds));
    }
    return {
      settings: store.data.settings,
      global: store.data.global,
      workspaces,
      workspaceAliases,
      updatedAt: store.data.updatedAt,
      file,
      defaults: DEFAULT_SETTINGS,
    };
  }

  async function commandMemory({ agent, rawInput }) {
    try {
      if (!agent || agent.session.header.origin === 'subagent') return { kind: 'error', text: '子会话不能使用 /memory。' };
      const input = String(rawInput || '').trim();
      if (input === 'organize' || input === '整理') {
        const text = '请整理当前工作区与全局记忆：先调用 global_memory_list，找出重复、冲突、过时或应合并的条目。需要改动时不要直接写入；先加载 global-memory 技能，再在最终回答末尾用一张 action-card 提出合并或改写建议。若没有需要整理的，就直接告诉主人。';
        agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }));
        return { kind: 'success', text: '已把整理请求发给当前会话；会先生成建议卡，等你点击确认后再改动。' };
      }
      return { kind: 'success', text: listText(agent, {}) };
    } catch (error) {
      return { kind: 'error', text: failure(error) };
    }
  }
  try {
    ctx.commands.register({
      name: 'memory',
      description: '查看全局项目、印象和当前工作区记忆；/memory organize 发出一次整理建议请求',
      input: { hint: '可留空查询；输入 organize 发出整理请求' },
      handler: commandMemory,
    });
  } catch (error) { ctx.logger.warn('global-cooperation: command registration failed: %s', errorText(error)); }

  function trustedHosts() {
    const out = [];
    try {
      const startup = ctx.get('webStartup');
      if (startup && Array.isArray(startup.trustedHosts)) for (const h of startup.trustedHosts) out.push(hostnameOf(h));
      if (startup?.host && startup.host !== '0.0.0.0' && startup.host !== '::') out.push(hostnameOf(startup.host));
    } catch { /* older host */ }
    try {
      const runtime = ctx.get('webRuntime');
      if (runtime && Array.isArray(runtime.trustedHosts)) for (const h of runtime.trustedHosts) out.push(hostnameOf(h));
    } catch { /* optional */ }
    return new Set([...LOOPBACK, ...out].filter(Boolean));
  }
  function trustedRequest(req) {
    const allowed = trustedHosts();
    const host = hostnameOf(req.headers?.host);
    if (!host) return false;
    let allowIpLiteral = false;
    try { allowIpLiteral = ctx.webServer && ctx.webServer.host === '0.0.0.0'; } catch { /* optional */ }
    const trusted = (name) => allowed.has(name) || (allowIpLiteral && IP_LITERAL.test(name));
    if (!trusted(host)) return false;
    const method = String(req.method || 'GET').toUpperCase();
    if (SAFE_METHODS.has(method)) return true;
    const origin = req.headers?.origin;
    if (origin === undefined || origin === null || origin === '') return true;
    if (origin === 'null') return false;
    try {
      const oh = hostnameOf(new URL(origin).host);
      return Boolean(oh && trusted(oh));
    } catch { return false; }
  }
  function sendJson(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  }
  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 256 * 1024) throw new MemoryError('BODY_TOO_LARGE', '请求内容过大。');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
    catch { throw new MemoryError('INVALID_JSON', '请求内容不是有效 JSON。'); }
  }

  async function handleAction(payload) {
    const action = String(payload?.action || '');
    const userSource = { sessionId: 'user', title: '主人' };
    if (action === 'entry.save') {
      const scope = payload.scope;
      if (!['global_project', 'global_impression', 'workspace'].includes(scope)) throw new MemoryError('INVALID_SCOPE', '未知的记忆范围。');
      if (scope === 'workspace') {
        const ws = store.getWorkspace(payload.workspaceId);
        if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。');
      }
      const entry = store.saveEntry({ scope, workspaceId: payload.workspaceId, id: payload.id, kind: payload.kind, text: payload.text, source: userSource });
      return { ok: true, entry, state: await buildState() };
    }
    if (action === 'entry.delete') {
      const scope = payload.scope;
      const removed = store.removeEntry({ scope, workspaceId: payload.workspaceId, id: payload.id, source: userSource });
      return { ok: true, removed, state: await buildState() };
    }
    if (action === 'workspace.enabled') {
      store.setWorkspaceEnabled(payload.workspaceId, payload.enabled);
      return { ok: true, state: await buildState() };
    }
    if (action === 'workspace.permissions') {
      store.setPermissions(payload.workspaceId, payload.permissions || {});
      return { ok: true, state: await buildState() };
    }
    if (action === 'stage.save') {
      const ws = store.getWorkspace(payload.workspaceId);
      if (!ws) throw new MemoryError('WORKSPACE_NOT_FOUND', '工作区不存在。');
      const ids = Array.isArray(payload.approvers) ? payload.approvers.map((a) => typeof a === 'string' ? a : a?.sessionId).filter(Boolean) : [];
      const reg = registryWorkspaces().find((w) => String(w.id) === String(payload.workspaceId));
      const allIds = Array.from(new Set([...ids, ...(reg?.sessionIds || []), ...ws.sessions ? Object.keys(ws.sessions) : []]));
      const titles = sessionTitles(allIds);
      const approvers = ids.map((id) => ({ sessionId: id, title: titles.get(id) || id }));
      const stage = store.stageAction({
        workspaceId: payload.workspaceId, action: payload.id || payload.stageId ? 'update' : 'add',
        stageId: payload.id || payload.stageId, title: payload.title, note: payload.note, approvers, source: userSource,
      });
      return { ok: true, stage, state: await buildState() };
    }
    if (action === 'stage.delete') {
      const stage = store.stageAction({ workspaceId: payload.workspaceId, action: 'remove', stageId: payload.id, source: userSource });
      return { ok: true, stage, state: await buildState() };
    }
    if (action === 'stage.check') {
      const stage = store.stageAction({ workspaceId: payload.workspaceId, action: payload.done ? 'check' : 'uncheck', stageId: payload.id, source: userSource });
      return { ok: true, stage, state: await buildState() };
    }
    if (action === 'settings.update') {
      const settings = store.updateSettings(payload.settings || {});
      return { ok: true, settings, state: await buildState() };
    }
    throw new MemoryError('UNKNOWN_ACTION', '未知操作：' + action);
  }

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix', path: API_PREFIX,
      handler: async (req, res) => {
        if (!trustedRequest(req)) { sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: '请求来源不受信任。' }); return; }
        try {
          const url = new URL(req.url || '/', 'http://dsh.local');
          const pathname = url.pathname;
          if (pathname === API_PREFIX + '/state' && req.method === 'GET') {
            sendJson(res, 200, { ok: true, state: await buildState() });
            return;
          }
          if (pathname === API_PREFIX + '/action' && req.method === 'POST') {
            const payload = await readJson(req);
            sendJson(res, 200, await handleAction(payload));
            return;
          }
          sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: '未知的接口。' });
        } catch (error) {
          const code = error instanceof MemoryError ? error.code : 'INTERNAL';
          const status = code === 'FORBIDDEN' ? 403 : 200;
          sendJson(res, status, { ok: false, code, message: errorText(error), hint: error?.hint || '' });
        }
      },
    });
    const disposeCollab = collabHost ? ctx.webServer.register({
      kind: 'prefix', path: '/global-collab/api',
      handler: async (req, res) => {
        if (!trustedRequest(req)) { sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: '请求来源不受信任。' } }); return; }
        try { await collabHost.handleHttp(req, res); }
        catch (error) { sendJson(res, 500, { ok: false, error: { code: 'INTERNAL', message: errorText(error) } }); }
      },
    }) : null;
    return () => { closing = true; dispose(); if (disposeCollab) disposeCollab(); };
  }, 'global-cooperation: http routes');

  // Existing live sessions are attributed at load; a new session starts from the current queue head.
  try { for (const agent of ctx.agents.list()) { if (agent.session.header.origin !== 'subagent') ensureAgent(agent); } }
  catch (error) { ctx.logger.warn('global-cooperation: initial session scan failed: %s', errorText(error)); }

  ctx.logger.info('global-cooperation: 已启动，数据文件 %s', file);
}
