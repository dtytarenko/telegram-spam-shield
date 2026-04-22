import crypto from 'crypto';
import CryptoJS from 'crypto-js';

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '';

if (!ENCRYPTION_KEY && process.env.NODE_ENV === 'production') {
  throw new Error('ENCRYPTION_KEY must be set in production');
}

/**
 * Generate SHA-256 hash of a string
 */
export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Generate MD5 hash of a string (for quick comparisons)
 */
export function md5(text: string): string {
  return crypto.createHash('md5').update(text).digest('hex');
}

/**
 * Encrypt sensitive data using AES-256
 */
export function encrypt(text: string, key?: string): string {
  const encryptionKey = key || ENCRYPTION_KEY;
  if (!encryptionKey) {
    throw new Error('Encryption key not provided');
  }
  return CryptoJS.AES.encrypt(text, encryptionKey).toString();
}

/**
 * Decrypt encrypted data
 */
export function decrypt(encrypted: string, key?: string): string {
  const encryptionKey = key || ENCRYPTION_KEY;
  if (!encryptionKey) {
    throw new Error('Encryption key not provided');
  }
  const bytes = CryptoJS.AES.decrypt(encrypted, encryptionKey);
  return bytes.toString(CryptoJS.enc.Utf8);
}

/**
 * Generate a random string (for tokens, keys, etc.)
 */
export function randomString(length: number = 32): string {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Create a secure hash for user IDs (for privacy)
 */
export function hashUserId(userId: bigint, salt?: string): string {
  const saltValue = salt || ENCRYPTION_KEY;
  return crypto
    .createHmac('sha256', saltValue)
    .update(userId.toString())
    .digest('hex');
}

/**
 * Compare two hashes in constant time (prevents timing attacks)
 */
export function compareHashes(a: string, b: string): boolean {
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}
