import dotenv from 'dotenv';
import { BotConfig, FeatureFlags } from '../types';

// Load environment variables
dotenv.config();

function getEnvVar(name: string, defaultValue?: string): string {
  const value = process.env[name];
  if (value === undefined) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(`Environment variable ${name} is not set`);
  }
  return value;
}

function getEnvNumber(name: string, defaultValue: number): number {
  const value = process.env[name];
  if (value === undefined) return defaultValue;
  const num = parseInt(value, 10);
  if (isNaN(num)) {
    throw new Error(`Environment variable ${name} must be a number`);
  }
  return num;
}

function getEnvBoolean(name: string, defaultValue: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return defaultValue;
  return value.toLowerCase() === 'true' || value === '1';
}

function getEnvBigIntArray(name: string, defaultValue: bigint[] = []): bigint[] {
  const value = process.env[name];
  if (!value) return defaultValue;
  return value.split(',').map(id => BigInt(id.trim()));
}

// Feature flags
const featureFlags: FeatureFlags = {
  enableNSFWDetection: getEnvBoolean('ENABLE_NSFW_DETECTION', true),
  enableBioLinkCheck: getEnvBoolean('ENABLE_BIO_LINK_CHECK', true),
  enableUsernamePatternCheck: getEnvBoolean('ENABLE_USERNAME_PATTERN_CHECK', true),
  enableAccountAgeCheck: getEnvBoolean('ENABLE_ACCOUNT_AGE_CHECK', true),
  enableGlobalBanList: getEnvBoolean('ENABLE_GLOBAL_BAN_LIST', false),
  enableAI: getEnvBoolean('AI_ENABLED', false),
  klazifyEnabled: getEnvBoolean('KLAZIFY_ENABLED', false),
};

// Bot configuration
export const config: BotConfig = {
  botToken: getEnvVar('BOT_TOKEN'),
  botUsername: getEnvVar('BOT_USERNAME'),
  databaseUrl: getEnvVar('DATABASE_URL'),
  redisUrl: getEnvVar('REDIS_URL', 'redis://localhost:6379'),
  nsfwThreshold: getEnvNumber('NSFW_THRESHOLD', 80) / 100,
  spamScoreDelete: getEnvNumber('SPAM_SCORE_DELETE', 80),
  spamScoreBan: getEnvNumber('SPAM_SCORE_BAN', 90),
  spamScoreWarn: getEnvNumber('SPAM_SCORE_WARN', 60),
  dataRetentionDays: getEnvNumber('DATA_RETENTION_DAYS', 7),
  encryptionKey: getEnvVar('ENCRYPTION_KEY', ''),
  adminUserIds: getEnvBigIntArray('ADMIN_USER_IDS'),
  featureFlags,
};

// Validate critical config
if (!config.botToken) {
  throw new Error('BOT_TOKEN is required');
}

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is required');
}

export default config;
