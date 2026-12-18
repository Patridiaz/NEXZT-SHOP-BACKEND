import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    // Node normaliza Authorization y puede ocultar credenciales repetidas.
    const credentials = request.headersDistinct.authorization;
    if (credentials === undefined) return true;

    if (credentials.length !== 1 || !/^Bearer +[^\s,]+$/i.test(credentials[0])) {
      throw new UnauthorizedException();
    }

    // Passport exige firma, vigencia, usuario activo y vínculo de sesión.
    return super.canActivate(context);
  }
}
