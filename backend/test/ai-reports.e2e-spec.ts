import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/** `POST /v1/ai/reports`: in-app reporting of AI output (Google Play generative-AI policy). */
describe('AI content reports (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    db = app.get<DataSource>(getDataSourceToken());
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(['reply', 'chat'])(
    'stores a report of %s output for review',
    async (action) => {
      const signup = await http()
        .post('/auth/signup')
        .send({
          email: `report-${action}-${Date.now()}@example.com`,
          password: 'password123',
        });
      const token = signup.body.access_token;

      const res = await http()
        .post('/v1/ai/reports')
        .set({ Authorization: `Bearer ${token}` })
        .send({
          surface: 'keyboard',
          action,
          content: 'a bad suggestion',
        });
      expect(res.status).toBe(202);

      const rows = await db.query(
        `SELECT surface, action, reason, content, reviewed_at FROM ai_content_reports WHERE id = $1`,
        [res.body.id],
      );
      expect(rows).toEqual([
        {
          surface: 'keyboard',
          action,
          reason: 'inappropriate',
          content: 'a bad suggestion',
          reviewed_at: null,
        },
      ]);

      const bad = await http()
        .post('/v1/ai/reports')
        .set({ Authorization: `Bearer ${token}` })
        .send({ surface: 'keyboard', action: 'reply', content: '' });
      expect(bad.status).toBe(400);
    },
  );

  it('requires authentication', async () => {
    const res = await http()
      .post('/v1/ai/reports')
      .send({ surface: 'keyboard', action: 'reply', content: 'x' });
    expect(res.status).toBe(401);
  });
});
