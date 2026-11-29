"use strict";

const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { createVoiceService } = require("../src/voice");

class TestSocket extends EventEmitter {
  constructor(url, options) {
    super();
    this.url = new URL(url);
    this.options = options;
    this.readyState = 1;
    this.bufferedAmount = 0;
    this.sent = [];
  }

  send(data, options, done) {
    this.sent.push(options.binary ? Buffer.from(data) : JSON.parse(data));
    done();
  }

  packet(body) {
    this.emit("message", Buffer.from(JSON.stringify(body)), false);
  }

  terminate() {
    this.readyState = 3;
    this.emit("close");
  }

  acknowledgeTencent() {
    this.packet({ code: 0, voice_id: this.url.searchParams.get("voice_id") });
  }
}

function harness(voice = {}) {
  const events = [];
  const sockets = [];
  const service = createVoiceService({
    getSettings: () => ({ voice: { tencentAppId: "12345678", ...voice } }),
    getSecrets: () => ({
      aliyunKey: "test-key",
      tencentSecretId: "test-id",
      tencentSecretKey: "test-secret"
    }),
    emit: (event) => events.push(event),
    connect: (url, options) => {
      const socket = new TestSocket(url, options);
      sockets.push(socket);
      return socket;
    }
  });
  const lastConnection = async () => {
    await new Promise(setImmediate);
    return sockets.at(-1);
  };
  return { service, events, sockets, lastConnection };
}

test("Fun-ASR only feeds PCM after task start and drains final text on stop", async () => {
  const { service, events, lastConnection } = harness({ language: "zh", pauseMs: 1100 });
  const ready = service.start({ channel: "microphone", provider: "aliyun" });
  const socket = await lastConnection();
  socket.emit("open");
  const begin = socket.sent[0];
  assert.equal(socket.options.headers.Authorization, "Bearer test-key");
  assert.equal(begin.header.action, "run-task");
  assert.equal(begin.payload.parameters.sample_rate, 16000);
  assert.equal(begin.payload.parameters.max_sentence_silence, 1100);
  assert.equal(service.push("microphone", new ArrayBuffer(3200)), false);
  socket.packet({ header: { event: "task-started", task_id: begin.header.task_id } });
  await ready;
  assert.equal(service.push("microphone", new ArrayBuffer(3200)), true);
  assert.equal(socket.sent[1].byteLength, 3200);

  const stopping = service.stop("microphone");
  assert.equal(socket.sent[2].header.action, "finish-task");
  const sentence = { sentence_id: 1, text: "练习开始", sentence_end: true };
  socket.packet({ header: { event: "result-generated" }, payload: { output: { sentence } } });
  socket.packet({ header: { event: "task-finished" } });
  await stopping;
  assert.deepEqual(events, [
    { channel: "microphone", type: "ready" },
    { channel: "microphone", type: "final", text: "练习开始" },
    { channel: "microphone", type: "closed" }
  ]);
});

test("Tencent signs official requests, batches standard PCM, and ignores V2 repeated sentences", async () => {
  const { service, events, lastConnection } = harness();
  const standard = service.start({ channel: "playback", provider: "tencent" });
  const v1 = await lastConnection();
  v1.acknowledgeTencent();
  await standard;
  assert.equal(service.push("playback", new ArrayBuffer(3200)), true);
  assert.equal(v1.sent.length, 0);
  service.push("playback", new ArrayBuffer(3200));
  assert.equal(v1.sent[0].byteLength, 6400);
  v1.packet({ code: 0, result: { index: 0, slice_type: 2, voice_text_str: "系统音频" } });

  const separating = service.start({ channel: "room", provider: "tencent", diarization: true });
  const v2 = await lastConnection();
  const url = v2.url;
  const signatureInput = url.hostname + url.pathname + url.search.split("&signature=")[0];
  const expectedSignature = createHmac("sha1", "test-secret").update(signatureInput).digest("base64");
  assert.equal(url.searchParams.get("signature"), expectedSignature);
  assert.equal(url.searchParams.get("result_mod"), "1");
  assert.equal(url.searchParams.get("engine_model_type"), "16k_zh_en_speaker_2.0");
  v2.acknowledgeTencent();
  await separating;

  const first = { sentence_id: 0, sentence: "第一句", sentence_type: 1, speaker_id: 0 };
  const partial = { sentence_id: 1, sentence: "第二", sentence_type: 0, speaker_id: -1 };
  const final = { sentence_id: 1, sentence: "第二句", sentence_type: 1, speaker_id: 1 };
  v2.packet({ code: 0, sentences: { sentence_list: [first, partial] } });
  v2.packet({ code: 0, sentences: { sentence_list: [first, final] } });
  const stopping = service.stop("playback");
  assert.deepEqual(v1.sent.at(-1), { type: "end" });
  v1.packet({ code: 0, final: 1 });
  await stopping;
  service.close();
  assert.deepEqual(events.filter(({ type }) => type === "final"), [
    { channel: "playback", type: "final", text: "系统音频" },
    { channel: "room", type: "final", text: "第一句", speakerId: 0 },
    { channel: "room", type: "final", text: "第二句", speakerId: 1 }
  ]);
  assert.ok(events.some(({ type, speakerId }) => type === "partial" && speakerId === -1));
});

