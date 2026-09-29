import { pathToFileURL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

export function configureApp(app: INestApplication) {
  // CORS — the extension UI runs on the chrome-extension://… origin, so fetching localhost:3000 is cross-origin
  app.enableCors();

  // Global validation — strip unknown fields, validate DTOs
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Swagger UI at /api
  const config = new DocumentBuilder()
    .setTitle('Tab Manager API')
    .setDescription('REST API for the Tab Manager Chrome Extension')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api', app, SwaggerModule.createDocument(app, config));
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.listen(process.env.PORT ?? 3000);
}

// Only boot when run directly (node dist/main.js), not when imported in a test
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bootstrap();
}