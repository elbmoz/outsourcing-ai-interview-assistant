export function captureMicrophone(deviceId) {
  const audio = {
    channelCount: { ideal: 1 },
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };
  if (deviceId && deviceId !== "default") audio.deviceId = { exact: deviceId };
  return navigator.mediaDevices.getUserMedia({ audio, video: false });
}

export async function connectAudio(stream, { onPcm, onLevel, onEnded } = {}) {
  const tracks = stream.getTracks();
  const audioTracks = stream.getAudioTracks().filter((track) => track.readyState === "live");
  let context;
  let source;
  let worklet;
  let stopped = false;
  let closing;

  const stop = () => {
    if (stopped) return closing;
    stopped = true;
    for (const track of tracks) {
      track.removeEventListener("ended", ended);
      track.stop();
    }
    source?.disconnect();
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.port.close();
      worklet.disconnect();
    }
    closing = context && context.state !== "closed"
      ? context.close().catch(() => {})
      : Promise.resolve();
    return closing;
  };

  const ended = () => {
    if (stopped) return;
    void stop();
    onEnded?.();
  };

  try {
    if (!audioTracks.length) throw new Error("音频输入已经断开。");
    context = new AudioContext({ latencyHint: "interactive" });
    for (const track of tracks) track.addEventListener("ended", ended);
    await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
    if (stopped) throw new Error("音频输入已经断开。");

    source = context.createMediaStreamSource(new MediaStream(audioTracks));
    worklet = new AudioWorkletNode(context, "practice-pcm", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      outputChannelCount: [1]
    });
    worklet.port.onmessage = ({ data }) => {
      onPcm?.(data.pcm);
      onLevel?.(data.level);
    };
    worklet.addEventListener("processorerror", ended, { once: true });
    source.connect(worklet);
    // Keep the worklet clock running. The worklet produces silence on its output.
    worklet.connect(context.destination);
    await context.resume();
    if (stopped) throw new Error("音频输入已经断开。");
    return { stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
