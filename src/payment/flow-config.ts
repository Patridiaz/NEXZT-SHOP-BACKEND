import { ServiceUnavailableException } from '@nestjs/common';

// La compilación optimizada de QA también usa NODE_ENV=production.
const environments = [
  {
    base: 'https://sandbox.flow.cl/api',
    frontend: ['https://qa.nextz.cl'],
    api: 'https://api-qa.nextz.cl',
    paymentOrigins: ['https://sandbox.flow.cl'],
  },
  {
    base: 'https://www.flow.cl/api',
    frontend: ['https://nextz.cl', 'https://www.nextz.cl'],
    api: 'https://api.nextz.cl',
    paymentOrigins: ['https://www.flow.cl', 'https://flow.cl'],
  },
];

export function flowConfig() {
  const { FLOW_BASE_URL, FRONTEND_URL, FRONTEND_SUCCESS_URL,
    FLOW_CONFIRM_URL, FLOW_RETURN_URL } = process.env;
  const profile = environments.find(env => env.base === FLOW_BASE_URL);
  if (!profile || !FRONTEND_URL || !profile.frontend.includes(FRONTEND_URL) ||
      FRONTEND_SUCCESS_URL !== FRONTEND_URL + '/checkout/success' ||
      FLOW_CONFIRM_URL !== profile.api + '/payments/confirm' ||
      FLOW_RETURN_URL !== profile.api + '/payments/return') {
    throw new ServiceUnavailableException('Configuración de pagos inválida');
  }

  return {
    frontend: FRONTEND_URL,
    success: FRONTEND_SUCCESS_URL,
    confirm: FLOW_CONFIRM_URL,
    paymentReturn: FLOW_RETURN_URL,
    base: profile.base,
    allowsPaymentUrl(value: string): boolean {
      try {
        const url = new URL(value);
        return !url.username && !url.password && profile.paymentOrigins.includes(url.origin) &&
          url.protocol === 'https:';
      } catch {
        return false;
      }
    },
  };
}
