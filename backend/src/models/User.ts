import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';
import { isDepartmentCode, isValidMatric, normalizeMatric } from '../config/institution';

/**
 * A platform account. There are no account types: anyone can create a class
 * and host it (PRD decision 1). Host / co-host / student are per-class roles.
 * See docs/03-DATA-MODEL.md.
 */
export interface IUser extends Document {
    email: string;
    password: string;
    fullName: string;
    /** Canonical form, e.g. LCU/UG/23/25792. */
    matricNumber: string;
    /** Department code from config/institution.ts. */
    department: string;
    createdAt: Date;
    updatedAt: Date;
    comparePassword(candidate: string): Promise<boolean>;
}

/** Fields safe to send to clients. */
export interface PublicUser {
    id: string;
    email: string;
    fullName: string;
    matricNumber: string;
    department: string;
    createdAt: Date;
}

const userSchema = new Schema<IUser>(
    {
        email: {
            type: String,
            required: [true, 'Email is required'],
            unique: true,
            lowercase: true,
            trim: true,
            match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
        },
        password: {
            type: String,
            required: [true, 'Password is required'],
            minlength: [8, 'Password must be at least 8 characters'],
            select: false,
        },
        fullName: {
            type: String,
            required: [true, 'Full name is required'],
            trim: true,
            maxlength: 120,
        },
        matricNumber: {
            type: String,
            required: [true, 'Matric number is required'],
            unique: true,
            // Normalised here as well as in the controller, so no write path can
            // store "lcu/ug/23/25792" alongside "LCU/UG/23/25792".
            set: (value: string) => (typeof value === 'string' ? normalizeMatric(value) : value),
            validate: {
                validator: isValidMatric,
                message: 'Matric number must look like LCU/UG/23/25792',
            },
        },
        department: {
            type: String,
            required: [true, 'Department is required'],
            validate: {
                validator: isDepartmentCode,
                message: 'Unknown department',
            },
            index: true,
        },
    },
    { timestamps: true },
);

userSchema.pre('save', async function hashPassword() {
    if (!this.isModified('password')) return;
    this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function comparePassword(candidate: string) {
    return bcrypt.compare(candidate, this.password);
};

export function toPublicUser(user: IUser): PublicUser {
    return {
        id: user._id.toString(),
        email: user.email,
        fullName: user.fullName,
        matricNumber: user.matricNumber,
        department: user.department,
        createdAt: user.createdAt,
    };
}

// Reuse the compiled model if this module is evaluated twice (tests reset the
// module registry; mongoose itself is not reset and would throw).
export const User =
    (mongoose.models.User as mongoose.Model<IUser> | undefined) ??
    mongoose.model<IUser>('User', userSchema);
