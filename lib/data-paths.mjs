/** Runtime data-path resolution for dsh-global-cooperation (R1 identity, MIG1 storage rename). */
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR_NAME = 'dsh-global-cooperation';
export const LEGACY_DATA_DIR_NAME = 'dsh-global-memory';
export const NEW_FILE_ENV = 'DSH_GLOBAL_COOPERATION_FILE';
export const LEGACY_FILE_ENV = 'DSH_GLOBAL_MEMORY_FILE';

export class DataPathError extends Error {
  constructor(code, message) { super(message); this.name = 'DataPathError'; this.code = code; }
}

function samePath(a, b) {
  const norm = (v) => path.resolve(String(v)).replace(/[\\/]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Priority for the memory file: config.storePath > DSH_GLOBAL_COOPERATION_FILE >
 * DSH_GLOBAL_MEMORY_FILE (legacy compatibility) > <DSH_HOME>/plugins-data/dsh-global-cooperation/memory.json.
 * collab.json always lives beside the resolved memory file unless config.collabStorePath is explicit.
 * If both env variables are set to different files, refuse rather than choose silently.
 */
export function resolveDataPaths({ home, config = {}, env = process.env } = {}) {
  if (!home) throw new DataPathError('NO_DSH_HOME', '无法确定 DSH_HOME，不能解析数据目录。');
  const dshHome = path.resolve(String(home));
  const defaultDir = path.join(dshHome, 'plugins-data', DATA_DIR_NAME);
  const legacyDir = path.join(dshHome, 'plugins-data', LEGACY_DATA_DIR_NAME);
  const cfgStore = config && config.storePath ? String(config.storePath).trim() : '';
  const newEnv = String((env && env[NEW_FILE_ENV]) || '').trim();
  const legacyEnv = String((env && env[LEGACY_FILE_ENV]) || '').trim();
  const warnings = [];
  let memoryFile; let source;
  if (cfgStore) {
    memoryFile = path.resolve(cfgStore); source = 'config.storePath';
    if (newEnv || legacyEnv) warnings.push('config.storePath 已显式指定记忆文件，环境变量覆盖被忽略。');
  } else if (newEnv && legacyEnv) {
    if (!samePath(newEnv, legacyEnv)) {
      throw new DataPathError('DATA_PATH_ENV_CONFLICT', NEW_FILE_ENV + ' 与 ' + LEGACY_FILE_ENV + ' 指向不同文件，拒绝启动，避免写错数据目录。');
    }
    memoryFile = path.resolve(newEnv); source = NEW_FILE_ENV;
    warnings.push('新旧环境变量指向同一文件，按新变量名处理。');
  } else if (newEnv) {
    memoryFile = path.resolve(newEnv); source = NEW_FILE_ENV;
  } else if (legacyEnv) {
    memoryFile = path.resolve(legacyEnv); source = LEGACY_FILE_ENV;
    warnings.push('仍在使用兼容环境变量 ' + LEGACY_FILE_ENV + '；建议改用 ' + NEW_FILE_ENV + '，或删除覆盖以使用新默认目录。');
  } else {
    memoryFile = path.join(defaultDir, 'memory.json'); source = 'default';
  }
  const cfgCollab = config && config.collabStorePath ? String(config.collabStorePath).trim() : '';
  const collabFile = cfgCollab ? path.resolve(cfgCollab) : path.join(path.dirname(memoryFile), 'collab.json');
  return {
    home: dshHome,
    defaultDir,
    legacyDir,
    memoryFile,
    collabFile,
    dataDir: path.dirname(memoryFile),
    source,
    warnings,
    usesDefault: source === 'default',
    usedLegacyEnv: source === LEGACY_FILE_ENV,
  };
}

/**
 * Guard for the default path only: never create an empty new notebook while the pre-MIG1 directory
 * still has data. Explicit overrides (config/env) are intentional and are not blocked.
 * @returns {string} empty when safe; otherwise an actionable error message.
 */
export function defaultMigrationBlocker(paths) {
  if (!paths || !paths.usesDefault) return '';
  if (fs.existsSync(paths.memoryFile)) return '';
  if (!fs.existsSync(paths.legacyDir)) return '';
  let entries;
  try { entries = fs.readdirSync(paths.legacyDir); } catch (error) {
    return '旧数据目录无法读取：' + paths.legacyDir + '（' + String(error && error.message || error) + '）；已拒绝在新目录创建空数据。';
  }
  if (!entries.length) return '';
  return '检测到旧数据目录 ' + paths.legacyDir + ' 仍有内容，但新目录 ' + paths.defaultDir + ' 尚无 memory.json。MIG1 尚未完成：请先完全退出 DSH，按受控迁移步骤迁移数据；不要在新目录静默创建空数据，也不要在插件运行时直接移动旧目录。旧代码或显式 ' + NEW_FILE_ENV + ' / ' + LEGACY_FILE_ENV + ' 可作回退。';
}
