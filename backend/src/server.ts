// Environment must load before anything reads process.env (env.ts validates at import).
import 'dotenv/config';

import { env } from './config/env';
import { createApp } from './app';
import { connectDB } from './config/database';
import { startLobbySweeper } from './services/sessionService';
import { closeStale, recoverAfterRestart } from './services/attendance';
import {
    getCloudflareIceServers,
    getCloudflareTurnStatus,
    isCloudflareTurnConfigured,
} from './services/cloudflareTurn';

const { httpServer, io, realtime } = createApp();

async function start() {
    try {
        await connectDB();

        // Ask Cloudflare once at boot so a dead TURN key is reported in the log
        // and on /api/health immediately, not at the first user's join.
        if (isCloudflareTurnConfigured()) {
            void getCloudflareIceServers().then(() =>
                console.log(`Cloudflare TURN check: ${getCloudflareTurnStatus()}`),
            );
        }

        // Nobody is present in memory after a restart: close attendance left open
        // at each person's last heartbeat. Reconnecting clients open new segments.
        const recovered = await recoverAfterRestart();
        if (recovered) console.log(`Closed ${recovered} attendance segment(s) left open by the previous run`);

        // Cancel lobbies whose host never started the class (ADR-007).
        startLobbySweeper(realtime);

        // Safety net: close attendance nobody is backing any more.
        setInterval(() => {
            closeStale((sessionId, userId) => realtime.presence.isPresent(sessionId, userId)).catch((error) =>
                console.error('Attendance sweeper failed:', error),
            );
        }, 60_000).unref();

        httpServer.listen(env.PORT, () => {
            console.log(`ClassConnect API on port ${env.PORT} (${env.NODE_ENV})`);
            console.log(`Health: http://localhost:${env.PORT}/api/health`);
            console.log(`Allowed origins: ${env.allowedOrigins.join(', ')}`);
            console.log(`TURN: ${env.turnEnabled ? 'configured' : 'NOT configured (STUN only)'}`);
            console.log(`Cloudflare SFU: ${env.sfuEnabled ? 'configured' : 'not configured yet (needed from Phase 3)'}`);
        });
    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
}

process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
});

function shutdown(signal: string) {
    console.log(`\n${signal} received, shutting down.`);
    io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

void start();
