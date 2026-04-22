import { Context as TelegrafContext } from 'telegraf';

// =============== Database Types ===============

export interface Group {
  id: bigint;
  telegram_id: bigint;
  title: string;
  username?: string;
  settings: GroupSettings;
  subscription_tier: SubscriptionTier;
  subscription_expires_at?: Date;
  created_at: Date;
  updated_at: Date;
}

export interface GroupSettings {
  enabled: boolean;
  spam_score_delete: number;
  spam_score_ban: number;
  spam_score_warn: number;
  enable_nsfw_detection: boolean;
  enable_bio_link_check: boolean;
  enable_username_pattern_check: boolean;
  enable_account_age_check: boolean;
  enable_edit_detection: boolean;
  whitelist_user_ids: bigint[];
  blacklist_domains: string[];
  forbidden_words: string[];
}

export enum SubscriptionTier {
  FREE = 'free',
  PRO = 'pro',
  PREMIUM = 'premium',
  ENTERPRISE = 'enterprise'
}

export interface SpamLog {
  id: bigint;
  group_id: bigint;
  user_id: bigint;
  message_id?: number;
  message_hash: string;
  spam_score: number;
  spam_reasons: SpamReason[];
  action_taken: ActionType;
  metadata: Record<string, any>;
  created_at: Date;
}

export enum ActionType {
  ALLOWED = 'allowed',
  WARNED = 'warned',
  DELETED = 'deleted',
  MUTED = 'muted',
  BANNED = 'banned'
}

export interface SpamReason {
  type: SpamReasonType;
  score: number;
  details?: string;
}

export enum SpamReasonType {
  NSFW_AVATAR = 'nsfw_avatar',
  PORN_LINK_BIO = 'porn_link_bio',
  SUSPICIOUS_USERNAME = 'suspicious_username',
  NEW_ACCOUNT = 'new_account',
  FORBIDDEN_WORDS = 'forbidden_words',
  TOO_MANY_LINKS = 'too_many_links',
  TOO_MANY_EMOJIS = 'too_many_emojis',
  DUPLICATE_MESSAGE = 'duplicate_message',
  RAPID_MESSAGES = 'rapid_messages',
  BLACKLISTED_DOMAIN = 'blacklisted_domain',
  GLOBAL_BAN_LIST = 'global_ban_list',
  AI_DETECTED_SPAM = 'ai_detected_spam'
}

export interface UserProfile {
  id: bigint;
  telegram_id: bigint;
  username?: string;
  first_name?: string;
  last_name?: string;
  bio?: string;
  profile_photo_hash?: string;
  account_created_estimate?: Date;
  trust_score: number;
  is_whitelisted: boolean;
  is_blacklisted: boolean;
  spam_count: number;
  last_checked_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface GlobalBanList {
  id: bigint;
  user_id: bigint;
  banned_by_group_id: bigint;
  reason: string;
  spam_score: number;
  expires_at?: Date;
  created_at: Date;
}

// =============== Analysis Types ===============

export interface SpamAnalysisResult {
  isSpam: boolean;
  score: number;
  reasons: SpamReason[];
  recommendedAction: ActionType;
  metadata: {
    profileAnalysis?: ProfileAnalysisResult;
    messageAnalysis?: MessageAnalysisResult;
    aiAnalysis?: AIAnalysisResult;
  };
}

export interface ProfileAnalysisResult {
  nsfwDetected: boolean;
  nsfwScore?: number;
  nsfwCategories?: NSFWCategory[];
  pornLinkInBio: boolean;
  suspiciousUsername: boolean;
  accountAge?: number; // days
  isNewAccount: boolean;
}

export interface NSFWCategory {
  className: string;
  probability: number;
}

export interface MessageAnalysisResult {
  hasLinks: boolean;
  linkCount: number;
  hasForbiddenWords: boolean;
  forbiddenWordMatches: string[];
  emojiCount: number;
  isDuplicate: boolean;
  isRapidFire: boolean;
  blacklistedDomains: string[];
}

export interface AIAnalysisResult {
  isSpam: boolean;
  confidence: number;
  reasoning?: string;
}

// =============== Service Types ===============

export interface NSFWDetectionResult {
  isNSFW: boolean;
  score: number;
  categories: NSFWCategory[];
}

export interface BioLinkCheckResult {
  hasPornLink: boolean;
  detectedDomains: string[];
  isBlacklisted: boolean;
}

export interface URLCheckResult {
  isPorn: boolean;
  isBlacklisted: boolean;
  category?: string;
  confidence?: number;
  domain: string;
}

// =============== Context Types ===============

export interface BotContext extends TelegrafContext {
  groupId?: bigint;
  groupSettings?: GroupSettings;
  userProfile?: UserProfile;
}

// =============== Configuration Types ===============

export interface BotConfig {
  botToken: string;
  botUsername: string;
  databaseUrl: string;
  redisUrl: string;
  nsfwThreshold: number;
  spamScoreDelete: number;
  spamScoreBan: number;
  spamScoreWarn: number;
  dataRetentionDays: number;
  encryptionKey: string;
  adminUserIds: bigint[];
  featureFlags: FeatureFlags;
}

export interface FeatureFlags {
  enableNSFWDetection: boolean;
  enableBioLinkCheck: boolean;
  enableUsernamePatternCheck: boolean;
  enableAccountAgeCheck: boolean;
  enableGlobalBanList: boolean;
  enableAI: boolean;
  klazifyEnabled: boolean;
}

// =============== Utility Types ===============

export interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export interface RateLimitInfo {
  count: number;
  resetAt: number;
}
