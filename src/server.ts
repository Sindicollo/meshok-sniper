import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import type { Logger } from './logger.js';
import type { AppServer } from './app-server.js';
import { AppError } from './errors.js';
import { registerRoutes, type RouteDeps } from './api/routes.js';

export interface ServerDeps extends RouteDeps {
  logger: Logger;
}

export async function buildServer(deps: ServerDeps): Promise<AppServer> {
  const { config, logger } = deps;

  const app = Fastify({
    loggerInstance: logger,
    trustProxy: true,
    bodyLimit: 1_000_000,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  });

  const uiRoot = resolve(config.uiDir);
  const indexHtml = join(uiRoot, 'index.html');
  const uiBuilt = existsSync(indexHtml);
  if (uiBuilt) {
    await app.register(fastifyStatic, {
      root: uiRoot,
      prefix: '/',
      cacheControl: true,
      maxAge: '5m',
    });
  }

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'Некорректные данные запроса',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    if (error instanceof AppError) {
      return reply.code(error.httpStatus).send({ error: error.message, code: error.code });
    }

    // Ошибки Fastify (битый JSON, пустое тело, слишком большой body и т.п.)
    // должны возвращаться клиенту с их статусом, а не превращаться в 500.
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? (error as { statusCode?: unknown }).statusCode
        : undefined;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      const message = error instanceof Error ? error.message : 'Некорректный запрос';
      return reply.code(statusCode).send({ error: message });
    }

    logger.error(
      { err: error, method: request.method, url: request.url },
      'Необработанная ошибка запроса',
    );
    return reply.code(500).send({ error: 'Внутренняя ошибка сервера' });
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Метод не найден' });
    }

    if (uiBuilt) {
      return reply.type('text/html').sendFile('index.html');
    }

    return reply
      .code(503)
      .type('text/html')
      .send(
        '<h1>UI не собран</h1><p>Выполните <code>npm run build:ui</code> или запустите <code>npm run dev</code>.</p>',
      );
  });

  await registerRoutes(app, deps);
  return app;
}
