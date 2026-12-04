/**
 * Application assembly, separated from process startup so tests can build an
 * app in-process without binding a port or connecting to the database.
 */

import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createServer, Server as HttpServer } from 'http';
import { Server as IOServer } from 'socket.io';

import { env } from './config/env';
import webrtcRoutes from './routes/webrtcRoutes';
import authRoutes from './routes/authRoutes';
import { getInstitution } from './controllers/authController';
import { apiLimiter } from './middleware/rateLimit';
import { registerSocketHandlers } from './sockets';
import { getCloudflareTurnStatus } from './services/cloudflareTurn';
import { classRoutes, sessionRoutes } from './routes/classRoutes';
import { createRealtime, type Realtime } from './services/realtime';
import { AppError } from './utils/errors';
import { sendError } from './utils/http';

export interface AppBundle {
    app: Application;
    httpServer: HttpServer;
    io: IOServer;
    realtime: Realtime;
}

export interface AppOptions {
    /** How often batched participant joins/leaves are broadcast. Tests shorten it. */
    presenceFlushMs?: number;
    /** How often attendance heartbeats are written for present users. */
    heartbeatMs?: number;
}

export function createApp(options: AppOptions = {}): AppBundle {
    const app: Application = express();
    const httpServer = createServer(app);

    const io = new IOServer(httpServer, {
        cors: { origin: env.allowedOrigins, methods: ['GET', 'POST'], credentials: true },
        // Dead connections are detected within ~40 s; attendance closes at the
        // last packet seen, so detection speed does not affect accuracy.
        pingInterval: 20_000,
        pingTimeout: 20_000,
        // Socket messages are small (SDP goes over REST); refuse anything large.
        maxHttpBufferSize: 64 * 1024,
    });
    app.set('io', io);

    const realtime = createRealtime(io, {
        presenceFlushMs: options.presenceFlushMs ?? 1000,
        heartbeatMs: options.heartbeatMs ?? 30_000,
    });
    app.set('realtime', realtime);
    io.engine.on('close', () => realtime.stop());

    // Behind a proxy the client IP is in X-Forwarded-For; the rate limiter needs it.
    app.set('trust proxy', 1);

    app.use(helmet({ crossOriginEmbedderPolicy: false, contentSecurityPolicy: false }));
    app.use(
        cors({
            origin: env.allowedOrigins,
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
            credentials: true,
            allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With'],
        }),
    );
    app.use(express.json({ limit: '1mb' }));

    registerSocketHandlers(io, realtime);

    // Above the rate limiter so uptime probes are never throttled.
    app.get('/api/health', (_req: Request, res: Response) => {
        res.status(200).json({
            success: true,
            data: {
                service: 'classconnect-api',
                timestamp: new Date().toISOString(),
                turnConfigured: env.turnEnabled,
                /** Last Cloudflare TURN outcome: unconfigured | unchecked | ok | rejected | unreachable. */
                cloudflareTurn: getCloudflareTurnStatus(),
                sfuConfigured: env.sfuEnabled,
            },
        });
    });

    app.use('/api', apiLimiter);
    app.get('/api/institution', getInstitution);
    app.use('/api/auth', authRoutes);
    app.use('/api/classes', classRoutes);
    app.use('/api/sessions', sessionRoutes);
    app.use('/api/webrtc', webrtcRoutes);

    app.use((_req: Request, res: Response) => {
        res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Route not found' });
    });

    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
        if (err instanceof AppError) {
            sendError(res, err.status, err.code, err.message);
            return;
        }
        // Malformed JSON body.
        if (err?.type === 'entity.parse.failed') {
            sendError(res, 400, 'VALIDATION_ERROR', 'Request body is not valid JSON.');
            return;
        }
        console.error('Unhandled error:', err);
        res.status(err.status || 500).json({
            success: false,
            code: 'INTERNAL_ERROR',
            message: env.isProduction ? 'Internal server error' : err.message || 'Internal server error',
        });
    });

    return { app, httpServer, io, realtime };
}
