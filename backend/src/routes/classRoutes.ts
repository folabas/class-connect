import express from 'express';
import { authMiddleware } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import {
    addCohost,
    createClass,
    enterLobby,
    getClassByCode,
    joinClass,
    listClassSessions,
    listMembers,
    listMyClasses,
    removeCohost,
    startClassSession,
} from '../controllers/classController';
import { endClassSession, exportAttendance, exportAttendanceWorkbook, getAttendance, getMessages, getSession } from '../controllers/sessionController';
import { closeTracks, createMediaSession, pullTracks, pushTracks, renegotiate } from '../controllers/mediaController';

export const classRoutes = express.Router();
classRoutes.use(authMiddleware);

classRoutes.post('/', writeLimiter, createClass);
classRoutes.get('/', listMyClasses);
// Ids are 24-hex ObjectIds and join codes are 6 letters/digits, so these never collide.
classRoutes.get('/:id/members', listMembers);
classRoutes.put('/:id/cohosts/:userId', addCohost);
classRoutes.delete('/:id/cohosts/:userId', removeCohost);
classRoutes.post('/:id/lobby', enterLobby);
classRoutes.post('/:id/sessions', startClassSession);
classRoutes.get('/:id/sessions', listClassSessions);
classRoutes.get('/:joinCode', getClassByCode);
classRoutes.post('/:joinCode/join', joinClass);

export const sessionRoutes = express.Router();
sessionRoutes.use(authMiddleware);

sessionRoutes.get('/:id', getSession);
sessionRoutes.post('/:id/end', endClassSession);
sessionRoutes.get('/:id/attendance', getAttendance);
sessionRoutes.get('/:id/attendance.csv', exportAttendance);
sessionRoutes.get('/:id/attendance.xlsx', exportAttendanceWorkbook);
sessionRoutes.get('/:id/messages', getMessages);
// Media signalling (Cloudflare SFU proxy).
sessionRoutes.post('/:id/media/session', createMediaSession);
sessionRoutes.post('/:id/media/push', pushTracks);
sessionRoutes.post('/:id/media/pull', pullTracks);
sessionRoutes.put('/:id/media/renegotiate', renegotiate);
sessionRoutes.post('/:id/media/close', closeTracks);
