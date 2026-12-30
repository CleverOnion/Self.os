import { ASSET_CATALOG, getAssetSpec } from './asset-catalog.js'

// Pure scene-primitive renderer for catalog assets.
// Keep this module free of direct DOM, Three.js, or global scene imports.

export const SUPPORTED_ASSET_KINDS = Object.freeze(Object.keys(ASSET_CATALOG))

const NOTE_TILTS = Object.freeze([-0.12, 0.07, -0.05, 0.11, -0.08, 0.06])
const NOTE_LINE_SCALES = Object.freeze([0.16, 0.14, 0.17, 0.15, 0.13, 0.16])

function assertValidItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error('Invalid asset: object must be a plain object')
  }
  const spec = getAssetSpec(item.kind)
  if (!spec) {
    throw new Error('Invalid asset: unknown asset kind')
  }
  return spec
}

const BUILDERS = Object.freeze({
  workbench(ctx, root, item, p) {
    const w = item.width
    const d = item.depth
    const topColor = item.color ?? p.oak
    const accent = item.accent ?? p.gold

    ctx.shadow(root, 0, 0.012, 0, w * 1.18, d * 1.55)
    for (const k of [-1, 1]) {
      const lx = k * (w / 2 - 0.15)
      ctx.box(root, p.light, lx, 0.39, 0, 0.14, 0.78, d * 0.84)
      ctx.box(root, p.wood, lx, 0.075, 0, 0.17, 0.11, d * 0.88)
    }
    ctx.box(root, topColor, 0, 0.79, 0, w, 0.12, d, 0.045)
    ctx.box(root, 0xffd294, 0, 0.865, 0, w, 0.06, d, 0.03)
    ctx.lamp(root, -(w / 2 - 0.22), 0.9, -d * 0.15, accent)

    const boxW = Math.min(0.32, w * 0.25)
    ctx.box(root, item.accent ?? 0xc97b52, 0.02, 0.98, -d * 0.08, boxW, 0.16, 0.24, 0.025)
    ctx.box(root, p.cream, 0.02, 1.07, -d * 0.08, boxW * 0.44, 0.035, 0.04, 0.01)
    ctx.mug(root, w / 2 - 0.2, 0.9, d * 0.15, p.mint)
  },

  terminal(ctx, root, item, p) {
    const w = item.width
    const d = item.depth
    const bodyColor = item.color ?? p.oak
    const accent = item.accent ?? p.mint
    const screenIdx = item.screen ?? 6

    ctx.shadow(root, 0, 0.012, 0, w * 1.24, d * 1.5)
    ctx.box(root, p.dark, 0, 0.06, 0, w * 0.86, 0.12, d * 0.82, 0.03)
    ctx.box(root, p.light, 0, 0.43, -d * 0.06, w * 0.74, 0.64, d * 0.68, 0.035)
    ctx.box(root, bodyColor, 0, 0.78, 0, w, 0.11, d, 0.045)
    ctx.box(root, 0xffd294, 0, 0.845, 0, w, 0.04, d, 0.02)

    const monW = Math.min(0.95, Math.max(0.62, w * 0.78))
    const monH = monW * 0.64
    ctx.monitor(root, 0, 0.865, -d * 0.16, screenIdx, monW, 0)

    const kbGroup = ctx.group(root, 0, 0.865, d * 0.22, 0)
    const kbScale = Math.min(1, (w - 0.14) / 1.1)
    if (kbScale < 1 && kbGroup.scale?.setScalar) {
      kbGroup.scale.setScalar(kbScale)
    }
    ctx.keyboard(kbGroup, 0, 0, 0)

    const topY = 0.865 + monH + 0.2 + 0.045
    ctx.cy(root, p.dark, 0, topY + 0.025, -d * 0.16, 0.05, 0.05)
    ctx.ball(root, accent, 0, topY + 0.065, -d * 0.16, 0.048, 0.042, 0.048)
  },

  bookshelf(ctx, root, item, p) {
    const w = item.width
    const d = item.depth
    ctx.shadow(root, 0, 0.012, 0, w * 1.24, d * 1.6)
    ctx.shelf(root, 0, -0.09, w)
    const topPlantScale = Math.min(0.45, Math.max(0.32, w * 0.42))
    ctx.plant(root, 0, 2.445, 0.02, topPlantScale, item.color ?? p.cream)
  },

  cabinet(ctx, root, item, p) {
    const w = item.width
    const d = item.depth
    ctx.shadow(root, 0, 0.012, 0, w * 1.2, d * 1.35)
    ctx.cabinet(root, 0, 0, w)
    const topPlantScale = Math.min(0.48, Math.max(0.32, w * 0.45))
    ctx.plant(root, -w * 0.24, 0.965, -0.06, topPlantScale, item.color ?? p.white)
    ctx.mug(root, w * 0.24, 0.965, 0.1, item.accent ?? p.mint)
  },

  plant(ctx, root, item, p) {
    ctx.plant(root, 0, 0, 0, item.scale, item.color ?? p.cream)
  },

  lamp(ctx, root, item, p) {
    const accent = item.accent ?? item.color ?? p.gold
    ctx.shadow(root, 0, 0.012, 0, 0.62, 0.56)
    ctx.cy(root, p.dark, 0, 0.03, 0, 0.19, 0.06, 0.21)
    ctx.cy(root, p.wood, 0, 0.23, 0, 0.036, 0.36, 0.044)
    ctx.ring(root, accent, 0, 0.41, 0, 0.095, 0.024)
    ctx.lamp(root, 0, 0.41, 0, accent)
  },

  poster(ctx, root, item) {
    ctx.poster(root, 0, 0, 0, item.width, item.height, item.art)
  },

  noticeboard(ctx, root, item, p) {
    const w = item.width
    const h = item.height
    const frameColor = item.color ?? p.cream
    const pinColor = item.accent ?? p.red
    const noteColors = [0xffe66b, p.white, 0xff9392, 0xacf2bf]
    const noteW = w * 0.25
    const noteH = Math.min(0.355, h * 0.32)

    // Centered at local z = 0 so placement comes strictly from the root group transform.
    ctx.box(root, frameColor, 0, 0, 0, w + 0.14, h + 0.14, 0.106, 0.04)
    ctx.box(root, 0xcb8651, 0, 0, 0.067, w, h, 0.05)

    for (let j = 0; j < 6; j++) {
      const nx = (j % 3 - 1) * w * 0.302
      const ny = j < 3 ? h * 0.205 : -h * 0.213
      const note = ctx.group(root, nx, ny, 0.12, 0)
      if (note.rotation) note.rotation.z = NOTE_TILTS[j]
      ctx.box(note, noteColors[j % 4], 0, 0, 0, noteW, noteH, 0.02, 0.006)
      ctx.ball(note, pinColor, 0, noteH * 0.37, 0.03, 0.029)
      for (let b = 0; b < 2; b++) {
        ctx.box(
          note,
          0x966f59,
          0,
          noteH * (0.068 - b * 0.225),
          0.014,
          w * (NOTE_LINE_SCALES[j] - b * 0.025),
          0.024,
          0.01,
          0
        )
      }
    }
  }
})

