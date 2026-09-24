import { pathToFileURL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

export function configureApp(app: INestApplication) {
  // CORS — extension UI chạy ở origin chrome-extension://…, fetch localhost:3000 là cross-origin
  app.enableCors();

  // Validation toàn cục — strip unknown fields, validate DTOs
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Swagger UI tại /api
  const config = new DocumentBuilder()
    .setTitle('Tab Manager API')
    .setDescription('REST API cho Tab Manager Chrome Extension')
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

// Chỉ tự boot khi chạy trực tiếp (node dist/main.js), không khi bị import trong test
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bootstrap();
}