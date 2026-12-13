import { pino } from 'pino';

export type Logger = pino.Logger;

export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { app: 'meshok-sniper' },
    redact: {
      paths: ['password', '*.password', 'token', '*.token', 'sellersApiKey', '*.apiKey'],
      censor: '[redacted]',
    },
  });
}
