import express from 'express';
import { changePassword, login, me, register, updateMe } from '../controllers/authController';
import { authMiddleware } from '../middleware/auth';
import { authIpLimiter, authLimiter } from '../middleware/rateLimit';

const router = express.Router();

// Credential endpoints: per IP+account, under a loose per-IP ceiling (see middleware/rateLimit.ts).
router.post('/register', authIpLimiter, authLimiter, register);
router.post('/login', authIpLimiter, authLimiter, login);
router.get('/me', authMiddleware, me);
router.patch('/me', authMiddleware, updateMe);
router.post('/password', authMiddleware, changePassword);

export default router;
