import mongoose from 'mongoose';
import { env } from './env';

/**
 * Connects using the validated MONGODB_URI. There is deliberately no fallback
 * URI: env.ts already refuses to boot without one, and a silent default would
 * hide a misconfigured deploy behind a local database that happens to exist.
 */
export async function connectDB(): Promise<void> {
    await mongoose.connect(env.MONGODB_URI);
    console.log('MongoDB connected');
}

mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected'));
mongoose.connection.on('error', (err) => console.error('MongoDB error:', err));
