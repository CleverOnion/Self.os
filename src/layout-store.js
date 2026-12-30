import { createWorld, indexWorld, applyLayout, legacyLayout } from './world.js'
import { captureLayout, restoreLayout } from './layout-snapshot.js'

const LAYOUT_MODES = Object.freeze({
  desktop: Object.freeze({
    oldKey: 'self-studio-3d-v2',
    newKey: 'self.os.layout.v1.desktop',
    portrait: false
  }),
  portrait: Object.freeze({
    oldKey: 'self-studio-3d-v2-p',
    newKey: 'self.os.layout.v1.portrait',
    portrait: true
  })
})

const MESSAGES = Object.freeze({
  legacyInvalid: '旧布局不可用，已使用默认布局并保留原数据',
  snapshotInvalid: '布局存档异常，当前使用默认布局，本次无法保存',
  unsupportedVersion: '布局存档版本不受支持，当前使用默认布局，本次无法保存',
  storageUnavailable: '无法读取浏览器存储，当前使用默认布局，本次无法保存',
  readFailed: '读取布局存档失败，当前使用默认布局，本次无法保存',
  migrationSaveFailed: '已恢复旧布局，但迁移尚未保存，完成布置或再次调整后可重试',
  writeFailed: '布局尚未保存，请检查浏览器存储后重试',
  protected: '当前视口布局处于保护状态，本次无法保存'
})

function formatMode(mode) {
  if (mode === null || mode === undefined) return String(mode)
  const type = typeof mode
  if (type === 'string' || type === 'number' || type === 'boolean') return String(mode)
  return '[' + type + ']'
}

function getModeConfig(mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(LAYOUT_MODES, mode)) {
    throw new Error('Invalid layout mode: ' + formatMode(mode))
  }
  return LAYOUT_MODES[mode]
}

function createDefaultWorld(portrait) {
  const world = createWorld()
  applyLayout(indexWorld(world), portrait)
  return world
}

function resolveStorage(getStorage) {
  try {
    const storage = getStorage()
    if (
      storage === null ||
      typeof storage !== 'object' ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function'
    ) {
      return null
    }
    return storage
  } catch {
    return null
  }
}

function parseLegacySnapshot(raw, portrait) {
  if (typeof raw !== 'string') return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) return null
  for (const pair of parsed) {
    if (!Array.isArray(pair) || pair.length !== 2) return null
    if (typeof pair[0] !== 'number' || !Number.isFinite(pair[0])) return null
    if (typeof pair[1] !== 'number' || !Number.isFinite(pair[1])) return null
  }

  const world = createWorld()
  const index = indexWorld(world)
  applyLayout(index, portrait, parsed)
  const applied = legacyLayout(index)
  const matched =
    applied.length === parsed.length &&
    parsed.every((pair, i) => applied[i][0] === pair[0] && applied[i][1] === pair[1])
  if (!matched) return null

  try {
    const snapshot = captureLayout(world)
    return { world, snapshot }
  } catch {
    return null
  }
}

function isUnsupportedVersion(parsed) {
  return (
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Object.hasOwn(parsed, 'version') &&
    parsed.version !== 1
  )
}

export function createLayoutStore(getStorage = () => window.localStorage) {
  const protectedModes = new Set()

  function defaultResult(mode, config, options) {
    const world = createDefaultWorld(config.portrait)
    return {
      mode,
      source: 'default',
      world,
      snapshot: captureLayout(world),
      canSave: options.canSave,
      protected: !options.canSave,
      needsSave: false,
      reason: options.reason,
      message: options.message
    }
  }

  function protect(mode, config, reason, message) {
    protectedModes.add(mode)
    return defaultResult(mode, config, { canSave: false, reason, message })
  }

  function load(mode) {
    const config = getModeConfig(mode)
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return protect(mode, config, 'storage-unavailable', MESSAGES.storageUnavailable)
    }

    let newRaw
    try {
      newRaw = storage.getItem(config.newKey)
    } catch {
      return protect(mode, config, 'read-failed', MESSAGES.readFailed)
    }

    if (newRaw !== null) {
      if (typeof newRaw !== 'string') {
        return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid)
      }
      let parsed
      try {
        parsed = JSON.parse(newRaw)
      } catch {
        return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid)
      }
      try {
        const world = restoreLayout(createDefaultWorld(config.portrait), parsed)
        const snapshot = captureLayout(world)
        protectedModes.delete(mode)
        return {
          mode,
          source: 'storage',
          world,
          snapshot,
          canSave: true,
          protected: false,
          needsSave: false,
          reason: null,
          message: ''
        }
      } catch {
        const versionError = isUnsupportedVersion(parsed)
        return protect(
          mode,
          config,
          versionError ? 'unsupported-version' : 'snapshot-invalid',
          versionError ? MESSAGES.unsupportedVersion : MESSAGES.snapshotInvalid
        )
      }
    }

    let oldRaw
    try {
      oldRaw = storage.getItem(config.oldKey)
    } catch {
      return protect(mode, config, 'read-failed', MESSAGES.readFailed)
    }

    protectedModes.delete(mode)
    if (oldRaw === null) {
      return defaultResult(mode, config, { canSave: true, reason: null, message: '' })
    }

    const migrated = parseLegacySnapshot(oldRaw, config.portrait)
    if (!migrated) {
      return defaultResult(mode, config, {
        canSave: true,
        reason: 'legacy-invalid',
        message: MESSAGES.legacyInvalid
      })
    }

    try {
      storage.setItem(config.newKey, JSON.stringify(migrated.snapshot))
      return {
        mode,
        source: 'migrated',
        world: migrated.world,
        snapshot: migrated.snapshot,
        canSave: true,
        protected: false,
        needsSave: false,
        reason: null,
        message: ''
      }
    } catch {
      return {
        mode,
        source: 'migrated',
        world: migrated.world,
        snapshot: migrated.snapshot,
        canSave: true,
        protected: false,
        needsSave: true,
        reason: 'migration-save-failed',
        message: MESSAGES.migrationSaveFailed
      }
    }
  }

  function save(mode, world) {
    const config = getModeConfig(mode)
    if (protectedModes.has(mode)) {
      return {
        ok: false,
        saved: false,
        protected: true,
        reason: 'protected',
        message: MESSAGES.protected
      }
    }

    const snapshot = captureLayout(world)
    const serialized = JSON.stringify(snapshot)
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        saved: false,
        protected: false,
        reason: 'storage-unavailable',
        message: MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(config.newKey, serialized)
      return {
        ok: true,
        saved: true,
        protected: false,
        snapshot,
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        saved: false,
        protected: false,
        reason: 'write-failed',
        message: MESSAGES.writeFailed
      }
    }
  }

  return { load, save }
}
