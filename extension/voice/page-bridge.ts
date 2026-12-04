import { isVoiceCommand, PORT_MESSAGE, READY_EVENT, type VoiceStatus } from './protocol';

/**
 * Runs in the call page (MAIN world) before the page's own scripts.
 *
 * Translation off: nothing changes, the call sends the page's microphone.
 * Translation on: every audio RTCRtpSender sends Chippi's track instead, so
 * the other side hears only what Chippi plays. `sender.track` and
 * `replaceTrack` keep showing the page its own track, so the call app does not
 * notice; when it mutes (track disabled or replaced by null) Chippi is muted too.
 */
export function installVoiceBridge(): void {
  const Sender = window.RTCRtpSender;
  const PC = window.RTCPeerConnection;
  const trackProp = Sender && Object.getOwnPropertyDescriptor(Sender.prototype, 'track');
  if (!Sender || !PC || !trackProp?.get) return;

  const origReplace = Sender.prototype.replaceTrack;
  const origAddTrack = PC.prototype.addTrack;
  const origAddTransceiver = PC.prototype.addTransceiver;
  const realTrack = (s: RTCRtpSender) => trackProp.get!.call(s) as MediaStreamTrack | null;

  /** What the page believes each audio sender sends. */
  const pageTrack = new WeakMap<RTCRtpSender, MediaStreamTrack | null>();
  const senders = new Set<WeakRef<RTCRtpSender>>();
  const owner = new WeakMap<RTCRtpSender, RTCPeerConnection>();

  let active = false;
  let port: MessagePort | null = null;
  let error = '';
  interface Audio { ctx: AudioContext; bus: GainNode; gate: GainNode; out: MediaStreamTrack }
  let audio: Audio | null = null;
  const playing = new Set<AudioScheduledSourceNode>();
  let nextStart = 0;

  function ensureAudio(): Audio {
    if (!audio) {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      const gate = ctx.createGain(); // 0 while the call app is muted
      const bus = ctx.createGain();
      bus.connect(gate).connect(dest);
      audio = { ctx, bus, gate, out: dest.stream.getAudioTracks()[0]! };
    }
    void audio.ctx.resume();
    return audio;
  }

  function remember(sender: RTCRtpSender, track: MediaStreamTrack | null, pc?: RTCPeerConnection) {
    if (!pageTrack.has(sender)) senders.add(new WeakRef(sender));
    pageTrack.set(sender, track);
    if (pc) owner.set(sender, pc);
  }

  function liveSenders(): RTCRtpSender[] {
    const out: RTCRtpSender[] = [];
    for (const ref of senders) {
      const s = ref.deref();
      const pc = s && owner.get(s);
      if (!s || pc?.signalingState === 'closed') senders.delete(ref);
      else out.push(s);
    }
    return out;
  }

  /** The track this sender should really send now. */
  function wanted(sender: RTCRtpSender): MediaStreamTrack | null {
    const mine = pageTrack.get(sender) ?? null;
    return active && mine && mine.readyState === 'live' ? ensureAudio().out : mine;
  }

  function apply(sender: RTCRtpSender) {
    const want = wanted(sender);
    if (realTrack(sender) === want) return;
    origReplace.call(sender, want).catch((e: unknown) => {
      error = `Could not switch the call audio: ${e instanceof Error ? e.message : e}`;
      report();
    });
  }

  const pageMuted = (list: RTCRtpSender[]) =>
    list.length > 0 && list.every((s) => { const t = pageTrack.get(s); return !t || !t.enabled; });

  function report() {
    const list = liveSenders();
    const muted = pageMuted(list);
    if (audio) audio.gate.gain.value = muted ? 0 : 1;
    const status: VoiceStatus = {
      type: 'status', active, senders: list.length, muted, playing: playing.size > 0, ...(error ? { error } : {}),
    };
    port?.postMessage(status);
  }

  // The page sees its own track, never Chippi's.
  Object.defineProperty(Sender.prototype, 'track', {
    ...trackProp,
    get(this: RTCRtpSender) {
      return pageTrack.has(this) ? pageTrack.get(this) : realTrack(this);
    },
  });

  Sender.prototype.replaceTrack = function (this: RTCRtpSender, track: MediaStreamTrack | null) {
    const audioSender = track ? track.kind === 'audio' : pageTrack.has(this);
    if (!audioSender) return origReplace.call(this, track);
    remember(this, track);
    queueMicrotask(report);
    return origReplace.call(this, wanted(this));
  };

  PC.prototype.addTrack = function (this: RTCPeerConnection, track: MediaStreamTrack, ...streams: MediaStream[]) {
    const sender = origAddTrack.call(this, track, ...streams);
    if (track.kind === 'audio') {
      remember(sender, track, this);
      apply(sender);
      queueMicrotask(report);
    }
    return sender;
  };

  PC.prototype.addTransceiver = function (
    this: RTCPeerConnection, trackOrKind: MediaStreamTrack | string, init?: RTCRtpTransceiverInit,
  ) {
    const t = origAddTransceiver.call(this, trackOrKind, init);
    const track = typeof trackOrKind === 'string' ? null : trackOrKind;
    if ((track?.kind ?? trackOrKind) === 'audio') {
      remember(t.sender, track, this);
      apply(t.sender);
      queueMicrotask(report);
    }
    return t;
  };

  function stopPlaying() {
    for (const src of playing) {
      try { src.stop(); } catch { /* already stopped */ }
    }
    playing.clear();
    nextStart = 0;
  }

  /** Queues a sound after whatever is playing. */
  function schedule(src: AudioScheduledSourceNode, duration: number) {
    const { ctx } = ensureAudio();
    const at = Math.max(ctx.currentTime + 0.02, nextStart);
    nextStart = at + duration;
    playing.add(src);
    src.onended = () => { playing.delete(src); report(); };
    src.start(at);
    if ('stop' in src && !(src instanceof AudioBufferSourceNode)) src.stop(at + duration);
    report();
  }

  /** Spike: a 1.5 s 440 Hz tone with a soft envelope. */
  function testTone() {
    const { ctx, bus } = ensureAudio();
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = 440;
    const at = Math.max(ctx.currentTime + 0.02, nextStart);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(0.5, at + 0.05);
    env.gain.setValueAtTime(0.5, at + 1.4);
    env.gain.linearRampToValueAtTime(0, at + 1.5);
    osc.connect(env).connect(bus);
    schedule(osc, 1.5);
  }

  async function play(bytes: ArrayBuffer) {
    const { ctx, bus } = ensureAudio();
    const buffer = await ctx.decodeAudioData(bytes);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(bus);
    schedule(src, buffer.duration);
  }

  function onCommand(e: MessageEvent) {
    const cmd: unknown = e.data;
    if (!isVoiceCommand(cmd)) return;
    error = '';
    switch (cmd.type) {
      case 'active':
        active = cmd.on;
        if (!active) stopPlaying();
        liveSenders().forEach(apply);
        break;
      case 'test':
        testTone();
        break;
      case 'play':
        play(cmd.audio).catch(() => { error = 'Could not decode the audio.'; report(); });
        break;
      case 'stop':
        stopPlaying();
        break;
    }
    report();
  }

  // The first port wins: ours is posted at document_start, before page scripts.
  window.addEventListener('message', function take(e: MessageEvent) {
    if (e.source !== window || e.data !== PORT_MESSAGE || !e.ports[0]) return;
    e.stopImmediatePropagation();
    window.removeEventListener('message', take, true);
    port = e.ports[0];
    port.onmessage = onCommand;
    report();
  }, true);
  document.dispatchEvent(new CustomEvent(READY_EVENT));

  // Mute state can change without any call we see (track.enabled).
  setInterval(() => { if (port && (active || audio)) report(); }, 500);
}
