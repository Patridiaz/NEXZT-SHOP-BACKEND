import {
  createSecurityHeaders,
  createHttpRateLimits,
} from './common/security/http-security';

import { NestFactory, Reflector } from '@nestjs/core'; // 👈 1. Importar Reflector
import { AppModule } from './app.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard'; // 👈 2. Importar tu guardia
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import cookieParser from 'cookie-parser';
import { SensitiveDataInterceptor } from './common/interceptors/sensitive-data.interceptor';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.set('trust proxy', 1);

  // Configuración de CORS, archivos estáticos, etc.
  app.use(createSecurityHeaders());

  app.enableCors({
   origin: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });
  const rateLimits = createHttpRateLimits();

  app.use(rateLimits.general);
  app.use('/auth', rateLimits.authentication);

  app.useStaticAssets(join(__dirname, '..', 'uploads'), {
    prefix: '/uploads/',
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => {
      res.setHeader(
        'X-Content-Type-Options',
        'nosniff',
      );
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; sandbox",
      );
    },
  });

  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    // ... tus otras opciones
  }));

  app.useGlobalInterceptors(
    new SensitiveDataInterceptor(),
  );

  app.use(cookieParser());

  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`Application is running on: http://localhost:${port}`);
}
bootstrap();
