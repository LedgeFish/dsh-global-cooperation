// Pure helpers for canonical workspace views (post-R1 duplicate-workspace fix).

/** Case-insensitive, trailing-separator-insensitive path comparison key. */
export function workspacePathKey(value) {
  return String(value || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Legacy local_* rows with real content must stay visible; only empty duplicates are hidden. */
export function hasLegacyWorkspaceData(ws) {
  if (!ws || typeof ws !== 'object') return false;
  return Boolean((Array.isArray(ws.memories) && ws.memories.length)
    || (Array.isArray(ws.stages) && ws.stages.length)
    || (Array.isArray(ws.pending) && ws.pending.length)
    || (Array.isArray(ws.audit) && ws.audit.length));
}

const EMPTY_LEGACY_KEYS = new Set([
  'id', 'name', 'path', 'enabled', 'permissions', 'memories', 'stages', 'pending',
  'seq', 'sessionCursors', 'audit',
]);

/**
 * CL1: be stricter than hasLegacyWorkspaceData. Cleanup only removes rows that contain exactly
 * the known base fields and no substantive content. Unknown fields are reported instead of ignored.
 * @returns {string[]} reasons the row cannot be removed; empty means safe to purge.
 */
export function legacyWorkspaceCleanupIssues(ws) {
  if (!ws || typeof ws !== 'object' || Array.isArray(ws)) return ['记录不是对象']; 
  const issues = [];
  for (const key of Object.keys(ws)) if (!EMPTY_LEGACY_KEYS.has(key)) issues.push('包含未预期的字段 ' + key);
  for (const key of ['memories', 'stages', 'pending', 'audit']) {
    if (ws[key] === undefined) continue;
    if (!Array.isArray(ws[key])) { issues.push(key + ' 不是数组'); continue; }
    if (ws[key].length) issues.push(key + ' 仍有 ' + ws[key].length + ' 条内容');
  }
  if (ws.seq !== undefined && (!Number.isFinite(ws.seq) || Number(ws.seq) !== 0)) issues.push('seq 不为 0');
  if (ws.sessionCursors !== undefined) {
    if (!ws.sessionCursors || typeof ws.sessionCursors !== 'object' || Array.isArray(ws.sessionCursors)) {
      issues.push('sessionCursors 不是对象');
    } else {
      for (const [sessionId, cursor] of Object.entries(ws.sessionCursors)) {
        if (!sessionId) issues.push('sessionCursors 有空会话 ID');
        if (!Number.isFinite(cursor)) issues.push('sessionCursors 值不是数字：' + sessionId);
      }
    }
  }
  if (ws.permissions !== undefined && (!ws.permissions || typeof ws.permissions !== 'object' || Array.isArray(ws.permissions))) {
    issues.push('permissions 不是对象');
  }
  return issues;
}

/** Merge persisted and derived aliases; only aliases whose target is a known canonical id survive. */
export function mergeWorkspaceAliases(persisted, derived, validTargets) {
  const targets = validTargets === undefined || validTargets === null ? null : new Set(Array.from(validTargets).map(String));
  const out = {};
  for (const source of [persisted, derived]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [alias, canonical] of Object.entries(source)) {
      const from = String(alias || ''); const to = String(canonical || '');
      if (!from || !to || from === to) continue;
      if (targets && !targets.has(to)) continue;
      out[from] = to;
    }
  }
  return out;
}

/**
 * Decide which non-registry store workspaces are empty legacy duplicates of a registry workspace.
 * The store rows are left intact (no destructive migration); the returned ids are hidden from state
 * and mapped to the canonical id so a stale localStorage selection still lands on the real card.
 * @param {{registryIds: string[], registryPaths: Record<string,string>, storeWorkspaces: Array<object>}} input
 * @returns {{aliases: Record<string,string>, hiddenIds: string[]}}
 */
export function workspaceDedupPlan(input) {
  const registryIds = new Set((input.registryIds || []).map(String));
  const byPath = new Map();
  for (const [id, p] of Object.entries(input.registryPaths || {})) {
    const key = workspacePathKey(p);
    if (key) byPath.set(key, String(id));
  }
  for (const ws of input.storeWorkspaces || []) {
    const id = String(ws.id);
    if (!registryIds.has(id)) continue;
    const key = workspacePathKey(ws.path);
    if (key && !byPath.has(key)) byPath.set(key, id);
  }
  const aliases = {}; const hiddenIds = [];
  for (const ws of input.storeWorkspaces || []) {
    const id = String(ws.id);
    if (registryIds.has(id)) continue;
    const key = workspacePathKey(ws.path);
    if (!key) continue;
    const canonical = byPath.get(key);
    if (!canonical || canonical === id) continue;
    if (hasLegacyWorkspaceData(ws)) continue;
    aliases[id] = canonical; hiddenIds.push(id);
  }
  return { aliases, hiddenIds };
}
