import mongoose, { Document, Schema, Types } from 'mongoose';
import type { ClassRole } from './ClassMember';

export const MAX_MESSAGE_LENGTH = 500;

/** A chat message in one class session. */
export interface IMessage extends Document {
    sessionId: Types.ObjectId;
    userId: Types.ObjectId;
    /** Snapshot, so history renders without a join to users. */
    senderName: string;
    senderRole: ClassRole;
    text: string;
    /** Soft delete by host/co-host: the text is hidden from everyone. */
    deletedBy: Types.ObjectId | null;
    createdAt: Date;
}

const messageSchema = new Schema<IMessage>(
    {
        sessionId: { type: Schema.Types.ObjectId, ref: 'ClassSession', required: true },
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        senderName: { type: String, required: true },
        senderRole: { type: String, enum: ['host', 'cohost', 'student'], required: true },
        text: { type: String, required: true, maxlength: MAX_MESSAGE_LENGTH },
        deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ sessionId: 1, createdAt: -1 });

export const Message =
    (mongoose.models.Message as mongoose.Model<IMessage> | undefined) ??
    mongoose.model<IMessage>('Message', messageSchema);

export interface MessageView {
    id: string;
    userId: string;
    senderName: string;
    senderRole: ClassRole;
    text: string | null;
    deleted: boolean;
    createdAt: Date;
}

export function serializeMessage(m: Pick<IMessage, '_id' | 'userId' | 'senderName' | 'senderRole' | 'text' | 'deletedBy' | 'createdAt'>): MessageView {
    return {
        id: String(m._id),
        userId: m.userId.toString(),
        senderName: m.senderName,
        senderRole: m.senderRole,
        text: m.deletedBy ? null : m.text,
        deleted: Boolean(m.deletedBy),
        createdAt: m.createdAt,
    };
}
