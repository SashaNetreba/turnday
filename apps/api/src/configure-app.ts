import type { INestApplication } from '@nestjs/common';

/** Settings shared by main.ts and the API tests, so the tests run the app as it is served. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
}
