import { Module } from '@nestjs/common';
import { AiReportsController } from './ai-reports.controller';

/** Kept separate so DB-less AiModule tests do not need TypeORM providers. */
@Module({ controllers: [AiReportsController] })
export class AiReportsModule {}
