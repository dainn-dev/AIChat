import { Module, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SttConfig } from '../config/configuration';
import { LiveModule } from '../live/live.module';
import { UsageModule } from '../usage/usage.module';
import { SttGateway } from './stt.gateway';
import { STT_UPSTREAM_FACTORY, SttRelayService } from './stt-relay.service';
import { DeepgramUpstream } from './upstream/deepgram.upstream';
import { SonioxUpstream } from './upstream/soniox.upstream';
import { StubUpstream } from './upstream/stub.upstream';
import { SttUpstreamFactory } from './upstream/stt-upstream';

/** Picks the provider from config; keyless → the deterministic stub. */
export const sttUpstreamFactory: Provider = {
  provide: STT_UPSTREAM_FACTORY,
  inject: [ConfigService],
  useFactory: (config: ConfigService): SttUpstreamFactory => {
    const stt = config.getOrThrow<SttConfig>('stt');
    if (stt.provider === 'soniox') {
      return (cfg, events) =>
        new SonioxUpstream(cfg, events, stt.apiKey, stt.sonioxModel);
    }
    if (stt.provider === 'deepgram') {
      return (cfg, events) =>
        new DeepgramUpstream(cfg, events, stt.apiKey, stt.deepgramModel);
    }
    return (cfg, events) => new StubUpstream(cfg, events);
  },
};

/** Speech-to-text relay (`/v1/stt/stream`). */
@Module({
  imports: [UsageModule, LiveModule],
  providers: [SttRelayService, SttGateway, sttUpstreamFactory],
})
export class SttModule {}
