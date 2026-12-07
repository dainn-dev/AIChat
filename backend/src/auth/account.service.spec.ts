import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { Repository } from 'typeorm';
import { MailService } from '../mail/mail.service';
import { AccountService } from './account.service';
import { AuthService } from './auth.service';
import { AuthSession } from './entities/auth-session.entity';
import { AuthToken } from './entities/auth-token.entity';
import { User } from './entities/user.entity';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';

const user = (over: Partial<User> = {}): User =>
  ({
    id: 'u1',
    email: 'an@example.com',
    passwordHash: null,
    displayName: null,
    tier: 'free',
    emailVerifiedAt: null,
    googleSub: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  }) as User;

describe('AccountService', () => {
  let users: {
    findOne: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    manager: { transaction: jest.Mock; query: jest.Mock };
  };
  let sessions: Record<string, jest.Mock>;
  let tokens: {
    save: jest.Mock;
    create: jest.Mock;
    exists: jest.Mock;
    manager: { query: jest.Mock };
  };
  let mail: { send: jest.Mock };
  let google: { enabled: boolean; verify: jest.Mock };
  let auth: Partial<AuthService>;
  let tx: { query: jest.Mock };
  let service: AccountService;

  beforeEach(() => {
    tx = { query: jest.fn().mockResolvedValue([]) };
    users = {
      findOne: jest.fn(),
      save: jest.fn(async (u: User) => u),
      create: jest.fn((u: Partial<User>) => ({
        id: 'new',
        createdAt: new Date(),
        ...u,
      })),
      update: jest.fn(),
      manager: {
        transaction: jest.fn(async (fn: (m: typeof tx) => unknown) => fn(tx)),
        query: jest.fn(),
      },
    };
    sessions = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      find: jest.fn().mockResolvedValue([]),
    };
    tokens = {
      save: jest.fn(),
      create: jest.fn((t: Partial<AuthToken>) => t),
      exists: jest.fn().mockResolvedValue(false),
      manager: { query: jest.fn() },
    };
    mail = { send: jest.fn() };
    google = { enabled: true, verify: jest.fn() };
    auth = {
      issueSession: jest
        .fn()
        .mockResolvedValue({ access_token: 'a', refresh_token: 'r' }),
      hashToken: (t: string) => `h(${t})`,
      normalizeEmail: (e: string) => e.trim().toLowerCase(),
    };
    service = new AccountService(
      users as unknown as Repository<User>,
      sessions as unknown as Repository<AuthSession>,
      tokens as unknown as Repository<AuthToken>,
      auth as AuthService,
      mail as unknown as MailService,
      google as unknown as GoogleIdTokenVerifier,
      {
        getOrThrow: () => ({
          portalUrl: 'https://portal.test',
          verifyEmailTtlHours: 48,
          resetPasswordTtlMinutes: 60,
          bcryptRounds: 4,
        }),
      } as unknown as ConfigService,
    );
  });

  describe('email links', () => {
    it('emails a verification link and stores only the token hash', async () => {
      users.findOne.mockResolvedValue(user());
      await service.requestVerification('u1');
      const saved = tokens.save.mock.calls[0][0];
      const url = /https:\/\/portal\.test\/verify-email\?token=([\w-]+)/.exec(
        mail.send.mock.calls[0][0].text,
      )!;
      expect(saved).toMatchObject({
        purpose: 'verify_email',
        tokenHash: `h(${url[1]})`,
      });
      expect(JSON.stringify(saved)).not.toContain(`"${url[1]}"`);
    });

    it('refuses a verified email and a second request within a minute', async () => {
      users.findOne.mockResolvedValue(user({ emailVerifiedAt: new Date() }));
      await expect(service.requestVerification('u1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      users.findOne.mockResolvedValue(user());
      tokens.exists.mockResolvedValue(true);
      await expect(service.requestVerification('u1')).rejects.toBeInstanceOf(
        HttpException,
      );
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('verifies with a valid link only', async () => {
      tokens.manager.query.mockResolvedValueOnce([[{ user_id: 'u1' }], 1]);
      await service.verifyEmail('tok-123456789012345678');
      expect(tokens.manager.query.mock.calls[0][1]).toEqual([
        'h(tok-123456789012345678)',
        'verify_email',
      ]);
      expect(users.update).toHaveBeenCalled();

      tokens.manager.query.mockResolvedValueOnce([[], 0]);
      await expect(service.verifyEmail('used')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('says nothing about unknown emails on forgot password', async () => {
      users.findOne.mockResolvedValue(null);
      await expect(
        service.forgotPassword('nobody@example.com'),
      ).resolves.toBeUndefined();
      expect(mail.send).not.toHaveBeenCalled();

      users.findOne.mockResolvedValue(user({ passwordHash: 'x' }));
      await service.forgotPassword(' An@Example.com ');
      expect(users.findOne).toHaveBeenLastCalledWith({
        where: { email: 'an@example.com' },
      });
      expect(mail.send.mock.calls[0][0].text).toContain(
        'https://portal.test/reset-password?token=',
      );
    });

    it('resets the password, signs out everywhere and verifies the email', async () => {
      tokens.manager.query.mockResolvedValueOnce([[{ user_id: 'u1' }], 1]);
      await service.resetPassword('tok', 'new-password');
      const sql = tx.query.mock.calls.map((c) => c[0]).join('\n');
      expect(sql).toMatch(
        /SET password_hash = \$2, email_verified_at = COALESCE/,
      );
      expect(sql).toMatch(/UPDATE auth_sessions SET revoked_at = now\(\)/);
      expect(
        await bcrypt.compare('new-password', tx.query.mock.calls[0][1][1]),
      ).toBe(true);
    });
  });

  describe('google', () => {
    const identity = {
      sub: 'g1',
      email: 'an@example.com',
      emailVerified: true,
      name: 'An',
    };

    it('creates a verified account without a password', async () => {
      google.verify.mockResolvedValue(identity);
      users.findOne.mockResolvedValue(null);
      const res = await service.google('id-token', 'web');
      expect(res.created).toBe(true);
      expect(users.create.mock.calls[0][0]).toMatchObject({
        googleSub: 'g1',
        passwordHash: null,
        tier: 'free',
      });
      expect(res.user).toMatchObject({
        email_verified: true,
        has_password: false,
        google_linked: true,
      });
      expect(auth.issueSession).toHaveBeenCalledWith(expect.anything(), 'web');
    });

    it('links an existing account with the same verified email', async () => {
      google.verify.mockResolvedValue(identity);
      users.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          user({ passwordHash: 'x', emailVerifiedAt: new Date() }),
        );
      const res = await service.google('id-token');
      expect(res.created).toBe(false);
      expect(users.save.mock.calls[0][0]).toMatchObject({ googleSub: 'g1' });
    });

    it('requires prior verification before linking a password account', async () => {
      google.verify.mockResolvedValue(identity);
      users.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(user({ passwordHash: 'x' }));
      await expect(service.google('id-token')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(auth.issueSession).not.toHaveBeenCalled();
      expect(users.save).not.toHaveBeenCalled();
    });

    it('never links on an unverified Google email or to another Google id', async () => {
      google.verify.mockResolvedValue({ ...identity, emailVerified: false });
      users.findOne.mockResolvedValue(null);
      await expect(service.google('id-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      google.verify.mockResolvedValue(identity);
      users.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(user({ googleSub: 'g-other' }));
      await expect(service.google('id-token')).rejects.toBeInstanceOf(
        ConflictException,
      );

      google.verify.mockResolvedValue(null);
      await expect(service.google('bad')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('account', () => {
    it('needs the current password to change it, then starts one fresh session', async () => {
      const hash = await bcrypt.hash('old-password', 4);
      users.findOne.mockResolvedValue(user({ passwordHash: hash }));
      await expect(
        service.changePassword('u1', { new_password: 'new-password' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      const res = await service.changePassword('u1', {
        current_password: 'old-password',
        new_password: 'new-password',
        client: 'web',
      });
      expect(res).toEqual({ access_token: 'a', refresh_token: 'r' });
      expect(sessions.update).toHaveBeenCalled();
    });

    it('lets a Google-only account set a first password', async () => {
      users.findOne.mockResolvedValue(user({ googleSub: 'g1' }));
      await service.changePassword('u1', { new_password: 'new-password' });
      expect(users.save.mock.calls[0][0].passwordHash).toBeTruthy();
    });

    it('revokes only its own sessions', async () => {
      sessions.update.mockResolvedValue({ affected: 0 });
      await expect(
        service.revokeSession('u1', 's-of-someone-else'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(sessions.update.mock.calls[0][0]).toMatchObject({
        id: 's-of-someone-else',
        userId: 'u1',
      });
    });

    it('deletes the account and its counters after both confirmations', async () => {
      const hash = await bcrypt.hash('pw-123456', 4);
      users.findOne.mockResolvedValue(user({ passwordHash: hash }));
      await expect(
        service.deleteAccount('u1', {
          confirm_email: 'other@example.com',
          password: 'pw-123456',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.deleteAccount('u1', {
          confirm_email: 'an@example.com',
          password: 'nope',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await service.deleteAccount('u1', {
        confirm_email: 'AN@example.com',
        password: 'pw-123456',
      });
      const sql = tx.query.mock.calls.map((c) => c[0]);
      expect(sql).toEqual([
        'DELETE FROM usage_counters WHERE user_id = $1',
        'DELETE FROM spend_counters WHERE user_id = $1',
        'DELETE FROM users WHERE id = $1',
      ]);
    });
  });
});
