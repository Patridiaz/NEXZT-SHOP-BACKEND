import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

export function createSecurityHeaders() {
  return helmet({
    crossOriginEmbedderPolicy: false,

    crossOriginResourcePolicy: {
      policy: 'same-site',
    },

    strictTransportSecurity:
      process.env.NODE_ENV === 'production'
        ? {
            maxAge: 15552000,
            includeSubDomains: false,
            preload: false,
          }
        : false,

    referrerPolicy: {
      policy: 'no-referrer',
    },

    frameguard: {
      action: 'deny',
    },
  });
}

export function createHttpRateLimits(
  globalLimit = 600,
  authLimit = 20,
) {
  const general = rateLimit({
    windowMs: 60 * 1000,
    limit: globalLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ipv6Subnet: 56,

    skip: req => req.method === 'OPTIONS',

    message: {
      statusCode: 429,
      message: 'Demasiadas solicitudes. Intente nuevamente.',
    },
  });

  const authentication = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ipv6Subnet: 56,

    skip: req =>
      ['OPTIONS', 'GET', 'HEAD'].includes(req.method),

    message: {
      statusCode: 429,
      message: 'Demasiados intentos. Intente mas tarde.',
    },
  });

  return {
    general,
    authentication,
  };
}
