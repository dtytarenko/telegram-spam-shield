-- ===============================================
-- Telegram Anti-Spam Bot - Database Schema
-- Privacy-First Multi-Tenant Architecture
-- ===============================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ===============================================
-- ENUMS
-- ===============================================

CREATE TYPE subscription_tier AS ENUM ('free', 'pro', 'premium', 'enterprise');
CREATE TYPE action_type AS ENUM ('allowed', 'warned', 'deleted', 'muted', 'banned');
CREATE TYPE spam_reason_type AS ENUM (
  'nsfw_avatar',
  'porn_link_bio',
  'suspicious_username',
  'new_account',
  'forbidden_words',
  'too_many_links',
  'too_many_emojis',
  'duplicate_message',
  'rapid_messages',
  'blacklisted_domain',
  'global_ban_list',
  'ai_detected_spam'
);

-- ===============================================
-- GROUPS TABLE
-- Multi-tenant isolation starts here
-- ===============================================

CREATE TABLE groups (
  id BIGSERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  username VARCHAR(255),

  -- Settings stored as JSONB for flexibility
  settings JSONB NOT NULL DEFAULT '{
    "enabled": true,
    "spam_score_delete": 80,
    "spam_score_ban": 90,
    "spam_score_warn": 60,
    "enable_nsfw_detection": true,
    "enable_bio_link_check": true,
    "enable_username_pattern_check": true,
    "enable_account_age_check": true,
    "enable_edit_detection": true,
    "whitelist_user_ids": [],
    "blacklist_domains": [],
    "forbidden_words": []
  }'::jsonb,

  -- Subscription management
  subscription_tier subscription_tier NOT NULL DEFAULT 'free',
  subscription_expires_at TIMESTAMP,

  -- Metadata
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_groups_telegram_id ON groups(telegram_id);
CREATE INDEX idx_groups_subscription ON groups(subscription_tier, subscription_expires_at);

-- ===============================================
-- USER PROFILES TABLE
-- Stores analyzed user data
-- ===============================================

