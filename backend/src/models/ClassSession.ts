import mongoose, { Document, Schema, Types } from 'mongoose';
import { permissionsSchema, type RoomPermissions } from './Class';

/**
 * waiting   lobby open, host has not started (lobby time counts, ADR-007)
 * live      host started; media and chat available
 * ended     host ended it
 * cancelled host never started within the timeout
 */
export type SessionStatus = 'waiting' | 'live' | 'ended' | 'cancelled';

/** One live meeting of a class. Attendance and chat belong here. */
export interface IClassSession extends Document {
    classId: Types.ObjectId;
    status: SessionStatus;
    /**
     * true while waiting or live. Exists only to back the partial unique index
     * that allows at most one open session per class (partial indexes cannot
     * filter on `status: { $in: [...] }` across all MongoDB versions).
     */
    open: boolean;
    openedAt: Date;
    startedBy: Types.ObjectId | null;
    startedAt: Date | null;
    endedAt: Date | null;
    endedReason: 'host_ended' | 'not_started_timeout' | null;
    locked: boolean;
    permissions: RoomPermissions;
    peakParticipants: number;
    /** Removed by host/co-host; refused on rejoin until readmitted (docs/04 section 4.5). */
    removedUserIds: Types.ObjectId[];
    createdAt: Date;
    updatedAt: Date;
}

const classSessionSchema = new Schema<IClassSession>(
    {
        classId: { type: Schema.Types.ObjectId, ref: 'Class', required: true },
        status: { type: String, enum: ['waiting', 'live', 'ended', 'cancelled'], required: true },
        open: { type: Boolean, required: true },
        openedAt: { type: Date, required: true },
        startedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        startedAt: { type: Date, default: null },
        endedAt: { type: Date, default: null },
        endedReason: { type: String, enum: ['host_ended', 'not_started_timeout', null], default: null },
        locked: { type: Boolean, default: false },
        permissions: { type: permissionsSchema, required: true },
        peakParticipants: { type: Number, default: 0 },
        removedUserIds: { type: [Schema.Types.ObjectId], default: [] },
    },
    { timestamps: true },
);

classSessionSchema.index({ classId: 1, status: 1 });
classSessionSchema.index({ classId: 1, createdAt: -1 });
classSessionSchema.index(
    { classId: 1 },
    { unique: true, partialFilterExpression: { open: true }, name: 'one_open_session_per_class' },
);
// The stale-lobby sweeper's query.
classSessionSchema.index({ status: 1, openedAt: 1 });

export const ClassSession =
    (mongoose.models.ClassSession as mongoose.Model<IClassSession> | undefined) ??
    mongoose.model<IClassSession>('ClassSession', classSessionSchema);
