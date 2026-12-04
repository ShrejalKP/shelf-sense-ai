import 'dotenv/config';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { bootstrapEnvOwnerIfConfigured, getAllowedOriginsForRequest } from './server/auth.ts';
import { closeDatabase } from './server/db.ts';
import { apiRouter, healthCheckHandler } from './server/routes.ts';

function validateRuntimeConfig(): {
  port: number;
  host: string;
  isProd: boolean;
  allowPreviewIframe: boolean;
  isHttpsConfigured: boolean;
} {
  const isProd = process.env.NODE_ENV === 'production';
  const allowPreviewIframe = process.env.ALLOW_PREVIEW_IFRAME?.trim().toLowerCase() === 'true';
  const isHttpsConfigured = process.env.COOKIE_SECURE?.trim().toLowerCase() === 'true';

  const rawPort = process.env.PORT?.trim();
  const port = rawPort ? Number(rawPort) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('FATAL: PORT must be an integer between 1 and 65535.');
  }

  const host = process.env.HOST?.trim() || '0.0.0.0';

  if (isProd) {
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && appUrl !== 'MY_APP_URL') {
      let parsed: URL;
      try {
        parsed = new URL(appUrl);
      } catch {
        throw new Error('FATAL: APP_URL must be a valid http:// or https:// URL in production.');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('FATAL: APP_URL must use http: or https: protocol.');
      }
    }

    const corsOrigins = process.env.CORS_ORIGINS?.trim();
    if (corsOrigins) {
      for (const entry of corsOrigins.split(',')) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        if (trimmed === '*') {
          throw new Error('FATAL: Wildcard "*" is forbidden in CORS_ORIGINS.');
        }
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('Invalid protocol');
          }
        } catch {
          throw new Error(`FATAL: Invalid origin entry in CORS_ORIGINS: "${trimmed}".`);
        }
      }
    }

    const adminPw = process.env.ADMIN_PASSWORD?.trim();
    if (adminPw && adminPw !== 'MY_ADMIN_PASSWORD' && adminPw.length < 8) {
      throw new Error('FATAL: ADMIN_PASSWORD must be at least 8 characters when configured.');
    }

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
      console.warn(
        '[ShelfSense Startup] GEMINI_API_KEY is not configured; inventory, sales, and reports remain active, while AI Waste Advisor returns 503 until configured.',
      );
    }
  }

  return { port, host, isProd, allowPreviewIframe, isHttpsConfigured };
}

async function startServer(): Promise<void> {
  const { port, host, isProd, allowPreviewIframe, isHttpsConfigured } = validateRuntimeConfig();
  await bootstrapEnvOwnerIfConfigured();

  const app = express();
  // Enable strict standalone protections in production unless preview iframe compatibility is explicitly requested
  const enforceStandaloneSecurity = isProd && !allowPreviewIframe;

  // Single reverse proxy hop (Nginx on localhost)
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      frameguard: enforceStandaloneSecurity ? { action: 'sameorigin' } : false,
      contentSecurityPolicy: enforceStandaloneSecurity
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              scriptSrcAttr: ["'none'"],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              frameAncestors: ["'self'"],
              upgradeInsecureRequests: isHttpsConfigured ? [] : null,
            },
          }
        : false,
      strictTransportSecurity:
        enforceStandaloneSecurity && isHttpsConfigured
          ? { maxAge: 31536000, includeSubDomains: true }
          : false,
      crossOriginOpenerPolicy: enforceStandaloneSecurity ? { policy: 'same-origin' } : false,
      crossOriginResourcePolicy: enforceStandaloneSecurity ? { policy: 'same-origin' } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.use(
    cors((req, callback) => {
      const origin = req.header('Origin');
      if (!origin) {
        callback(null, { origin: false, credentials: true });
        return;
      }
      const allowed = getAllowedOriginsForRequest(req);
      if (allowed.has(origin)) {
        callback(null, {
          origin: true,
          credentials: true,
          methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
          allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Requested-With'],
        });
      } else {
        callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
      }
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));

  const globalApiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many API requests. Please slow down and try again shortly.' },
  });

  app.get('/health', healthCheckHandler);
  app.use('/api', globalApiLimiter, apiRouter);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Production build not found. Run "npm run build" first.');
      }
    });
  }

  // Safe error handler: handles malformed JSON, CORS denials, and unexpected errors without leaking stack traces
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Error && err.message === 'CORS_ORIGIN_NOT_ALLOWED') {
      res.status(403).json({ error: 'Origin is not permitted by CORS policy.' });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (err instanceof Error && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds the 1 MB limit.' });
      return;
    }
    console.error('[ShelfSense Server Error]', err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  const httpServer = app.listen(port, host, () => {
    console.log(`ShelfSense AI server listening on http://${host}:${port} (${isProd ? 'production' : 'development'})`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[ShelfSense] Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => {
      console.error('[ShelfSense] Forced shutdown after timeout.');
      try {
        closeDatabase();
      } catch {
        // Ignore close error on forced timeout
      }
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    httpServer.close(() => {
      try {
        closeDatabase();
        console.log('[ShelfSense] HTTP server and SQLite WAL closed cleanly.');
        process.exit(0);
      } catch (closeErr: unknown) {
        console.error(
          '[ShelfSense] Error closing SQLite database:',
          closeErr instanceof Error ? closeErr.message : 'Unknown error',
        );
        process.exit(1);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : 'Unknown startup error');
  process.exit(1);
});
