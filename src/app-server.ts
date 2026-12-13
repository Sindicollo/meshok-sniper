import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance, FastifyTypeProviderDefault, RawServerDefault } from 'fastify';
import type { Logger } from './logger.js';

/** Тип экземпляра Fastify с нашим pino-логгером. */
export type AppServer = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse<IncomingMessage>,
  Logger,
  FastifyTypeProviderDefault
>;
