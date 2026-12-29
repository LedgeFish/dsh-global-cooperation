/**
 * CL1 one-time maintenance: remove the four known empty local_* memory rows and the
 * known legacy collab permission row, after making a verified backup and strictly validating
 * every precondition. It runs only when the owner-confirmation trigger file exists, and only
 * from the plugin's apply path (never an external script while DSH is using the data).
 *
 * If either data file was partially replaced by an interrupted run, the next run restores both
 * from the verified backup instead of guessing. Backups are never deleted by this module.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  workspaceDedupPlan, legacyWorkspaceCleanupIssues, mergeWorkspaceAliases,
} from './workspace-view.mjs';

export const CL1_KIND = 'cl1-legacy-local-cleanup';
export const CL1_MEMORY_IDS = Object.freeze([
  'local_97ef1b8ab5', 'local_161ff72c6c', 'local_0515b49106', 'local_d53c407817',
]);
export const CL1_COLLAB_IDS = Object.freeze(['local_97ef1b8ab5']);
export const CL1_TRIGGER_FILE = 'cl1-legacy-local-cleanup.trigger';
export const CL1_STATE_FILE = 'cl1-legacy-local-cleanup.state.json';

function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function sha256(data) { return createHash('sha256').update(data).digest('hex'); }
function isoOf(value) { return value instanceof Date ? value.toISOString() : new Date(value || Date.now()).toISOString(); }
function stampOf(value) { return isoOf(value).replace(/[-:.]/g, ''); }
function jsonText(value) { return JSON.stringify(value, null, 2) + '\n'; }
function sameSet(a, b) { return JSON.stringify([...new Set(a.map(String))].sort()) === JSON.stringify([...new Set(b.map(String))].sort()); }

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

/** Atomic replace with fsync; uses a unique temporary sibling and never leaves it behind on failure. */
function writeAtomic(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, '.' + path.basename(file) + '.cl1-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.tmp');
  let fd;
  try {
    fd = fs.openSync(temp, 'wx');
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function restoreAtomic(file, bytes) { writeAtomic(file, bytes); }

function backupName(backupRoot, date) {
  const stem = CL1_KIND + '-' + stampOf(date);
  for (let n = 1; n < 1000; n++) {
    const dir = path.join(backupRoot, n === 1 ? stem : stem + '-' + n);
    try { fs.mkdirSync(dir); return dir; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('无法为 CL1 备份创建唯一目录。');
}

function createVerifiedBackup({ backupRoot, memoryFile, collabFile, date, plan }) {
  fs.mkdirSync(backupRoot, { recursive: true });
  const backupDir = backupName(backupRoot, date);
  const createdAt = isoOf(date);
  const entries = [];
  for (const [name, source] of [['memory.json', memoryFile], ['collab.json', collabFile]]) {
    const original = fs.readFileSync(source);
    const dest = path.join(backupDir, name);
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
    const copied = fs.readFileSync(dest);
    const hash = sha256(original);
    if (copied.length !== original.length || sha256(copied) !== hash) {
      throw new Error('备份校验失败：' + name);
    }
    entries.push({ name, source: path.resolve(source), backup: name, bytes: original.length, sha256: hash });
  }
  const manifest = {
    kind: CL1_KIND,
    version: 1,
    createdAt,
    note: 'CL1 的原始 memory.json / collab.json 备份。恢复时先完全退出 DSH Desktop，再把这两个文件复制回各自 source。备份不会被清理逻辑删除。',
    files: entries,
    cleanup: {
      memoryWorkspaceIds: [...plan.memoryIds],
      collabWorkspaceIds: [...plan.collabIds],
      aliases: { ...plan.aliases },
      finalWorkspaceAliases: { ...plan.finalAliases },
    },
  };
  writeAtomic(path.join(backupDir, 'manifest.json'), jsonText(manifest));
  return { backupDir, manifest, memorySha: entries[0].sha256, collabSha: entries[1].sha256 };
}

function failureReportFile(dataDir, date) {
  const stem = CL1_KIND + '.failure-' + stampOf(date);
  for (let n = 1; n < 1000; n++) {
    const file = path.join(dataDir, n === 1 ? stem + '.json' : stem + '-' + n + '.json');
    if (!fs.existsSync(file)) return file;
  }
  throw new Error('无法为 CL1 失败报告创建唯一文件。');
}

function writeFailureReport({ dataDir, date, stage, issues, error, backupDir }) {
  const report = {
    kind: CL1_KIND, status: 'failed', at: isoOf(date), stage,
    issues: Array.isArray(issues) ? [...issues] : [],
    error: error ? String(error.message || error) : '',
    ...(backupDir ? { backupDir } : {}),
    note: '失败时未猜测/批量删除；若已开始写入，会先验证并回滚两份数据。此文件不是触发标记。',
  };
  const file = failureReportFile(dataDir, date);
  writeAtomic(file, jsonText(report));
  return file;
}

function consumeTrigger(triggerFile) {
  try { fs.rmSync(triggerFile, { force: true }); } catch { /* a stale trigger will be handled by recovery next time */ }
}

function backupFileFor(manifest, name, backupDir) {
  const entry = Array.isArray(manifest.files) ? manifest.files.find((f) => f && f.name === name) : null;
  if (!entry || !entry.backup) throw new Error('备份清单缺少 ' + name);
  const file = path.resolve(backupDir, String(entry.backup));
  const root = path.resolve(backupDir) + path.sep;
  if (!file.toLowerCase().startsWith(root.toLowerCase())) throw new Error('备份路径越界：' + fileName(name));
  const bytes = fs.readFileSync(file);
  if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) throw new Error('备份文件校验失败：' + name);
  return { bytes, sha256: entry.sha256, source: entry.source };
}
function fileName(name) { return String(name); }

/**
 * Pure validation: decide exactly which rows CL1 may remove. No filesystem access.
 * @returns {{ok: boolean, issues: string[], alreadyClean?: boolean, memoryIds?: string[], collabIds?: string[], aliases?: Record<string,string>, finalAliases?: Record<string,string>}}
 */
export function planLegacyLocalCleanup({ memoryRaw, collabRaw, registryIds = [], registryPaths = {} }) {
  const issues = [];
  if (!isPlainObject(memoryRaw)) return { ok: false, issues: ['memory.json 顶层不是对象'] };
  if (!isPlainObject(collabRaw)) return { ok: false, issues: ['collab.json 顶层不是对象'] };
  const memWs = isPlainObject(memoryRaw.workspaces) ? memoryRaw.workspaces : {};
  const colWs = isPlainObject(collabRaw.workspaces) ? collabRaw.workspaces : {};
  const registered = [...new Set((Array.isArray(registryIds) ? registryIds : []).map(String).filter(Boolean))];
  const registrySet = new Set(registered);
  const memoryIds = [...CL1_MEMORY_IDS]; const collabIds = [...CL1_COLLAB_IDS];
  const presentMemory = memoryIds.filter((id) => Object.hasOwn(memWs, id));
  const presentCollab = collabIds.filter((id) => Object.hasOwn(colWs, id));
  const localMemory = Object.keys(memWs).filter((id) => id.startsWith('local_'));
  const localCollab = Object.keys(colWs).filter((id) => id.startsWith('local_'));

  if (!presentMemory.length && !presentCollab.length) {
    for (const id of localMemory) if (!memoryIds.includes(id)) issues.push('发现不在 CL1 清单内的 legacy memory 记录：' + id);
    for (const id of localCollab) if (!collabIds.includes(id)) issues.push('发现不在 CL1 清单内的 legacy collab 权限行：' + id);
    if (issues.length) return { ok: false, issues };
    return { ok: true, alreadyClean: true, issues: [], memoryIds: [], collabIds: [], aliases: {}, finalAliases: {} };
  }

  for (const id of memoryIds) if (!Object.hasOwn(memWs, id)) issues.push('memory 缺少预期 legacy 记录：' + id);
  for (const id of collabIds) if (!Object.hasOwn(colWs, id)) issues.push('collab 缺少预期 legacy 权限行：' + id);
  for (const id of localMemory) if (!memoryIds.includes(id)) issues.push('发现不在 CL1 清单内的 legacy memory 记录：' + id);
  for (const id of localCollab) if (!collabIds.includes(id)) issues.push('发现不在 CL1 清单内的 legacy collab 权限行：' + id);

  const canonicalMemory = Object.keys(memWs).filter((id) => !id.startsWith('local_'));
  const canonicalCollab = Object.keys(colWs).filter((id) => !id.startsWith('local_'));
  if (!sameSet(canonicalMemory, registered)) issues.push('memory 的非 legacy 工作区集合与当前 workspaceRegistry 不一致');
  if (!sameSet(canonicalCollab, registered)) issues.push('collab 的非 legacy 权限行集合与当前 workspaceRegistry 不一致');

  const storeWorkspaces = Object.entries(memWs).map(([id, row]) => ({ ...(isPlainObject(row) ? row : {}), id }));
  const dedup = workspaceDedupPlan({ registryIds: registered, registryPaths, storeWorkspaces });
  const aliases = {};
  for (const id of memoryIds) {
    const row = memWs[id];
    if (!isPlainObject(row)) { issues.push(id + ' memory 记录不是对象'); continue; }
    for (const reason of legacyWorkspaceCleanupIssues(row)) issues.push(id + '：' + reason);
    if (String(row.id || '') !== id) issues.push(id + '：记录内的 id 与 key 不一致');
    if (registrySet.has(id)) issues.push(id + '：仍是 workspaceRegistry 的规范 id');
    const canonical = dedup.aliases[id];
    if (!canonical) issues.push(id + '：没有可按路径映射的规范工作区，不能安全保留旧 localStorage 选择');
    else if (!registrySet.has(canonical)) issues.push(id + '：别名目标不是当前规范工作区：' + canonical);
    else aliases[id] = canonical;
  }
  for (const id of collabIds) {
    const row = colWs[id];
    if (!isPlainObject(row)) issues.push(id + ' collab 权限行不是对象');
    if (registrySet.has(id)) issues.push(id + '：仍是 workspaceRegistry 的规范 id');
    if (!aliases[id]) issues.push(id + '：没有可保留的规范别名映射');
  }

  const currentAliases = isPlainObject(memoryRaw.workspaceAliases) ? memoryRaw.workspaceAliases : {};
  for (const id of memoryIds) {
    if (currentAliases[id] !== undefined && currentAliases[id] !== aliases[id]) {
      issues.push(id + '：已存在的持久别名与本次推导不一致');
    }
  }
  const finalAliases = mergeWorkspaceAliases(currentAliases, aliases, null);
  // mergeWorkspaceAliases with no target filter keeps existing unrelated aliases and the CL1 aliases.

  const memRest = clone(memoryRaw);
  if (isPlainObject(memRest.workspaces)) for (const id of presentMemory) delete memRest.workspaces[id];
  if (isPlainObject(memRest.workspaceAliases)) for (const id of memoryIds) delete memRest.workspaceAliases[id];
  const memRestText = JSON.stringify(memRest);
  for (const id of memoryIds) if (memRestText.includes(id)) issues.push('memory 在其它位置仍引用 ' + id + '（不清理）');

  const colRest = clone(collabRaw);
  if (isPlainObject(colRest.workspaces)) for (const id of presentCollab) delete colRest.workspaces[id];
  const colRestText = JSON.stringify(colRest);
  for (const id of collabIds) if (colRestText.includes(id)) issues.push('collab 在线程/授权/收件箱/迁移等其它位置仍引用 ' + id + '（不清理）');

  const unique = [...new Set(issues)];
  if (unique.length) return { ok: false, issues: unique };
  return {
    ok: true, alreadyClean: false, issues: [], memoryIds, collabIds,
    aliases, finalAliases, removedMemoryWorkspaces: presentMemory, removedCollabWorkspaces: presentCollab,
  };
}

function buildExpectedMemory(memoryRaw, plan) {
  const next = clone(memoryRaw);
  next.workspaceAliases = { ...(plan.finalAliases || {}) };
  for (const id of plan.memoryIds || []) delete next.workspaces[id];
  return next;
}
function buildExpectedCollab(collabRaw, plan) {
  const next = clone(collabRaw);
  for (const id of plan.collabIds || []) delete next.workspaces[id];
  return next;
}

function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function statePlanOf(state) {
  const p = state && state.plan;
  if (!isPlainObject(p)) return null;
  if (!Array.isArray(p.memoryIds) || !Array.isArray(p.collabIds)) return null;
  if (!sameSet(p.memoryIds, CL1_MEMORY_IDS) || !sameSet(p.collabIds, CL1_COLLAB_IDS)) return null;
  return {
    memoryIds: p.memoryIds.map(String), collabIds: p.collabIds.map(String),
    aliases: isPlainObject(p.aliases) ? p.aliases : {},
    finalAliases: isPlainObject(p.finalAliases) ? p.finalAliases : {},
  };
}

/**
 * @param {{memoryFile: string, collabFile: string, registryIds?: string[], registryPaths?: Record<string,string>, triggerFile?: string, stateFile?: string, backupRoot?: string, now?: Date|string|number}} options
 */
export function runLegacyLocalCleanup(options = {}) {
  const date = options.now ? new Date(options.now) : new Date();
  const memoryFile = path.resolve(String(options.memoryFile || ''));
  const collabFile = path.resolve(String(options.collabFile || ''));
  if (!options.memoryFile || !options.collabFile) throw new Error('CL1 维护需要 memoryFile 与 collabFile。');
  const dataDir = path.dirname(memoryFile);
  const triggerFile = path.resolve(options.triggerFile || path.join(dataDir, CL1_TRIGGER_FILE));
  const stateFile = path.resolve(options.stateFile || path.join(dataDir, CL1_STATE_FILE));
  const backupRoot = path.resolve(options.backupRoot || path.join(dataDir, 'backups'));
  if (!fs.existsSync(triggerFile)) return { status: 'skipped' };

  function failBeforeWrite(stage, issues, error) {
    const reportPath = writeFailureReport({ dataDir, date, stage, issues, error });
    consumeTrigger(triggerFile);
    return { status: 'failed', stage, issues: issues || [], error: error ? String(error.message || error) : '', reportPath };
  }

  try {
    // Interrupted-run recovery takes precedence over a fresh plan.
    if (fs.existsSync(stateFile)) {
      const state = readJson(stateFile);
      const plan = statePlanOf(state);
      const backupDir = path.resolve(String(state.backupDir || ''));
      const rootPrefix = backupRoot + path.sep;
      if (!plan || !backupDir.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
        return failBeforeWrite('recover-state', ['CL1 状态文件无效或备份目录越界'], new Error('无法恢复上次中断的清理'));
      }
      let manifest;
      let backupMemory; let backupCollab;
      try {
        manifest = readJson(path.join(backupDir, 'manifest.json'));
        const memoryEntry = Array.isArray(manifest.files) ? manifest.files.find((f) => f && f.name === 'memory.json') : null;
        const collabEntry = Array.isArray(manifest.files) ? manifest.files.find((f) => f && f.name === 'collab.json') : null;
        if (!memoryEntry || !collabEntry
          || path.resolve(String(memoryEntry.source || '')) !== memoryFile
          || path.resolve(String(collabEntry.source || '')) !== collabFile) {
          throw new Error('备份清单的来源路径与当前数据文件不一致');
        }
        backupMemory = JSON.parse(backupFileFor(manifest, 'memory.json', backupDir).bytes.toString('utf8'));
        backupCollab = JSON.parse(backupFileFor(manifest, 'collab.json', backupDir).bytes.toString('utf8'));
      } catch (error) {
        return failBeforeWrite('recover-backup', ['上次中断的备份缺失或哈希不匹配'], error);
      }
      let currentMemory; let currentCollab;
      try {
        currentMemory = readJson(memoryFile); currentCollab = readJson(collabFile);
      } catch (error) {
        // Current files unreadable: restore the verified backups rather than leaving unknown state.
        restoreAtomic(memoryFile, fs.readFileSync(path.join(backupDir, 'memory.json')));
        restoreAtomic(collabFile, fs.readFileSync(path.join(backupDir, 'collab.json')));
        const result = { status: 'failed', stage: 'recover-read', restored: true, issues: ['清理中断后数据文件无法读取，已从备份恢复'], error: String(error.message || error), backupDir };
        writeAtomic(path.join(backupDir, 'result.json'), jsonText({ ...result, at: isoOf(date) }));
        fs.rmSync(stateFile, { force: true }); consumeTrigger(triggerFile);
        return result;
      }
      const expectedMemory = buildExpectedMemory(backupMemory, plan);
      const expectedCollab = buildExpectedCollab(backupCollab, plan);
      if (sameJson(currentMemory, expectedMemory) && sameJson(currentCollab, expectedCollab)) {
        const result = {
          status: 'cleaned', recovered: true, backupDir,
          removedMemoryWorkspaceIds: plan.memoryIds, removedCollabWorkspaceIds: plan.collabIds,
          aliases: plan.aliases, memoryWorkspaces: Object.keys(currentMemory.workspaces || {}).length,
          collabWorkspaces: Object.keys(currentCollab.workspaces || {}).length,
        };
        try { writeAtomic(path.join(backupDir, 'result.json'), jsonText({ kind: CL1_KIND, at: isoOf(date), ...result })); } catch { /* the verified cleanup is what matters; state/trigger are still consumed */ }
        fs.rmSync(stateFile, { force: true }); consumeTrigger(triggerFile);
        return result;
      }
      // Any other combination is uncertain. Restore both from verified backups, then stop.
      try {
        restoreAtomic(memoryFile, fs.readFileSync(path.join(backupDir, 'memory.json')));
        restoreAtomic(collabFile, fs.readFileSync(path.join(backupDir, 'collab.json')));
        const restoredMemory = readJson(memoryFile); const restoredCollab = readJson(collabFile);
        if (!sameJson(restoredMemory, backupMemory) || !sameJson(restoredCollab, backupCollab)) throw new Error('回滚后校验不等于备份');
      } catch (error) {
        // Keep state + trigger so the next load retries recovery from the still-verified backup.
        const reportPath = writeFailureReport({ dataDir, date, stage: 'recover-rollback', issues: ['中断后的回滚失败，状态文件保留以便重试'], error, backupDir });
        return { status: 'failed', stage: 'recover-rollback', restored: false, issues: ['中断后的回滚失败'], error: String(error.message || error), reportPath, backupDir };
      }
      const result = {
        status: 'failed', stage: 'recover-rollback', restored: true, backupDir,
        issues: ['检测到上次 CL1 清理中断且两份数据状态不一致，已回滚到清理前的备份'],
        error: 'interrupted cleanup rolled back',
      };
      writeAtomic(path.join(backupDir, 'result.json'), jsonText({ kind: CL1_KIND, at: isoOf(date), ...result }));
      fs.rmSync(stateFile, { force: true }); consumeTrigger(triggerFile);
      return result;
    }

    let memoryRaw; let collabRaw;
    try {
      memoryRaw = readJson(memoryFile); collabRaw = readJson(collabFile);
    } catch (error) { return failBeforeWrite('read', ['memory.json 或 collab.json 无法读取'], error); }

    const plan = planLegacyLocalCleanup({ memoryRaw, collabRaw, registryIds: options.registryIds, registryPaths: options.registryPaths });
    if (!plan.ok) return failBeforeWrite('validate', plan.issues);
    if (plan.alreadyClean) {
      consumeTrigger(triggerFile);
      return { status: 'already-clean', issues: [], note: '未发现 CL1 目标 legacy 记录；未改动任何文件。' };
    }

    let backup;
    try { backup = createVerifiedBackup({ backupRoot, memoryFile, collabFile, date, plan }); }
    catch (error) { return failBeforeWrite('backup', ['写入并校验备份失败'], error); }

    const state = {
      kind: CL1_KIND, version: 1, at: isoOf(date), backupDir: backup.backupDir,
      before: { memory: backup.memorySha, collab: backup.collabSha },
      plan: {
        memoryIds: plan.memoryIds, collabIds: plan.collabIds, aliases: plan.aliases, finalAliases: plan.finalAliases,
      },
    };
    try { writeAtomic(stateFile, jsonText(state)); }
    catch (error) {
      return failBeforeWrite('state', ['写入事务状态失败，未改动数据'], error);
    }

    const expectedMemory = buildExpectedMemory(memoryRaw, plan);
    const expectedCollab = buildExpectedCollab(collabRaw, plan);
    try {
      writeAtomic(memoryFile, jsonText(expectedMemory));
      writeAtomic(collabFile, jsonText(expectedCollab));
      const afterMemory = readJson(memoryFile); const afterCollab = readJson(collabFile);
      if (!sameJson(afterMemory, expectedMemory) || !sameJson(afterCollab, expectedCollab)) {
        throw new Error('写入后回读内容与预期不一致');
      }
    } catch (error) {
      let restored = false; let rollbackError = null;
      try {
        restoreAtomic(memoryFile, fs.readFileSync(path.join(backup.backupDir, 'memory.json')));
        restoreAtomic(collabFile, fs.readFileSync(path.join(backup.backupDir, 'collab.json')));
        const restoredMemory = readJson(memoryFile); const restoredCollab = readJson(collabFile);
        if (sha256(fs.readFileSync(memoryFile)) !== backup.memorySha || sha256(fs.readFileSync(collabFile)) !== backup.collabSha
          || !sameJson(restoredMemory, memoryRaw) || !sameJson(restoredCollab, collabRaw)) {
          throw new Error('回滚后文件哈希或内容与清理前不一致');
        }
        restored = true;
      } catch (rollbackFailure) { rollbackError = rollbackFailure; }
      const result = {
        status: 'failed', stage: 'apply', restored, backupDir: backup.backupDir,
        issues: restored ? ['清理写入失败，已回滚到清理前备份'] : ['清理写入失败且回滚未通过校验，保留状态文件等待重试'],
        error: String(error.message || error),
        ...(rollbackError ? { rollbackError: String(rollbackError.message || rollbackError) } : {}),
      };
      writeAtomic(path.join(backup.backupDir, 'result.json'), jsonText({ kind: CL1_KIND, at: isoOf(date), ...result }));
      if (restored || (sameJson(readJson(memoryFile), memoryRaw) && sameJson(readJson(collabFile), collabRaw))) {
        fs.rmSync(stateFile, { force: true }); consumeTrigger(triggerFile);
      }
      return result;
    }

    const result = {
      status: 'cleaned',
      backupDir: backup.backupDir,
      removedMemoryWorkspaceIds: plan.memoryIds,
      removedCollabWorkspaceIds: plan.collabIds,
      aliases: plan.aliases,
      memoryWorkspaces: Object.keys(expectedMemory.workspaces || {}).length,
      collabWorkspaces: Object.keys(expectedCollab.workspaces || {}).length,
      bytes: backup.manifest.files.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256 })),
    };
    try { writeAtomic(path.join(backup.backupDir, 'result.json'), jsonText({ kind: CL1_KIND, at: isoOf(date), ...result })); } catch { /* cleanup already verified; do not roll it back for a report write */ }
    fs.rmSync(stateFile, { force: true });
    consumeTrigger(triggerFile);
    return result;
  } catch (error) {
    try {
      if (fs.existsSync(stateFile)) {
        // Preserve the transaction state and trigger so the next load can verify and recover.
        const reportPath = writeFailureReport({ dataDir, date, stage: 'unexpected', issues: ['CL1 维护发生未预期错误，状态文件与触发标记保留以便恢复'], error });
        return { status: 'failed', stage: 'unexpected', issues: ['CL1 维护发生未预期错误，状态文件与触发标记保留以便恢复'], error: String(error.message || error), reportPath };
      }
      return failBeforeWrite('unexpected', ['CL1 维护发生未预期错误'], error);
    }
    catch (reportError) { throw new Error('CL1 维护失败且无法写失败报告：' + String(error.message || error) + '；报告错误：' + String(reportError.message || reportError)); }
  }
}
