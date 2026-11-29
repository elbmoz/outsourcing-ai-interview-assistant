const LISTING_LIFETIME = 120_000;
const FINGERPRINT_WIDTH = 96;
const FINGERPRINT_HEIGHT = 60;
const SAMPLE_DELTA = 12;

function imageFingerprint(image) {
  const { width, height } = image.getSize();
  const bitmap = image.resize({
    width: FINGERPRINT_WIDTH,
    height: FINGERPRINT_HEIGHT,
    quality: 'good',
  }).toBitmap({ scaleFactor: 1 });
  const count = FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT;
  if (bitmap.length !== count * 4) throw new Error('截图分析失败，请重新选择画面。');
  const pixels = new Array(count);
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    const alpha = bitmap[offset + 3] / 255;
    const luminance = (29 * bitmap[offset] + 150 * bitmap[offset + 1] + 77 * bitmap[offset + 2]) / 256;
    pixels[i] = Math.round(luminance * alpha + 255 * (1 - alpha));
  }
  return { width, height, pixels };
}

function frameChanged(before, after, threshold = 0.015) {
  if (!before || !after || before.width !== after.width || before.height !== after.height) return true;
  if (!Array.isArray(before.pixels) || !Array.isArray(after.pixels) ||
      before.pixels.length === 0 || before.pixels.length !== after.pixels.length) return true;
  const limit = Number.isFinite(threshold) ? Math.min(1, Math.max(0, threshold)) : 0.015;
  let changed = 0;
  for (let i = 0; i < after.pixels.length; i++) {
    if (Math.abs(before.pixels[i] - after.pixels[i]) > SAMPLE_DELTA) changed++;
  }
  return changed > 0 && changed / after.pixels.length >= limit;
}

function createCaptureService({ desktopCapturer, excludeSource = () => null }) {
  let listed = new Map();
  let listedAt = 0;
  let selected = null;
  let revision = 0;

  function availableSource(source) {
    return /^(?:screen|window):/.test(source.id) && source.id !== excludeSource();
  }

  function listedSource(id) {
    const source = listed.get(id);
    if (!source || Date.now() - listedAt > LISTING_LIFETIME || !availableSource(source)) {
      throw new Error('截图来源已失效，请重新选择屏幕或窗口。');
    }
    return source;
  }

  async function capture(id, quality) {
    if (id === excludeSource()) throw new Error('请选择其他屏幕或窗口作为截图来源。');
    const type = id.startsWith('screen:') ? 'screen' : 'window';
    const found = await desktopCapturer.getSources({
      types: [type],
      thumbnailSize: { width: 1920, height: 1200 },
    });
    const source = found.find(item => item.id === id && availableSource(item));
    if (!source || source.thumbnail.isEmpty()) {
      throw new Error('所选画面已关闭或暂时无法捕获，请重新选择来源。');
    }
    const jpegQuality = Math.min(95, Math.max(40, Math.round(Number(quality) || 80)));
    const data = 'data:image/jpeg;base64,' + source.thumbnail.toJPEG(jpegQuality).toString('base64');
    return { data, fingerprint: imageFingerprint(source.thumbnail) };
  }

  return {
    async sources() {
      const found = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 256, height: 144 },
      });
      const sources = found.filter(availableSource);
      listed = new Map(sources.map(source => [source.id, source]));
      listedAt = Date.now();
      return sources.map(source => ({
        id: source.id,
        name: source.name,
        thumbnail: source.thumbnail.isEmpty() ? null : source.thumbnail.toDataURL(),
      }));
    },

    select(id) {
      const source = listedSource(id);
      selected = { id: source.id, name: source.name };
      revision++;
      return { ...selected };
    },

    async take(quality) {
      if (!selected) throw new Error('请先在电脑上选择截图来源。');
      const currentRevision = revision;
      const result = await capture(selected.id, quality);
      if (revision !== currentRevision) throw new Error('截图已取消，来源或会话已改变。');
      return result;
    },

    async image(id, quality) {
      const source = listedSource(id);
      const result = await capture(source.id, quality);
      return result.data;
    },

    status() {
      return selected ? { ...selected } : null;
    },

    clear() {
      selected = null;
      listed.clear();
      listedAt = 0;
      revision++;
    },
  };
}

module.exports = { createCaptureService, frameChanged };