CREATE TABLE user_profiles (
  id BIGSERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL UNIQUE,
  username VARCHAR(255),
  first_name VARCHAR(255),
  last_name VARCHAR(255),

  -- Privacy: Bio encrypted if contains sensitive data
  bio TEXT,

  -- NSFW detection cache (hash of profile photo)
  profile_photo_hash VARCHAR(64),

  -- Account age estimation
  account_created_estimate TIMESTAMP,

  -- Trust scoring
  trust_score INTEGER NOT NULL DEFAULT 50,
  is_whitelisted BOOLEAN NOT NULL DEFAULT FALSE,
  is_blacklisted BOOLEAN NOT NULL DEFAULT FALSE,
  spam_count INTEGER NOT NULL DEFAULT 0,

  last_checked_at TIMESTAMP NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_user_profiles_telegram_id ON user_profiles(telegram_id);
CREATE INDEX idx_user_profiles_trust_score ON user_profiles(trust_score);
CREATE INDEX idx_user_profiles_blacklisted ON user_profiles(is_blacklisted) WHERE is_blacklisted = TRUE;

-- ===============================================
-- SPAM LOGS TABLE (Multi-Tenant)
-- Privacy: NO message content stored, only hashes
-- ===============================================

CREATE TABLE spam_logs (
  id BIGSERIAL PRIMARY KEY,

  -- Multi-tenant key
  group_id BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,

  user_id BIGINT NOT NULL,
  message_id INTEGER,

  -- Privacy: Hash instead of actual message content
  message_hash VARCHAR(64) NOT NULL,

  -- Spam analysis results
  spam_score INTEGER NOT NULL,
  spam_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  action_taken action_type NOT NULL,

  -- Additional metadata (encrypted if needed)
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Indexes for multi-tenant queries
CREATE INDEX idx_spam_logs_group_id ON spam_logs(group_id);
CREATE INDEX idx_spam_logs_user_id ON spam_logs(user_id);
CREATE INDEX idx_spam_logs_created_at ON spam_logs(created_at);
CREATE INDEX idx_spam_logs_spam_score ON spam_logs(spam_score) WHERE spam_score >= 80;
CREATE INDEX idx_spam_logs_message_hash ON spam_logs(message_hash);

-- ===============================================
-- ROW-LEVEL SECURITY (RLS)
-- Critical for multi-tenant data isolation
-- ===============================================

-- Enable RLS on spam_logs
ALTER TABLE spam_logs ENABLE ROW LEVEL SECURITY;

-- Policy: Users can only see their own group's data
CREATE POLICY tenant_isolation_policy ON spam_logs
  FOR ALL
  USING (
    group_id = NULLIF(current_setting('app.current_group_id', TRUE), '')::BIGINT
  );

-- Admin bypass policy (for system operations)
CREATE POLICY admin_bypass_policy ON spam_logs
  FOR ALL
  TO postgres
  USING (true);

-- ===============================================
-- GLOBAL BAN LIST TABLE
-- Shared across groups (optional feature)
-- ===============================================

CREATE TABLE global_ban_list (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  banned_by_group_id BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,

  reason TEXT NOT NULL,
  spam_score INTEGER NOT NULL,

  -- Optional expiration
  expires_at TIMESTAMP,

  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_global_ban_user_id ON global_ban_list(user_id);
CREATE INDEX idx_global_ban_expires_at ON global_ban_list(expires_at) WHERE expires_at IS NOT NULL;

-- ===============================================
-- DOMAIN BLACKLIST TABLE
-- Porn domain blacklist (loaded from external source)
-- ===============================================

CREATE TABLE domain_blacklist (
  id BIGSERIAL PRIMARY KEY,
  domain VARCHAR(255) NOT NULL UNIQUE,
  category VARCHAR(50) NOT NULL DEFAULT 'porn',
  source VARCHAR(100), -- e.g., 'bon-appetit/porn-domains'
  verified BOOLEAN NOT NULL DEFAULT FALSE,

  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Index for fast lookups
CREATE INDEX idx_domain_blacklist_domain ON domain_blacklist(domain);
CREATE INDEX idx_domain_blacklist_category ON domain_blacklist(category);

-- ===============================================
-- ANALYTICS TABLE (Optional)
-- Aggregate statistics per group
-- ===============================================

CREATE TABLE group_analytics (
  id BIGSERIAL PRIMARY KEY,
  group_id BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,

  -- Daily stats
  date DATE NOT NULL,

  total_messages INTEGER NOT NULL DEFAULT 0,
  spam_detected INTEGER NOT NULL DEFAULT 0,
  spam_deleted INTEGER NOT NULL DEFAULT 0,
  users_banned INTEGER NOT NULL DEFAULT 0,
  users_warned INTEGER NOT NULL DEFAULT 0,

  -- Detection breakdown
  nsfw_detected INTEGER NOT NULL DEFAULT 0,
  porn_links_detected INTEGER NOT NULL DEFAULT 0,

  created_at TIMESTAMP NOT NULL DEFAULT NOW(),

  UNIQUE(group_id, date)
);

-- Index
CREATE INDEX idx_group_analytics_group_date ON group_analytics(group_id, date);

-- ===============================================
-- FUNCTIONS & TRIGGERS
-- ===============================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger for groups
CREATE TRIGGER update_groups_updated_at
  BEFORE UPDATE ON groups
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Trigger for user_profiles
CREATE TRIGGER update_user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Function to clean old spam logs (data retention)
CREATE OR REPLACE FUNCTION clean_old_spam_logs(retention_days INTEGER DEFAULT 7)
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM spam_logs
  WHERE created_at < NOW() - (retention_days || ' days')::INTERVAL;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Function to calculate spam score statistics for a group
CREATE OR REPLACE FUNCTION get_group_spam_stats(p_group_id BIGINT, days INTEGER DEFAULT 7)
RETURNS TABLE (
  total_checks BIGINT,
  spam_detected BIGINT,
  avg_spam_score NUMERIC,
  top_spam_reason spam_reason_type
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(*) as total_checks,
    COUNT(*) FILTER (WHERE spam_score >= 80) as spam_detected,
    AVG(spam_score) as avg_spam_score,
    (
      SELECT (jsonb_array_elements(spam_reasons)->>'type')::spam_reason_type
      FROM spam_logs
      WHERE group_id = p_group_id
        AND created_at > NOW() - (days || ' days')::INTERVAL
        AND spam_reasons != '[]'::jsonb
      GROUP BY jsonb_array_elements(spam_reasons)->>'type'
      ORDER BY COUNT(*) DESC
      LIMIT 1
    ) as top_spam_reason
  FROM spam_logs
  WHERE group_id = p_group_id
    AND created_at > NOW() - (days || ' days')::INTERVAL;
END;
$$ LANGUAGE plpgsql;

-- ===============================================
-- HELPER FUNCTIONS FOR APPLICATION
-- ===============================================

-- Set current tenant context (for RLS)
CREATE OR REPLACE FUNCTION set_current_group(p_group_id BIGINT)
RETURNS VOID AS $$
BEGIN
  PERFORM set_config('app.current_group_id', p_group_id::TEXT, TRUE);
END;
$$ LANGUAGE plpgsql;

-- Get or create user profile
CREATE OR REPLACE FUNCTION get_or_create_user_profile(
  p_telegram_id BIGINT,
  p_username VARCHAR DEFAULT NULL,
  p_first_name VARCHAR DEFAULT NULL,
  p_last_name VARCHAR DEFAULT NULL
)
RETURNS user_profiles AS $$
DECLARE
  v_profile user_profiles;
BEGIN
  SELECT * INTO v_profile
  FROM user_profiles
  WHERE telegram_id = p_telegram_id;

  IF NOT FOUND THEN
    INSERT INTO user_profiles (telegram_id, username, first_name, last_name)
    VALUES (p_telegram_id, p_username, p_first_name, p_last_name)
    RETURNING * INTO v_profile;
  END IF;

  RETURN v_profile;
END;
$$ LANGUAGE plpgsql;

-- ===============================================
-- INITIAL DATA & COMMENTS
-- ===============================================

COMMENT ON TABLE groups IS 'Telegram groups using the anti-spam bot';
COMMENT ON TABLE user_profiles IS 'User profiles with trust scoring and spam history';
COMMENT ON TABLE spam_logs IS 'Privacy-first spam detection logs (no message content stored)';
COMMENT ON TABLE global_ban_list IS 'Users banned across multiple groups';
COMMENT ON TABLE domain_blacklist IS 'Blacklisted domains (porn, scam, etc.)';
COMMENT ON COLUMN spam_logs.message_hash IS 'SHA-256 hash of message content (NOT the actual content)';
COMMENT ON POLICY tenant_isolation_policy ON spam_logs IS 'Ensures groups can only see their own spam logs';
