import mongoose, { Document, Schema, Types } from 'mongoose';

export type ClassRole = 'host' | 'cohost' | 'student';

/** Staff = may run the room (permissions, lock, mute...). See docs/04-PERMISSIONS.md. */
export function isStaff(role: ClassRole | null | undefined): boolean {
    return role === 'host' || role === 'cohost';
}

/** Who belongs to a class and in what role. One document per (class, user). */
export interface IClassMember extends Document {
    classId: Types.ObjectId;
    userId: Types.ObjectId;
    role: ClassRole;
    joinedAt: Date;
}

const classMemberSchema = new Schema<IClassMember>({
    classId: { type: Schema.Types.ObjectId, ref: 'Class', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['host', 'cohost', 'student'], required: true },
    joinedAt: { type: Date, default: Date.now },
});

classMemberSchema.index({ classId: 1, userId: 1 }, { unique: true });
classMemberSchema.index({ classId: 1, role: 1 });

export const ClassMember =
    (mongoose.models.ClassMember as mongoose.Model<IClassMember> | undefined) ??
    mongoose.model<IClassMember>('ClassMember', classMemberSchema);

/** The caller's role in a class, or null if they are not a member. */
export async function roleIn(classId: Types.ObjectId | string, userId: string): Promise<ClassRole | null> {
    const member = await ClassMember.findOne({ classId, userId }).select('role').lean();
    return member?.role ?? null;
}
