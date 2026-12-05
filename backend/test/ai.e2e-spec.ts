import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/** Regression contract for D9: the obsolete unauthenticated /ai surface is gone. */
describe('Removed AI endpoints (e2e)', () => {
  let app: INestApplication;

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
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(['reply', 'rewrite', 'analyze'])(
    'POST /ai/%s returns 404',
    async (route) => {
      const res = await request(app.getHttpServer())
        .post(`/ai/${route}`)
        .send({});
      expect(res.status).toBe(404);
    },
  );
});
