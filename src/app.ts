import express, { Application, Request } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import { createCorsOptions } from './config/cors';
import { validateEnv } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { createV1Router } from './api/v1';
import { createMetaWebhookRouter } from './modules/webhooks';
import logger from './infrastructure/logging/logger';

function getMetaWebhookRequestPath(req: Request): string | null {
  const requestPath = req.path.replace(/\/+$/, '') || '/';
  if (
    requestPath === '/api/v1/webhooks/meta' ||
    requestPath === '/api/meta/whatsapp/webhook'
  ) {
    return requestPath;
  }
  return null;
}

function isMetaWebhookVerificationRequest(req: Request): boolean {
  return req.method === 'GET' && getMetaWebhookRequestPath(req) !== null;
}

export function createApp(): Application {
  const env = validateEnv();
  const app = express();

  app.use((req, res, next) => {
    const requestPath = getMetaWebhookRequestPath(req);
    if (!requestPath) {
      next();
      return;
    }

    const query = new URLSearchParams(req.url.split('?')[1] ?? '');
    const entry = {
      marker: '[META_WEBHOOK_ENTRY_V1]',
      method: req.method,
      path: requestPath,
      timestamp: new Date().toISOString(),
      verifyTokenEnvironmentConfigured: Boolean(
        process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(),
      ),
      modeParameterPresent: query.has('hub.mode'),
      verifyTokenParameterPresent: query.has('hub.verify_token'),
      challengeParameterPresent: query.has('hub.challenge'),
    };
    console.info('[META_WEBHOOK_ENTRY_V1]', JSON.stringify(entry));

    res.once('finish', () => {
      console.info(
        '[META_WEBHOOK_EXIT_V1]',
        JSON.stringify({
          marker: '[META_WEBHOOK_EXIT_V1]',
          statusCode: res.statusCode,
          path: requestPath,
          correlationId: req.correlationId ?? null,
        }),
      );
    });

    next();
  });

  app.use(helmet());
  app.use(cors(createCorsOptions(env)));
  app.use(requestLogger);

  // Meta webhooks require the raw body for HMAC signature verification.
  const metaWebhookMiddleware = [
    express.raw({ type: 'application/json', limit: '2mb' }),
    createMetaWebhookRouter(),
  ] as const;

  app.use('/api/meta/whatsapp/webhook', ...metaWebhookMiddleware);
  app.use('/api/v1/webhooks/meta', ...metaWebhookMiddleware);

  const processVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  const validatedVerifyToken = env.META_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  console.info(
    '[META_WEBHOOK_DEBUG_BUILD_V1]',
    JSON.stringify({
      marker: '[META_WEBHOOK_DEBUG_BUILD_V1]',
      processVerifyTokenConfigured: processVerifyToken.length > 0,
      validatedVerifyTokenConfigured: validatedVerifyToken.length > 0,
      processAndValidatedVerifyTokensMatch: processVerifyToken === validatedVerifyToken,
      callbackUrlConfigured: Boolean(env.META_WEBHOOK_CALLBACK_URL?.trim()),
      nodeEnv: env.NODE_ENV,
      v1WebhookRouteRegistered: true,
      legacyWebhookRouteRegistered: true,
    }),
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(compression());

  if (env.NODE_ENV !== 'production') {
    app.use(morgan('dev', { skip: isMetaWebhookVerificationRequest }));
  } else {
    app.use(
      morgan('combined', {
        skip: isMetaWebhookVerificationRequest,
        stream: {
          write: (message: string) => logger.info(message.trim()),
        },
      }),
    );
  }

  app.get('/', (_req, res) => {
    res.status(200).json({
      success: true,
      message: 'TrizenDialog backend',
      data: {
        service: 'trizendialog-backend',
        health: '/api/v1/health',
        readiness: '/api/v1/health/ready',
      },
    });
  });

  app.use('/api/v1', createV1Router());

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      message: 'Route not found',
      errorCode: 'NOT_FOUND',
    });
  });

  app.use(errorHandler);

  return app;
}
