/**
 * Test environment, configured before any module reads process.env
 * (config/env.ts validates at import and exits on failure).
 *
 * Tests use a real local MongoDB, in a separate database from development.
 */

process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT || '5099';
process.env.MONGODB_URI =
    process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/classconnect_test';
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real-0123456789abcdef';
process.env.JWT_EXPIRE = '1h';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000';
process.env.FRONTEND_URL = 'http://localhost:3000';

// Never let a developer's real Cloudflare keys leak into a test run.
delete process.env.CLOUDFLARE_TURN_KEY_ID;
delete process.env.CLOUDFLARE_TURN_API_TOKEN;
delete process.env.CLOUDFLARE_SFU_APP_ID;
delete process.env.CLOUDFLARE_SFU_APP_TOKEN;
