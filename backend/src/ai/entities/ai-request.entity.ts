import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AiRequestType, AiSource } from '../enums/source.enum';

/**
 * Metadata-only audit row for one provider call. Request and response payload
 * columns deliberately remain unmapped so application code cannot persist user
 * content through this entity.
 */
@Entity({ name: 'ai_requests' })
export class AiRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'usage_event_id', type: 'uuid', nullable: true })
  usageEventId!: string | null;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'conversation_id', type: 'uuid', nullable: true })
  conversationId!: string | null;

  @Column({ type: 'enum', enumName: 'ai_request_type', enum: AiRequestType })
  type!: AiRequestType;

  @Column({ type: 'enum', enumName: 'content_source', enum: AiSource })
  source!: AiSource;

  @Column({ type: 'text', nullable: true })
  provider!: string | null;

  @Column({ type: 'text', nullable: true })
  model!: string | null;

  @Column({ name: 'tokens_in', type: 'integer', nullable: true })
  tokensIn!: number | null;

  @Column({ name: 'tokens_out', type: 'integer', nullable: true })
  tokensOut!: number | null;

  @Column({ name: 'latency_ms', type: 'integer', nullable: true })
  latencyMs!: number | null;

  @Column({ type: 'text', nullable: true })
  status!: string | null;

  @Column({ name: 'error_code', type: 'text', nullable: true })
  errorCode!: string | null;

  @Column({ name: 'cost_micro_usd', type: 'bigint', nullable: true })
  costMicroUsd!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
