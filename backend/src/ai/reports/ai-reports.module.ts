import { Module } from '@nestjs/common';
import { AiReportsController } from './ai-reports.controller';

/**
 * Separate from `AiModule` on purpose: it needs the database, and the DB-less
 * `ai.e2e-spec.ts` mounts `AiModule` alone.
 */
@Module({ controllers: [AiReportsController] })
export class AiReportsModule {}