test("Aliyun credentials stay off unrecognized hosts and cancellation closes an in-flight stream", async () => {
  const wrongHost = harness({ aliyunEndpoint: "wss://dashscope.aliyuncs.com.example.com/api-ws/v1/inference" });
  await assert.rejects(wrongHost.service.start({ channel: "mic" }), /官方/);
  assert.equal(wrongHost.sockets.length, 0);

  const { service, events, lastConnection } = harness();
  const ready = service.start({ channel: "mic" });
  const rejected = assert.rejects(ready, /取消/);
  const socket = await lastConnection();
  await service.stop("mic");
  await rejected;
  assert.equal(socket.readyState, 3);
  assert.deepEqual(events, [{ channel: "mic", type: "closed" }]);
});

test("speaker and microphone requests keep their own silence duration", async () => {
  const { service, lastConnection } = harness({
    playbackPauseMs: 1800, microphonePauseMs: 650, pauseMs: 1100
  });
  for (const [role, milliseconds] of [["question", 1800], ["candidate", 650], ["speaker", 650], ["test", 650]]) {
    const channel = "aliyun-" + role;
    const ready = service.start({ channel, provider: "aliyun", role });
    const socket = await lastConnection();
    socket.emit("open");
    assert.equal(socket.sent[0].payload.parameters.max_sentence_silence, milliseconds);
    socket.packet({ header: { event: "task-started" } });
    await ready;
    const stopped = service.stop(channel);
    socket.packet({ header: { event: "task-finished" } });
    await stopped;
  }
  for (const [role, milliseconds] of [["question", 1800], ["candidate", 650]]) {
    const channel = "tencent-" + role;
    const ready = service.start({ channel, provider: "tencent", role });
    const socket = await lastConnection();
    assert.equal(socket.url.searchParams.get("vad_silence_time"), String(milliseconds));
    socket.acknowledgeTencent();
    await ready;
    const stopped = service.stop(channel);
    socket.packet({ code: 0, final: 1 });
    await stopped;
  }
  await assert.rejects(service.start({ channel: "invalid", role: "unrecognized" }), /角色无效/);
  const microphoneQuestion = service.start({ channel: "microphone-question", provider: "aliyun", role: "question", inputType: "microphone" });
  const microphoneSocket = await lastConnection();
  microphoneSocket.emit("open");
  assert.equal(microphoneSocket.sent[0].payload.parameters.max_sentence_silence, 650);
  microphoneSocket.packet({ header: { event: "task-started" } });
  await microphoneQuestion;
  service.close();
});

test("worklet outputs fixed-length PCM16 little-endian chunks across 44.1 kHz block boundaries", () => {
  let Processor;
  const frames = [];
  const source = readFileSync(join(__dirname, "../ui/pcm-worklet.js"), "utf8");
  vm.runInNewContext(source, {
    sampleRate: 44100,
    AudioWorkletProcessor: class {
      port = { postMessage: (data) => frames.push(data) };
    },
    registerProcessor: (_, value) => { Processor = value; }
  });

  const instance = new Processor();
  for (let remaining = 44100; remaining > 0; remaining -= 128) {
    const input = new Float32Array(Math.min(remaining, 128)).fill(-0.5);
    assert.equal(instance.process([[input]], []), true);
  }
  assert.equal(frames.length, 10);
  for (const frame of frames) {
    assert.equal(frame.level, 0.5);
    assert.equal(frame.pcm.byteLength, 3200);
    const pcm = new DataView(frame.pcm);
    for (let offset = 0; offset < pcm.byteLength; offset += 2) {
      assert.equal(pcm.getInt16(offset, true), -16384);
    }
  }
});
