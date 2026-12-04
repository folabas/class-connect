import mongoose, { Document, Schema, Types } from 'mongoose';
import type { ClassRole } from './ClassMember';

/**
 * Attendance is stored as presence segments plus a running total per student.
 * See docs/05-ATTENDANCE.md.
 */

export type SegmentEndReason = 'leave' | 'disconnect' | 'timeout' | 'removed' | 'session_end';

/** One continuous stretch of presence. Opened on join, closed on leave / timeout / end. */
export interface IAttendanceSegment extends Document {
    sessionId: Types.ObjectId;
    userId: Types.ObjectId;
    startedAt: Date;
    endedAt: Date | null;
    endReason: SegmentEndReason | null;
}

const segmentSchema = new Schema<IAttendanceSegment>({
    sessionId: { type: Schema.Types.ObjectId, ref: 'ClassSession', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    endReason: {
        type: String,
        enum: ['leave', 'disconnect', 'timeout', 'removed', 'session_end', null],
        default: null,
    },
});

segmentSchema.index({ sessionId: 1, userId: 1, startedAt: 1 });
// At most one open segment per student per session.
segmentSchema.index(
    { sessionId: 1, userId: 1 },
    { unique: true, partialFilterExpression: { endedAt: null }, name: 'one_open_segment' },
);

/** Running total per student per session: what the host sees and exports. */
export interface IAttendanceRecord extends Document {
    sessionId: Types.ObjectId;
    userId: Types.ObjectId;
    // Snapshot at first join, so exports stay right if a profile changes later.
    fullName: string;
    matricNumber: string;
    department: string;
    role: ClassRole;
    firstJoinedAt: Date;
    lastLeftAt: Date | null;
    /** Sum of closed segments, in seconds. */
    totalSeconds: number;
    /** Start of the open segment, or null when not in the room. */
    openSince: Date | null;
    lastHeartbeatAt: Date;
    /** Number of segments (1 = never left). */
    joinCount: number;
}

const recordSchema = new Schema<IAttendanceRecord>({
    sessionId: { type: Schema.Types.ObjectId, ref: 'ClassSession', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fullName: { type: String, required: true },
    matricNumber: { type: String, required: true },
    department: { type: String, required: true },
    role: { type: String, enum: ['host', 'cohost', 'student'], required: true },
    firstJoinedAt: { type: Date, required: true },
    lastLeftAt: { type: Date, default: null },
    totalSeconds: { type: Number, default: 0 },
    openSince: { type: Date, default: null },
    lastHeartbeatAt: { type: Date, required: true },
    joinCount: { type: Number, default: 0 },
});

recordSchema.index({ sessionId: 1, userId: 1 }, { unique: true });
recordSchema.index({ sessionId: 1, fullName: 1 });
// The stale-presence sweeper's query.
recordSchema.index({ openSince: 1, lastHeartbeatAt: 1 });

export const AttendanceSegment =
    (mongoose.models.AttendanceSegment as mongoose.Model<IAttendanceSegment> | undefined) ??
    mongoose.model<IAttendanceSegment>('AttendanceSegment', segmentSchema);

export const AttendanceRecord =
    (mongoose.models.AttendanceRecord as mongoose.Model<IAttendanceRecord> | undefined) ??
    mongoose.model<IAttendanceRecord>('AttendanceRecord', recordSchema);
