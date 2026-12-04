import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiClient, startTestServer, type TestServer } from './helpers';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
    server = await startTestServer();
    api = apiClient(server.baseUrl);
});

afterAll(async () => {
    await server.close();
});

describe('GET /api/health', () => {
    it('reports the service is up, and whether TURN and the SFU are configured', async () => {
        const result = await api('/api/health');

        expect(result.status).toBe(200);
        expect(result.body.success).toBe(true);
        expect(result.body.data.service).toBe('classconnect-api');
        // setup.ts strips Cloudflare keys, so neither is configured under test.
        expect(result.body.data.turnConfigured).toBe(false);
        expect(result.body.data.cloudflareTurn).toBe('unconfigured');
        expect(result.body.data.sfuConfigured).toBe(false);
    });

    it('returns a JSON 404 for unknown routes', async () => {
        const result = await api('/api/does-not-exist');

        expect(result.status).toBe(404);
        expect(result.body).toMatchObject({ success: false, code: 'NOT_FOUND' });
    });
});