function resolveRenderItem(item, spec) {
  return {
    id: item.id,
    kind: spec.kind,
    roomId: item.roomId,
    x: Number.isFinite(item.x) ? item.x : 0,
    y: Number.isFinite(item.y) ? item.y : (spec.defaultY ?? 0),
    z: Number.isFinite(item.z) ? item.z : 0,
    yaw: Number.isFinite(item.yaw) ? item.yaw : 0,
    width: Number.isFinite(item.width) ? item.width : spec.defaultWidth,
    depth: Number.isFinite(item.depth) ? item.depth : (spec.defaultDepth ?? 0),
    height: Number.isFinite(item.height) ? item.height : (spec.defaultHeight ?? spec.height),
    scale: Number.isFinite(item.scale) ? item.scale : (spec.defaultScale ?? 1),
    screen: Number.isInteger(item.screen) ? item.screen : (spec.defaultScreen ?? 6),
    art: Number.isInteger(item.art) ? item.art : (spec.defaultArt ?? 6),
    color: item.color,
    accent: item.accent
  }
}

export function renderCatalogObject(ctx, parent, item) {
  const spec = assertValidItem(item)
  if (!ctx || typeof ctx !== 'object' || typeof ctx.group !== 'function') {
    throw new Error('Invalid asset renderer context')
  }
  const resolved = resolveRenderItem(item, spec)
  const root = ctx.group(parent, resolved.x, resolved.y, resolved.z, resolved.yaw)
  if (!root.userData || typeof root.userData !== 'object') {
    root.userData = {}
  }
  root.userData.object = resolved.id
  root.userData.room = resolved.roomId
  root.userData.kind = resolved.kind

  BUILDERS[spec.kind](ctx, root, resolved, ctx.palette)
  return root
}
