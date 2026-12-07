import {
  BYTES_PER_SECOND,
  SttStreamConfig,
  SttUpstream,
  SttUpstreamEvents,
} from './stt-upstream';

/**
 * Keyless, deterministic provider for local dev and tests: every second of
 * audio becomes the utterance `speech <n>`. It does not translate, so the
 * relay's translation path runs too.
 */
export class StubUpstream implements SttUpstream {
  readonly translates = false;
  private bytes = 0;
  private said = 0;
  private open_ = false;

  constructor(
    private readonly cfg: SttStreamConfig,
    private readonly events: SttUpstreamEvents,
  ) {}

  open(): Promise<void> {
    this.open_ = true;
    return Promise.resolve();
  }

  send(pcm: Buffer): void {
    if (!this.open_) return;
    this.bytes += pcm.length;
    if (this.bytes % BYTES_PER_SECOND) {
      this.events.provisional(`speech ${this.said + 1}`);
    }
    while (this.bytes >= (this.said + 1) * BYTES_PER_SECOND) {
      this.said++;
      this.events.original(`speech ${this.said}`, {
        language: this.cfg.from === 'auto' ? 'en' : this.cfg.from,
        speaker: null,
      });
      this.events.endpoint();
    }
  }

  finish(): Promise<void> {
    this.close();
    return Promise.resolve();
  }

  close(): void {
    this.open_ = false;
  }
}
