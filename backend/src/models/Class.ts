import mongoose, { Document, Schema, Types } from 'mongoose';

/** Room-wide media/chat switches. Enforced from Phase 4; see docs/04-PERMISSIONS.md. */
export interface RoomPermissions {
    studentAudio: boolean;
    studentVideo: boolean;
    studentScreen: boolean;
    studentChat: boolean;
    slowModeSeconds: number;
}

export const DEFAULT_PERMISSIONS: RoomPermissions = {
    studentAudio: false,
    studentVideo: false,
    studentScreen: false,
    studentChat: true,
    slowModeSeconds: 0,
};

export const permissionsSchema = new Schema<RoomPermissions>(
    {
        studentAudio: { type: Boolean, default: false },
        studentVideo: { type: Boolean, default: false },
        studentScreen: { type: Boolean, default: false },
        studentChat: { type: Boolean, default: true },
        slowModeSeconds: { type: Number, default: 0, min: 0, max: 300 },
    },
    { _id: false },
);

/** The persistent "room" a lecturer teaches in, e.g. "CSC 301, Data Structures". */
export interface IClass extends Document {
    title: string;
    courseCode?: string;
    hostId: Types.ObjectId;
    /** Short shareable code, e.g. K7QM4P. */
    joinCode: string;
    defaultPermissions: RoomPermissions;
    maxParticipants: number;
    createdAt: Date;
    updatedAt: Date;
}

const classSchema = new Schema<IClass>(
    {
        title: { type: String, required: true, trim: true, maxlength: 120 },
        courseCode: { type: String, trim: true, uppercase: true, maxlength: 20 },
        hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        joinCode: { type: String, required: true, unique: true, uppercase: true },
        defaultPermissions: { type: permissionsSchema, default: () => ({ ...DEFAULT_PERMISSIONS }) },
        maxParticipants: { type: Number, default: 1000, min: 2, max: 5000 },
    },
    { timestamps: true },
);

export const ClassModel =
    (mongoose.models.Class as mongoose.Model<IClass> | undefined) ??
    mongoose.model<IClass>('Class', classSchema);
