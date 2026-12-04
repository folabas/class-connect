import express from 'express';
import { login, me, register } from '../controllers/authController';
import { authMiddleware } from '../middleware/auth';
import { authIpLimiter, authLimiter } from '../middleware/rateLimit';

const router = express.Router();

// Credential endpoints: per IP+account, under a loose per-IP ceiling (see middleware/rateLimit.ts).
router.post('/register', authIpLimiter, authLimiter, register);
router.post('/login', authIpLimiter, authLimiter, login);
router.get('/me', authMiddleware, me);

export default router;
