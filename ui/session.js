import { captureMicrophone, connectAudio } from '/audio.js';
import { errorText, toast } from '/view.js';

const api = window.practice;
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const demoQuestion = '请讲一讲你是怎么排查一个难以复现的问题的。';
const sample = {
  brief: '先交代问题和约束，再讲你如何缩小排查范围、验证假设，最后给出可以核对的结果。',
  prediction: '### 预测下一问\n如果问题一直无法复现，你会如何验证修复有效？\n\n### 建议简答\n我会先明确验收标准，再结合历史日志、边界测试和小范围验证核对结果；条件允许时补充监控，持续观察同类问题是否再次出现。',
  predictionStatus: 'done',
  detail: '### 把回答组织成四步\n\n1. **交代情境**，说明故障影响、复现频率和你负责的部分。\n2. **缩小范围**，说明用了哪些日志或指标，以及如何划分正常与异常样本。\n3. **验证假设**，讲讲你排除了什么，以及如何确认真正的原因。\n4. **给出结果**，对比修复前后的表现，并说明如何防止同类问题再次发生。\n\n**可以继续练的追问**\n- 如果日志不足，下次你会补什么观测？\n- 当天无法修复时，你会如何缩小影响？',
};
export const modes = {
  interview: { title: '文字与语音', recordTitle: '面试演练', icon: 'mic' },
  vision: { title: '图文答题', recordTitle: '图文练习', icon: 'image' },
  speaker: { title: '说话人分离', recordTitle: '多角色演练', icon: 'people' },
};

export class PracticeSession {
  constructor(options) {
    this.options = options;
    this.record = null;
    this.jobs = new Map();
    this.channels = new Map();
    this.pendingAudio = new Set();
    this.audioEpoch = 0;
    this.paused = false;
    this.audioStarting = false;
    this.turnCutoff = 0;
    this.transcriptCutoff = 0;
    this.partial = new Map();
    this.meter = new Map();
    this.shareTimer = null;
    this.pauseStop = Promise.resolve();
    this.resumeAudio = false;
    this.micGateUntil = 0;
    api.model.onEvent(event => this.onModel(event));
    api.voice.onEvent(event => this.onVoice(event));
    api.mobile.onAction(action => this.onPhone(action));
  }

  start(mode, demo = false) {
    this.paused = false;
    this.demo = demo;
    this.turnCutoff = 0;
    this.transcriptCutoff = 0;
    this.candidate = null;
    this.resumeAudio = false;
    this.micGateUntil = 0;
    this.partial.clear();
    this.meter.clear();
    this.record = { id: newId(), title: modes[mode].recordTitle, mode, startedAt: now(), endedAt: null, turns: [], transcript: [] };
    if (demo) {
      this.record.turns.push({ id: newId(), question: demoQuestion, ...sample, kind: 'text', status: 'done', createdAt: now() });
    }
    this.changed({ persist: false });
  }

  changed({ persist = true } = {}) {
    this.options.onChange();
    if (this.record && persist && !this.demo && (this.record.turns.length || this.record.transcript.length)) {
      api.history.save(this.record).catch(error => toast(errorText(error), 'error'));
    }
    if (!this.shareTimer) this.shareTimer = window.setTimeout(() => this.publish(), 120);
  }

  publish() {
    if (this.shareTimer) window.clearTimeout(this.shareTimer);
    this.shareTimer = null;
    const record = this.record;
    api.mobile.update(record ? {
      active: true, mode: record.mode, paused: this.paused, title: record.title,
      turns: record.turns.slice(-40).map(({ id, question, brief, detail, prediction, predictionStatus, kind, status, imageSummary }) =>
        ({ id, question: question === '[屏幕截图]' && imageSummary ? imageSummary : question, brief, detail, prediction, predictionStatus, kind, status })),
      audioActive: this.channels.size > 0,
      ...this.options.extraState?.(),
    } : { active: false, turns: [] }).catch(() => {});
  }

