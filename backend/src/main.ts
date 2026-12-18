import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody keeps the unparsed request bytes on req.rawBody; the Razorpay webhook signature is computed over them.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // Profile updates can carry up to 6 resized photos as data URLs; Express' 100kb default is too small.
  app.useBodyParser('json', { limit: '5mb' });

  // Security: HTTP headers
  app.use(helmet());

  // CORS - allow all for easy dev with phone
  app.enableCors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Bypass-Tunnel-Reminder'],
  });

  // Validation: strip unknown fields, transform types, reject extras
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
    transformOptions: { enableImplicitConversion: true },
  }));

  app.setGlobalPrefix('api');

  const port = process.env.PORT || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(`🚀 PetaloMe API running on port ${port}`);
  console.log(`📋 Network Access: http://0.0.0.0:${port}/api`);
}
bootstrap();
