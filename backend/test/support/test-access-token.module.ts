import { Global, Module } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AccessTokenService } from '../../src/auth/access-token.service';
import { AuthSession } from '../../src/auth/entities/auth-session.entity';

export const TEST_SESSION_ID = '10000000-0000-4000-8000-000000000000';
export const TEST_USER_ID = '20000000-0000-4000-8000-000000000001';
export const TEST_USER_IDS: Record<string, string> = {
  free: TEST_USER_ID,
  plus: '20000000-0000-4000-8000-000000000002',
  pro: '20000000-0000-4000-8000-000000000003',
};

/** Use real JWT verification with an in-memory active-session lookup. */
@Global()
@Module({
  providers: [
    AccessTokenService,
    {
      provide: getRepositoryToken(AuthSession),
      useValue: {
        exists: async ({ where }: { where: { id: string; userId: string } }) =>
          where.id === TEST_SESSION_ID &&
          Object.values(TEST_USER_IDS).includes(where.userId),
      },
    },
  ],
  exports: [AccessTokenService],
})
export class TestAccessTokenModule {}
