const api = window.practice.capture;
const MAX_IMAGES = 6;

function frameChanged(before, after, threshold) {
  if (!before || before.width !== after.width || before.height !== after.height ||
      before.pixels.length !== after.pixels.length) return true;
  let changed = 0;
  for (let i = 0; i < before.pixels.length; i += 1) {
    if (Math.abs(before.pixels[i] - after.pixels[i]) > 12) changed += 1;
  }
  return changed / before.pixels.length >= threshold;
}

export class ScreenshotSession {
  constructor({ getSession, getSettings, onChange, onError }) {
    this.getSession = getSession;
    this.getSettings = getSettings;
    this.onChange = onChange;
    this.onError = onError;
    this.attachments = [];
    this.source = null;
    this.timer = null;
    this.busy = false;
    this.lastFrame = null;
    this.pending = null;
    this.pendingImages = [];
    this.generation = 0;
    this.autoBlocked = false;
  }

  state() {
    return {
      captureReady: Boolean(this.source),
      screenshotCacheCount: this.attachments.length,
      autoScreenshot: Boolean(this.timer),
    };
  }

  async select(source) {
    const generation = ++this.generation;
    const selected = await api.select(source.id);
    if (generation !== this.generation) return false;
    this.source = selected;
    this.lastFrame = null;
    this.autoBlocked = false;
    this.onChange();
    this.sync();
    return true;
  }

  addImage(data, label) {
    if (this.attachments.length >= MAX_IMAGES) throw new Error('每道题最多缓存 6 张图像。');
    this.attachments.push({ data, label, id: crypto.randomUUID() });
    this.onChange();
  }

  remove(index) {
    this.attachments.splice(index, 1);
    this.onChange();
  }

  clearSent(images) {
    const sent = new Set(images.map(image => image.id));
    this.attachments = this.attachments.filter(image => !sent.has(image.id));
    this.onChange();
  }

  async capture(send, question = '') {
    const session = this.getSession();
    const record = session.record;
    if (!record || session.paused) throw new Error('请在进行中的会话里截取画面。');
    if (!this.source) throw new Error('请先在电脑端选择截图来源。');
    if (this.busy) throw new Error('正在处理上一张截图，请稍候。');
    if (this.attachments.length >= MAX_IMAGES) throw new Error('缓存已满，请先发送或移除图像。');
    const generation = this.generation;
    this.busy = true;
    this.onChange();
    try {
      const snapshot = await api.take(this.getSettings().practice.jpegQuality);
      if (generation !== this.generation || record !== session.record || session.paused) return false;
      const current = { id: crypto.randomUUID(), data: snapshot.data, label: this.source.name };
      if (!send) {
        this.attachments.push(current);
      } else {
        const images = [...this.attachments, current];
        const turn = session.ask(question, images.map(image => image.data));
        if (!turn) return false;
        this.lastFrame = snapshot.fingerprint;
        this.submitted(turn, images);
      }
      return true;
    } catch (error) {
      if (generation !== this.generation || record !== session.record) return false;
      throw error;
    } finally {
      this.busy = false;
      this.onChange();
      this.sync();
    }
  }

  submitted(turn, images) {
    this.pending = turn;
    this.pendingImages = images;
    this.autoBlocked = false;
    this.sync();
  }

  sync() {
    const session = this.getSession();
    if (this.pending && ['error', 'saved', 'stopped'].includes(this.pending.status)) {
      for (const image of this.pendingImages) {
        if (this.attachments.length < MAX_IMAGES && !this.attachments.some(cached => cached.id === image.id)) {
          this.attachments.push(image);
        }
      }
      this.pendingImages = [];
      this.lastFrame = null;
      if (!this.autoBlocked) this.onError(new Error(this.pending.error || '自动截图已停止，请检查对话模型配置。'));
      this.autoBlocked = true;
      this.pending = null;
      this.onChange();
    }
    if (this.pending?.status === 'done') {
      const images = this.pendingImages;
      this.pending = null;
      this.pendingImages = [];
      this.clearSent(images);
    }
    const settings = this.getSettings().practice;
    const enabled = session.record?.mode === 'vision' && settings.autoScreenshot &&
      this.source && !session.paused && !this.autoBlocked;
    if (!enabled && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.onChange();
    }
    if (enabled && !this.timer && !this.busy) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.tick();
      }, settings.screenshotIntervalSec * 1000);
      this.onChange();
    }
  }

  async tick() {
    const session = this.getSession();
    const record = session.record;
    const generation = this.generation;
    if (!record || session.paused || this.busy || this.pending) {
      this.sync();
      return;
    }
    this.busy = true;
    try {
      const settings = this.getSettings().practice;
      const snapshot = await api.take(settings.jpegQuality);
      if (generation !== this.generation || record !== session.record || session.paused) return;
      if (frameChanged(this.lastFrame, snapshot.fingerprint, settings.screenshotChangeThreshold)) {
        const turn = session.ask('', [snapshot.data]);
        if (turn) {
          this.lastFrame = snapshot.fingerprint;
          this.pending = turn;
          this.pendingImages = [];
        }
      }
    } catch (error) {
      if (generation === this.generation && record === session.record) {
        this.autoBlocked = true;
        this.onError(error);
      }
    } finally {
      this.busy = false;
      this.onChange();
      this.sync();
    }
  }

  reset() {
    ++this.generation;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.source = null;
    this.attachments = [];
    this.lastFrame = null;
    this.pending = null;
    this.pendingImages = [];
    this.autoBlocked = false;
    void api.release().catch(this.onError);
    this.onChange();
  }
}
