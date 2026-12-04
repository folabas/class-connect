import mongoose, { Document, Schema, Types } from 'mongoose';

export type GrantValue = 'allow' | 'deny' | null;
export type MediaKind = 'audio' | 'video' | 'screen';
export const MEDIA_KINDS: MediaKind[] = ['audio', 'video', 'screen'];

/**
 * Per-student override of the room-wide switches, e.g. "allow to speak".
 * null = follow the room switch. See docs/04-PERMISSIONS.md section 4.3.
 */
export interface IPermissionGrant extends Document {
    sessionId: Types.ObjectId;
    userId: Types.ObjectId;
    audio: GrantValue;
    video: GrantValue;
    screen: GrantValue;
    grantedBy: Types.ObjectId;
    updatedAt: Date;
}

const grantValue = { type: String, enum: ['allow', 'deny', null], default: null };

const grantSchema = new Schema<IPermissionGrant>(
    {
        sessionId: { type: Schema.Types.ObjectId, ref: 'ClassSession', required: true },
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        audio: grantValue,
        video: grantValue,
        screen: grantValue,
        grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    },
    { timestamps: { createdAt: false, updatedAt: true } },
);

grantSchema.index({ sessionId: 1, userId: 1 }, { unique: true });

export const PermissionGrant =
    (mongoose.models.PermissionGrant as mongoose.Model<IPermissionGrant> | undefined) ??
    mongoose.model<IPermissionGrant>('PermissionGrant', grantSchema);

export interface GrantView {
    audio: GrantValue;
    video: GrantValue;
    screen: GrantValue;
}

export const EMPTY_GRANT: GrantView = { audio: null, video: null, screen: null };

export function grantView(g: Pick<IPermissionGrant, 'audio' | 'video' | 'screen'> | null | undefined): GrantView {
    return g ? { audio: g.audio ?? null, video: g.video ?? null, screen: g.screen ?? null } : { ...EMPTY_GRANT };
}