  messages() {
    const limit = Math.max(1, this.options.getSettings().model.contextTurns);
    const settings = this.options.getSettings().practice;
    const turns = this.record.turns.slice(this.turnCutoff).slice(-limit);
    const transcript = this.record.transcript.slice(this.transcriptCutoff).slice(-limit);
    const dialogue = turns.flatMap(turn => {
      if (turn.kind === 'vision' && !settings.includeImageSummary) return [];
      const answer = turn.kind === 'vision' ? turn.imageSummary || '' : (turn.detail || turn.brief);
      const messages = [{ role: 'user', content: turn.question }];
      if (answer) messages.push({ role: 'assistant', content: answer.slice(0, 5000) });
      return messages.map((message, order) => ({ message, time: turn.createdAt, order }));
    });
    const answers = transcript.filter(item => item.role === 'candidate').map(item => ({
      message: { role: 'user', content: '练习者的口述：' + item.text.slice(0, 1600) },
      time: item.createdAt,
      order: 0,
    }));
    return [...dialogue, ...answers].sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order)
      .slice(-limit * 2).map(({ message }) => message);
  }

  ask(text, images = [], { recorded = false } = {}) {
    if (!this.record || this.paused) return false;
    const question = text.trim() || (images.length ? '[屏幕截图]' : '');
    if (!question) return false;
    if (this.record.turns.length >= 150) {
      toast('本次练习已达 150 题。请结束并开启新练习。', 'error');
      return false;
    }
    const context = this.messages();
    const settings = this.options.getSettings();
    this.cancelPredictions();
    const turn = {
      id: newId(), question, kind: images.length ? 'vision' : 'text',
      brief: '', detail: '', status: 'queued', createdAt: now(),
      prediction: '', predictionStatus: 'idle',
      includeImageSummary: images.length ? settings.practice.includeImageSummary : false,
    };
    this.record.turns.push(turn);
    if (!recorded) this.appendTranscript('question', question);
    if (this.record.turns.length === 1) this.record.title = question.slice(0, 46);

    if (this.demo) {
      turn.brief = sample.brief;
      turn.detail = sample.detail;
      turn.prediction = sample.prediction;
      turn.predictionStatus = 'done';
      turn.status = 'done';
    } else if (!settings.model.baseUrl || !settings.model.name) {
      turn.status = 'saved';
      turn.error = '题目已保存在本机。配置对话模型后即可生成回答。';
    } else {
      const kinds = images.length ? ['vision']
        : this.record.mode === 'vision' ? ['detail']
        : settings.practice.detailedAnswers ? ['brief', 'detail'] : ['brief'];
      turn.status = 'streaming';
      for (const kind of kinds) {
        const id = newId();
        this.jobs.set(id, { turn, kind });
        api.model.start({ id, question, kind, context, images })
          .catch(error => this.onModel({ id, error: errorText(error), done: true }));
      }
      if (!images.length && this.record.mode !== 'vision' && settings.practice.predictNextQuestion === true) {
        const id = newId();
        turn.predictionStatus = 'streaming';
        this.jobs.set(id, { turn, kind: 'prediction' });
        const interviewerQuestions = this.record.turns.slice(this.turnCutoff)
          .filter(item => item.kind === 'text').slice(-Math.min(8, settings.model.contextTurns)).map(item => item.question);
        api.model.start({ id, question, kind: 'prediction', context, interviewerQuestions })
          .catch(error => this.onModel({ id, error: errorText(error), done: true }));
      }
    }
    this.options.onTurn(turn);
    this.changed();
    return turn;
  }

  onModel(event) {
    const job = this.jobs.get(event.id);
    if (!job || !this.record) return;
    const { turn, kind } = job;
    if (kind === 'prediction') {
      if (event.delta) turn.prediction += event.delta;
      if (event.error) { turn.predictionError = event.error; turn.predictionStatus = 'error'; }
      else if (event.done) turn.predictionStatus = 'done';
      if (event.error || event.done) this.jobs.delete(event.id);
      this.changed({ persist: Boolean(event.done || event.error) });
      return;
    }
    if (event.delta) turn[kind === 'brief' ? 'brief' : 'detail'] += event.delta;
    if (event.error) turn.error = event.error;
    if (event.error || event.done) {
      if (event.done && kind === 'vision' && turn.includeImageSummary) {
        turn.imageSummary = turn.detail.split(/\r?\n/).map(line => line.replace(/^[#>*\s-]+/, '').trim()).find(Boolean)?.slice(0, 300) || '';
        if (this.record.turns[0] === turn && this.record.title === '[屏幕截图]' && turn.imageSummary) {
          this.record.title = turn.imageSummary.slice(0, 46);
        }
      }
      this.jobs.delete(event.id);
      if (![...this.jobs.values()].some(item => item.turn === turn && item.kind !== 'prediction')) {
        turn.status = turn.error ? 'error' : 'done';
      }
    }
    this.changed({ persist: Boolean(event.done || event.error) });
  }

  cancelPredictions() {
    for (const [id, job] of this.jobs) {
      if (job.kind !== 'prediction') continue;
      this.jobs.delete(id);
      job.turn.predictionStatus = 'stopped';
      void api.model.cancel(id).catch(() => {});
    }
  }

  appendTranscript(role, text, speakerId) {
    const clean = text.trim();
    if (!this.record || !clean) return;
    this.record.transcript.push({ id: newId(), role, text: clean, speakerId, createdAt: now() });
    if (this.record.transcript.length > 500) {
      const removed = this.record.transcript.length - 500;
      this.record.transcript.splice(0, removed);
      this.transcriptCutoff = Math.max(0, this.transcriptCutoff - removed);
    }
  }

  onVoice(event) {
    const channel = this.channels.get(event.channel);
    if (!channel || !this.record) return;
    if (event.type === 'level') {
      this.meter.set(event.channel, event.level);
      if (channel.role === 'question' && this.options.getSettings().voice.micGateDb > -80) {
        const threshold = this.options.getSettings().voice.micGateDb;
        if (20 * Math.log10(Math.max(event.level, 0.000001)) >= threshold) this.micGateUntil = Date.now() + 180;
      }
      this.options.onMeter();
    } else if (event.type === 'partial') {
      this.partial.set(event.channel, event.text);
      this.changed({ persist: false });
    } else if (event.type === 'final') {
      this.partial.delete(event.channel);
      const speakerId = event.speakerId;
      const diarization = channel.role === 'speaker';
      const role = diarization
        ? (this.candidate === null || !(speakerId >= 0) ? 'speaker' : speakerId === this.candidate ? 'candidate' : 'question')
        : channel.role;
      this.appendTranscript(role, event.text, speakerId);
      if (role === 'question' && !this.paused) this.ask(event.text, [], { recorded: true });
      this.changed();
    } else if (event.type === 'error' || event.type === 'closed') {
      if (event.type === 'error') toast(event.message || '识别连接中断。', 'error');
      const active = this.channels.get(event.channel);
      this.channels.delete(event.channel);
      this.partial.delete(event.channel);
      this.meter.delete(event.channel);
      void active?.connection?.stop();
      this.changed({ persist: false });
    }
  }

  identifyCandidate(speakerId) {
    if (this.record?.mode !== 'speaker' || !Number.isInteger(speakerId) || speakerId < 0) return;
    this.candidate = speakerId;
    this.changed({ persist: false });
    toast(`已将说话人 ${speakerId + 1} 设为练习者。`);
  }

  async startAudio(confirmPlayback) {
    if (this.audioStarting || this.channels.size || !this.record || this.paused) return;
    const settings = this.options.getSettings().voice;
    const mode = this.record.mode;
    const usePlayback = mode !== 'speaker' && settings.usePlayback;
    const useMic = mode === 'speaker' || settings.useMic;
    if (!usePlayback && !useMic) {
      toast('先在偏好设置里启用麦克风或系统声音。', 'error');
      return;
    }
    const epoch = ++this.audioEpoch;
    this.audioStarting = true;
    this.changed({ persist: false });
    const inputs = [];
    const acquire = async (capture, role) => {
      const stream = await capture();
      if (epoch !== this.audioEpoch) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.pendingAudio.add(stream);
      inputs.push({ stream, role });
    };
    try {
      if (usePlayback) {
        if (!await confirmPlayback() || epoch !== this.audioEpoch) return;
        inputs.push({ role: 'question', native: true });
      }
      if (useMic && epoch === this.audioEpoch) {
        await acquire(() => captureMicrophone(settings.microphoneId),
          mode === 'speaker' ? 'speaker' : usePlayback ? 'candidate' : 'question');
      }
      for (const input of inputs) {
        if (epoch !== this.audioEpoch) break;
        const id = newId();
        const connection = input.native ? { stop: () => api.capture.stopPlayback(id) } : null;
        this.channels.set(id, { role: input.role, connection });
        try {
          await api.voice.start({ channel: id, provider: input.role === 'speaker' ? 'tencent' : settings.provider,
            diarization: input.role === 'speaker', role: input.role, inputType: input.native ? 'playback' : 'microphone' });
          if (epoch !== this.audioEpoch || !this.channels.has(id)) break;
          if (input.native) {
            await api.capture.startPlayback(id);
            continue;
          }
          const microphone = await connectAudio(input.stream, {
            onPcm: bytes => {
              if (this.channels.has(id)) {
                const gated = input.role === 'candidate' && this.options.getSettings().voice.micGateDb > -80 && Date.now() < this.micGateUntil;
                api.voice.push(id, gated ? new ArrayBuffer(bytes.byteLength) : bytes);
              }
            },
            onLevel: level => { this.meter.set(id, level); this.options.onMeter(); },
            onEnded: () => { void this.stopChannel(id); },
          });
          if (epoch === this.audioEpoch && this.channels.has(id)) {
            this.channels.get(id).connection = microphone;
            input.attached = true;
            this.pendingAudio.delete(input.stream);
          } else {
            await microphone.stop();
          }
        } catch (error) {
          await this.stopChannel(id);
          throw error;
        }
      }
    } catch (error) {
      if (epoch === this.audioEpoch) toast(errorText(error), 'error');
    } finally {
      for (const input of inputs) {
        if (!input.stream) continue;
        this.pendingAudio.delete(input.stream);
        if (!input.attached) input.stream.getTracks().forEach(track => track.stop());
      }
      if (epoch === this.audioEpoch) {
        this.audioStarting = false;
        this.changed({ persist: false });
      }
    }
  }

  async stopChannel(id) {
    const channel = this.channels.get(id);
    if (!channel) return;
    await channel.connection?.stop();
    await api.voice.stop(id).catch(() => {});
    this.channels.delete(id);
    this.partial.delete(id);
    this.meter.delete(id);
    this.changed({ persist: false });
  }

  async stopAudio() {
    ++this.audioEpoch;
    this.audioStarting = false;
    for (const stream of this.pendingAudio) stream.getTracks().forEach(track => track.stop());
    this.pendingAudio.clear();
    await Promise.all([...this.channels.keys()].map(id => this.stopChannel(id)));
    this.changed({ persist: false });
  }

  async togglePause() {
    if (!this.record) return;
    const record = this.record;
    this.paused = !this.paused;
    this.changed({ persist: false });
    if (this.paused) {
      this.resumeAudio = this.channels.size > 0 || this.audioStarting;
      this.pauseStop = this.stopAudio();
      await this.pauseStop;
    } else {
      const resume = this.resumeAudio;
      this.resumeAudio = false;
      await this.pauseStop;
      if (resume && this.record === record && !this.paused) await this.startAudio(async () => true);
    }
  }

  clearContext() {
    if (!this.record) return;
    this.cancelPredictions();
    this.turnCutoff = this.record.turns.length;
    this.transcriptCutoff = this.record.transcript.length;
    this.changed({ persist: false });
    toast('后续问题使用新的上下文。');
  }

  async finish() {
    if (!this.record || this.finishing) return;
    this.finishing = true;
    const record = this.record;
    this.paused = true;
    await this.stopAudio();
    for (const [id, job] of this.jobs) {
      if (job.kind === 'prediction') job.turn.predictionStatus = 'stopped';
      else job.turn.status = 'stopped';
      void api.model.cancel(id).catch(() => {});
    }
    this.jobs.clear();
    record.endedAt = now();
    try {
      if (!this.demo && (record.turns.length || record.transcript.length)) await api.history.save(record);
    } catch (error) {
      toast(errorText(error), 'error');
      this.finishing = false;
      return;
    }
    this.record = null;
    this.demo = false;
    this.finishing = false;
    this.publish();
    this.options.onFinish();
  }

  async discard() {
    this.paused = true;
    this.resumeAudio = false;
    this.record = null;
    for (const id of this.jobs.keys()) void api.model.cancel(id).catch(() => {});
    this.jobs.clear();
    await this.stopAudio();
    this.publish();
  }

  onPhone(action) {
    if (!this.record) return;
    if (action.type === 'pause') this.togglePause();
    if (action.type === 'clear') this.clearContext();
    if (action.type === 'finish') void this.finish();
    if (action.type === 'question' && typeof action.text === 'string') this.ask(action.text.slice(0, 4000));
    if (action.type === 'screenshot' || action.type === 'screenshot-cache') this.options.onScreenshot?.(action.type === 'screenshot');
  }
}
