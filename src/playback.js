const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const FRAME_BYTES = 3200;
const unavailable = '无法采集 Windows 系统声音。请检查当前播放设备。';

function createPlayback(executable, { onPcm, onLevel, onError }) {
  let active = null;

  function stop(channel) {
    const capture = active;
    if (!capture || (channel && capture.channel !== channel)) return Promise.resolve();
    if (capture.stopping) return capture.stopping;
    capture.stopping = new Promise(resolve => {
      const timeout = setTimeout(() => capture.child.kill(), 800);
      capture.child.once('close', () => {
        clearTimeout(timeout);
        resolve();
      });
      capture.child.stdin.end();
    });
    return capture.stopping;
  }

  async function start(channel) {
    if (typeof channel !== 'string' || !/^[a-f0-9-]{36}$/.test(channel)) throw new Error('无效的语音会话。');
    if (active) throw new Error('系统声音已在另一项语音采集中使用。');
    const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const capture = { child, channel, ready: false, stopping: null };
    active = capture;
    child.stdin.on('error', () => {});
    let tail = Buffer.alloc(0);
    child.stdout.on('data', bytes => {
      if (!capture.ready || capture.stopping) return;
      const frames = tail.length ? Buffer.concat([tail, bytes]) : bytes;
      let offset = 0;
      while (offset + FRAME_BYTES <= frames.length) {
        const pcm = frames.subarray(offset, offset + FRAME_BYTES);
        onPcm(channel, pcm);
        let energy = 0;
        for (let i = 0; i < FRAME_BYTES; i += 8) energy += (pcm.readInt16LE(i) / 32768) ** 2;
        onLevel(channel, Math.sqrt(energy / (FRAME_BYTES / 8)));
        offset += FRAME_BYTES;
      }
      tail = frames.subarray(offset);
    });

    await new Promise((resolve, reject) => {
      const startup = setTimeout(() => {
        reject(new Error(unavailable));
        void stop(channel);
      }, 6000);
      const status = createInterface({ input: child.stderr });
      status.on('line', line => {
        if (line.trim() !== 'READY' || capture.ready || capture.stopping) return;
        clearTimeout(startup);
        capture.ready = true;
        resolve();
      });
      child.once('error', () => reject(new Error(unavailable)));
      child.once('close', () => {
        clearTimeout(startup);
        status.close();
        if (active === capture) active = null;
        if (!capture.ready) reject(new Error(unavailable));
        else if (!capture.stopping) onError(channel, 'Windows 系统声音采集已断开。');
      });
    });
  }

  return { start, stop };
}

module.exports = { createPlayback };
