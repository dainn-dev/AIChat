import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessTokenService } from './access-token.service';
import { AuthSession } from './entities/auth-session.entity';

/** Nest constructs route guards in each controller's host module. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuthSession])],
  providers: [AccessTokenService],
  exports: [AccessTokenService],
})
export class AccessTokenModule {}
