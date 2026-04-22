import { Pool, PoolClient, QueryResult } from 'pg';
import { parse } from 'pg-connection-string';
import {
  Group,
  SpamLog,
  UserProfile,
  GroupSettings,
  ActionType,
  SpamReason,
  GlobalBanList,
  SubscriptionTier
} from '../types';
import { logger } from '../utils/logger';

class Database {
  private pool: Pool;
  private static instance: Database;

  private constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is not set');
    }

    const config = parse(connectionString);

    this.pool = new Pool({
      host: config.host || undefined,
      port: Number(config.port) || 5432,
      database: config.database || undefined,
      user: config.user || undefined,
      password: config.password || undefined,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });

    this.pool.on('error', (err) => {
      logger.error('Unexpected database error', err);
    });

    logger.info('Database connection pool initialized');
  }

  public static getInstance(): Database {
    if (!Database.instance) {
      Database.instance = new Database();
    }
    return Database.instance;
  }

  public async query<T = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
    const start = Date.now();
    try {
      const result = await this.pool.query<T>(text, params);
      const duration = Date.now() - start;
      logger.debug('Executed query', { text, duration, rows: result.rowCount });
      return result;
    } catch (error) {
      logger.error('Database query error', { text, params, error });
      throw error;
    }
  }

  public async getClient(): Promise<PoolClient> {
    return await this.pool.connect();
  }

  public async setTenant(groupId: bigint): Promise<void> {
    await this.query('SELECT set_config($1, $2, TRUE)', [
      'app.current_group_id',
      groupId.toString()
    ]);
  }

  public async close(): Promise<void> {
    await this.pool.end();
    logger.info('Database connection pool closed');
  }

  // ===============================================
  // GROUP MANAGEMENT
  // ===============================================

  public async getGroup(telegramId: bigint): Promise<Group | null> {
    const result = await this.query<Group>(
      'SELECT * FROM groups WHERE telegram_id = $1',
      [telegramId.toString()]
    );
    return result.rows[0] || null;
  }

  public async createGroup(
    telegramId: bigint,
    title: string,
    username?: string
  ): Promise<Group> {
    const result = await this.query<Group>(
      `INSERT INTO groups (telegram_id, title, username)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [telegramId.toString(), title, username]
    );
    logger.info('Created new group', { telegramId, title });
    return result.rows[0];
  }

  public async getOrCreateGroup(
    telegramId: bigint,
    title: string,
    username?: string
  ): Promise<Group> {
    let group = await this.getGroup(telegramId);
    if (!group) {
      group = await this.createGroup(telegramId, title, username);
    }
    return group;
  }

  public async updateGroupSettings(
    groupId: bigint,
    settings: Partial<GroupSettings>
  ): Promise<Group> {
    const result = await this.query<Group>(
      `UPDATE groups
       SET settings = settings || $1::jsonb,
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [JSON.stringify(settings), groupId.toString()]
    );
    logger.info('Updated group settings', { groupId, settings });
    return result.rows[0];
  }

  public async updateGroupSubscription(
    groupId: bigint,
    tier: SubscriptionTier,
    expiresAt?: Date
  ): Promise<Group> {
    const result = await this.query<Group>(
      `UPDATE groups
       SET subscription_tier = $1,
           subscription_expires_at = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [tier, expiresAt, groupId.toString()]
    );
    logger.info('Updated group subscription', { groupId, tier, expiresAt });
    return result.rows[0];
  }

  // ===============================================
  // USER PROFILE MANAGEMENT
  // ===============================================

  public async getUserProfile(telegramId: bigint): Promise<UserProfile | null> {
    const result = await this.query<UserProfile>(
      'SELECT * FROM user_profiles WHERE telegram_id = $1',
      [telegramId.toString()]
    );
    return result.rows[0] || null;
  }

  public async createUserProfile(data: {
    telegramId: bigint;
    username?: string;
    firstName?: string;
    lastName?: string;
    bio?: string;
  }): Promise<UserProfile> {
    const result = await this.query<UserProfile>(
      `INSERT INTO user_profiles (telegram_id, username, first_name, last_name, bio)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        data.telegramId.toString(),
        data.username,
        data.firstName,
        data.lastName,
        data.bio
      ]
    );
    return result.rows[0];
  }

  public async getOrCreateUserProfile(data: {
    telegramId: bigint;
    username?: string;
    firstName?: string;
    lastName?: string;
  }): Promise<UserProfile> {
    const result = await this.query<UserProfile>(
      'SELECT * FROM get_or_create_user_profile($1, $2, $3, $4)',
      [data.telegramId.toString(), data.username, data.firstName, data.lastName]
    );
    return result.rows[0];
  }

  public async updateUserProfile(
    telegramId: bigint,
    updates: Partial<{
      bio: string;
      profilePhotoHash: string;
      trustScore: number;
      isWhitelisted: boolean;
      isBlacklisted: boolean;
      spamCount: number;
    }>
  ): Promise<UserProfile> {
    const fields: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    Object.entries(updates).forEach(([key, value]) => {
      const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
      fields.push(`${snakeKey} = $${paramCount++}`);
      values.push(value);
    });

    fields.push(`last_checked_at = NOW()`);
    fields.push(`updated_at = NOW()`);
    values.push(telegramId.toString());

    const result = await this.query<UserProfile>(
      `UPDATE user_profiles
       SET ${fields.join(', ')}
       WHERE telegram_id = $${paramCount}
       RETURNING *`,
      values
    );
    return result.rows[0];
  }

  public async incrementUserSpamCount(telegramId: bigint): Promise<void> {
    await this.query(
      `UPDATE user_profiles
       SET spam_count = spam_count + 1,
           trust_score = GREATEST(0, trust_score - 10),
           updated_at = NOW()
       WHERE telegram_id = $1`,
      [telegramId.toString()]
    );
  }

  // ===============================================
  // SPAM LOGS (with RLS support)
  // ===============================================

  public async logSpam(data: {
    groupId: bigint;
    userId: bigint;
    messageId?: number;
    messageHash: string;
    spamScore: number;
    spamReasons: SpamReason[];
    actionTaken: ActionType;
    metadata?: Record<string, any>;
  }): Promise<SpamLog> {
    // Set tenant context for RLS
    await this.setTenant(data.groupId);

    const result = await this.query<SpamLog>(
      `INSERT INTO spam_logs
       (group_id, user_id, message_id, message_hash, spam_score, spam_reasons, action_taken, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        data.groupId.toString(),
        data.userId.toString(),
        data.messageId,
        data.messageHash,
        data.spamScore,
        JSON.stringify(data.spamReasons),
        data.actionTaken,
        JSON.stringify(data.metadata || {})
      ]
    );

    logger.info('Logged spam detection', {
      groupId: data.groupId,
      userId: data.userId,
      spamScore: data.spamScore,
      action: data.actionTaken
    });

    return result.rows[0];
  }

  public async getRecentSpamLogs(
    groupId: bigint,
    limit: number = 100
  ): Promise<SpamLog[]> {
    await this.setTenant(groupId);

    const result = await this.query<SpamLog>(
      `SELECT * FROM spam_logs
       WHERE group_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [groupId.toString(), limit]
    );
    return result.rows;
  }

  public async getUserSpamHistory(
    groupId: bigint,
    userId: bigint,
    limit: number = 50
  ): Promise<SpamLog[]> {
    await this.setTenant(groupId);

    const result = await this.query<SpamLog>(
      `SELECT * FROM spam_logs
       WHERE group_id = $1 AND user_id = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [groupId.toString(), userId.toString(), limit]
    );
    return result.rows;
  }

  public async isDuplicateMessage(
    groupId: bigint,
    messageHash: string,
    withinMinutes: number = 5
  ): Promise<boolean> {
    await this.setTenant(groupId);

    const result = await this.query(
      `SELECT EXISTS(
        SELECT 1 FROM spam_logs
        WHERE group_id = $1
          AND message_hash = $2
          AND created_at > NOW() - INTERVAL '${withinMinutes} minutes'
      ) as is_duplicate`,
      [groupId.toString(), messageHash]
    );
    return result.rows[0].is_duplicate;
  }

  // ===============================================
  // GLOBAL BAN LIST
  // ===============================================

  public async addToGlobalBanList(data: {
    userId: bigint;
    bannedByGroupId: bigint;
    reason: string;
    spamScore: number;
    expiresAt?: Date;
  }): Promise<GlobalBanList> {
    const result = await this.query<GlobalBanList>(
      `INSERT INTO global_ban_list (user_id, banned_by_group_id, reason, spam_score, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, banned_by_group_id)
       DO UPDATE SET
         reason = EXCLUDED.reason,
         spam_score = EXCLUDED.spam_score,
         expires_at = EXCLUDED.expires_at,
         created_at = NOW()
       RETURNING *`,
      [
        data.userId.toString(),
        data.bannedByGroupId.toString(),
        data.reason,
        data.spamScore,
        data.expiresAt
      ]
    );
    logger.info('Added user to global ban list', { userId: data.userId });
    return result.rows[0];
  }

  public async isGloballyBanned(userId: bigint): Promise<boolean> {
    const result = await this.query(
      `SELECT EXISTS(
        SELECT 1 FROM global_ban_list
        WHERE user_id = $1
          AND (expires_at IS NULL OR expires_at > NOW())
      ) as is_banned`,
      [userId.toString()]
    );
    return result.rows[0].is_banned;
  }

  // ===============================================
  // DOMAIN BLACKLIST
  // ===============================================

  public async isDomainBlacklisted(domain: string): Promise<boolean> {
    const result = await this.query(
      'SELECT EXISTS(SELECT 1 FROM domain_blacklist WHERE domain = $1) as is_blacklisted',
      [domain.toLowerCase()]
    );
    return result.rows[0].is_blacklisted;
  }

  public async addDomainToBlacklist(
    domain: string,
    category: string = 'porn',
    source?: string
  ): Promise<void> {
    await this.query(
      `INSERT INTO domain_blacklist (domain, category, source)
       VALUES ($1, $2, $3)
       ON CONFLICT (domain) DO NOTHING`,
      [domain.toLowerCase(), category, source]
    );
  }

  public async bulkInsertDomains(domains: string[], category: string = 'porn', source?: string): Promise<number> {
    const client = await this.getClient();
    let insertedCount = 0;

    try {
      await client.query('BEGIN');

      for (const domain of domains) {
        const result = await client.query(
          `INSERT INTO domain_blacklist (domain, category, source)
           VALUES ($1, $2, $3)
           ON CONFLICT (domain) DO NOTHING`,
          [domain.toLowerCase(), category, source]
        );
        insertedCount += result.rowCount || 0;
      }

      await client.query('COMMIT');
      logger.info('Bulk inserted domains', { count: insertedCount, total: domains.length });
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Failed to bulk insert domains', error);
      throw error;
    } finally {
      client.release();
    }

    return insertedCount;
  }

  // ===============================================
  // ANALYTICS
  // ===============================================

  public async getGroupStats(groupId: bigint, days: number = 7): Promise<any> {
    const result = await this.query(
      'SELECT * FROM get_group_spam_stats($1, $2)',
      [groupId.toString(), days]
    );
    return result.rows[0];
  }

  // ===============================================
  // CLEANUP & MAINTENANCE
  // ===============================================

  public async cleanOldSpamLogs(retentionDays: number = 7): Promise<number> {
    const result = await this.query<{ deleted_count: number }>(
      'SELECT clean_old_spam_logs($1) as deleted_count',
      [retentionDays]
    );
    const deletedCount = result.rows[0].deleted_count;
    logger.info('Cleaned old spam logs', { deletedCount, retentionDays });
    return deletedCount;
  }

  public async healthCheck(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch (error) {
      logger.error('Database health check failed', error);
      return false;
    }
  }
}

export const db = Database.getInstance();
