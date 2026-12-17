import {
  createSessionBinding,
  matchesSessionBinding,
} from './session-binding';
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly config: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: any) {
    const userId = payload.sub;

    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new UnauthorizedException('Token inválido');
    }

    const user = await this.usersService.findById(userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedException(
        'Usuario inexistente o desactivado',
      );
    }

    const expected = createSessionBinding(
      user,
      this.config.getOrThrow<string>('JWT_SECRET'),
    );

    if (!matchesSessionBinding(payload.sb, expected)) {
      throw new UnauthorizedException(
        'Sesion invalidada. Inicie sesion nuevamente.',
      );
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      rut: user.rut,
    };
  }
}
