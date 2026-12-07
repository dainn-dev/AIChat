import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { UsageModule } from '../usage/usage.module';
import { ExtensionController } from './extension.controller';
import { ExtensionService } from './extension.service';

/** Browser extension backend: chat tools over the shared AI pipeline and quotas. */
@Module({
  imports: [AuthModule, AiModule, UsageModule],
  controllers: [ExtensionController],
  providers: [ExtensionService],
})
export class ExtensionModule {}
