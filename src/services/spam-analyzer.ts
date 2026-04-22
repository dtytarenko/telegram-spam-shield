import { User, Message } from 'telegraf/types';
import { logger } from '../utils/logger';
import { db } from '../database';
import { nsfwDetection } from './nsfw-detection';
import { linkChecker } from './link-checker';
import {
  SpamAnalysisResult,
  ProfileAnalysisResult,
  MessageAnalysisResult,
  SpamReason,
  SpamReasonType,
  ActionType,
  GroupSettings,
  UserProfile
} from '../types';
import {
  extractUrls,
  extractDomains,
  countEmojis,
  isSuspiciousUsername,
  containsForbiddenWords,
  hasUnicodeTricks,
  estimateAccountAge,
  isNewAccount
} from '../utils/helpers';
import { sha256 } from '../utils/crypto';
import config from '../utils/config';

class SpamAnalyzerService {
  /**
   * Analyze user profile for spam indicators
   */
  public async analyzeProfile(
    user: User,
    bio?: string,
    profilePhotoUrl?: string
  ): Promise<ProfileAnalysisResult> {
    const result: ProfileAnalysisResult = {
      nsfwDetected: false,
      pornLinkInBio: false,
      suspiciousUsername: false,
      isNewAccount: false
    };

    try {
      // 1. NSFW Avatar Detection
      if (config.featureFlags.enableNSFWDetection && profilePhotoUrl) {
        try {
          const nsfwResult = await nsfwDetection.detectNSFW(profilePhotoUrl);
          result.nsfwDetected = nsfwResult.isNSFW;
          result.nsfwScore = nsfwResult.score;
          result.nsfwCategories = nsfwResult.categories;

          if (nsfwResult.isNSFW) {
            logger.info('NSFW avatar detected', {
              userId: user.id,
              score: nsfwResult.score
            });
          }
        } catch (error) {
          logger.error('NSFW detection failed for profile', {
            userId: user.id,
            error
          });
        }
      }

      // 2. Bio Link Check
      if (config.featureFlags.enableBioLinkCheck && bio) {
        try {
          const bioCheckResult = await linkChecker.checkBio(bio);
          result.pornLinkInBio = bioCheckResult.hasPornLink;

          if (bioCheckResult.hasPornLink) {
            logger.info('Porn link detected in bio', {
              userId: user.id,
              domains: bioCheckResult.detectedDomains
            });
          }
        } catch (error) {
          logger.error('Bio link check failed', {
            userId: user.id,
            error
          });
        }
      }

      // 3. Username Pattern Check
      if (config.featureFlags.enableUsernamePatternCheck && user.username) {
        result.suspiciousUsername = isSuspiciousUsername(user.username);

        if (result.suspiciousUsername) {
          logger.info('Suspicious username pattern detected', {
            userId: user.id,
            username: user.username
          });
        }
      }

      // 4. Account Age Check
      if (config.featureFlags.enableAccountAgeCheck) {
        const userId = BigInt(user.id);
        const estimatedCreation = estimateAccountAge(userId);
        result.accountAge = estimatedCreation
          ? Math.floor((Date.now() - estimatedCreation.getTime()) / (1000 * 60 * 60 * 24))
          : undefined;

        result.isNewAccount = isNewAccount(userId, 7); // Within 7 days

        if (result.isNewAccount) {
          logger.debug('New account detected', {
            userId: user.id,
            estimatedAge: result.accountAge
          });
        }
      }
    } catch (error) {
      logger.error('Profile analysis failed', {
        userId: user.id,
        error
      });
    }

    return result;
  }

  /**
   * Analyze message for spam indicators
   */
  public async analyzeMessage(
    groupId: bigint,
    message: Message.TextMessage,
    settings: GroupSettings
  ): Promise<MessageAnalysisResult> {
    const text = message.text || '';
    const userId = BigInt(message.from.id);

    const result: MessageAnalysisResult = {
      hasLinks: false,
      linkCount: 0,
      hasForbiddenWords: false,
      forbiddenWordMatches: [],
      emojiCount: 0,
      isDuplicate: false,
      isRapidFire: false,
      blacklistedDomains: []
    };

    try {
      // 1. Link analysis
      const urls = extractUrls(text);
      result.hasLinks = urls.length > 0;
      result.linkCount = urls.length;

      if (urls.length > 0) {
        const linkCheckResult = await linkChecker.checkMessageLinks(text);
        result.blacklistedDomains = linkCheckResult.blacklistedDomains;
      }

      // 2. Forbidden words check
      if (settings.forbidden_words && settings.forbidden_words.length > 0) {
        const forbiddenCheck = containsForbiddenWords(text, settings.forbidden_words);
        result.hasForbiddenWords = forbiddenCheck.found;
        result.forbiddenWordMatches = forbiddenCheck.matches;
      }

      // 3. Emoji count
      result.emojiCount = countEmojis(text);

      // 4. Duplicate message check
      const messageHash = sha256(text);
      result.isDuplicate = await db.isDuplicateMessage(groupId, messageHash, 5);

      // 5. Rapid fire check (check user's recent messages)
      const recentMessages = await db.getUserSpamHistory(groupId, userId, 5);
      const recentCount = recentMessages.filter(log => {
        const timeDiff = Date.now() - new Date(log.created_at).getTime();
        return timeDiff < 60000; // Within last minute
      }).length;

      result.isRapidFire = recentCount >= 5; // 5+ messages in 1 minute

    } catch (error) {
      logger.error('Message analysis failed', {
        groupId: groupId.toString(),
        messageId: message.message_id,
        error
      });
    }

    return result;
  }

  /**
   * Calculate spam score and determine action
   */
  public async calculateSpamScore(
    profileAnalysis: ProfileAnalysisResult,
    messageAnalysis: MessageAnalysisResult,
    userProfile: UserProfile,
    settings: GroupSettings
  ): Promise<SpamAnalysisResult> {
    let score = 0;
    const reasons: SpamReason[] = [];

    // Profile-based scoring
    if (profileAnalysis.nsfwDetected) {
      const points = 80;
      score += points;
      reasons.push({
        type: SpamReasonType.NSFW_AVATAR,
        score: points,
        details: `NSFW score: ${(profileAnalysis.nsfwScore! * 100).toFixed(0)}%`
      });
    }

    if (profileAnalysis.pornLinkInBio) {
      const points = 90;
      score += points;
      reasons.push({
        type: SpamReasonType.PORN_LINK_BIO,
        score: points,
        details: 'Porn link found in bio'
      });
    }

    if (profileAnalysis.suspiciousUsername) {
      const points = 30;
      score += points;
      reasons.push({
        type: SpamReasonType.SUSPICIOUS_USERNAME,
        score: points,
        details: 'Username matches suspicious pattern'
      });
    }

    if (profileAnalysis.isNewAccount) {
      const points = 20;
      score += points;
      reasons.push({
        type: SpamReasonType.NEW_ACCOUNT,
        score: points,
        details: `Account age: ~${profileAnalysis.accountAge || 0} days`
      });
    }

    // Message-based scoring
    if (messageAnalysis.blacklistedDomains.length > 0) {
      const points = 85;
      score += points;
      reasons.push({
        type: SpamReasonType.BLACKLISTED_DOMAIN,
        score: points,
        details: `Blacklisted domains: ${messageAnalysis.blacklistedDomains.join(', ')}`
      });
    }

    if (messageAnalysis.hasForbiddenWords) {
      const points = 40;
      score += points;
      reasons.push({
        type: SpamReasonType.FORBIDDEN_WORDS,
        score: points,
        details: `Forbidden words: ${messageAnalysis.forbiddenWordMatches.join(', ')}`
      });
    }

    if (messageAnalysis.linkCount > 3) {
      const points = 25;
      score += points;
      reasons.push({
        type: SpamReasonType.TOO_MANY_LINKS,
        score: points,
        details: `${messageAnalysis.linkCount} links in message`
      });
    }

    if (messageAnalysis.emojiCount > 10) {
      const points = 15;
      score += points;
      reasons.push({
        type: SpamReasonType.TOO_MANY_EMOJIS,
        score: points,
        details: `${messageAnalysis.emojiCount} emojis`
      });
    }

    if (messageAnalysis.isDuplicate) {
      const points = 35;
      score += points;
      reasons.push({
        type: SpamReasonType.DUPLICATE_MESSAGE,
        score: points,
        details: 'Duplicate message detected'
      });
    }

    if (messageAnalysis.isRapidFire) {
      const points = 40;
      score += points;
      reasons.push({
        type: SpamReasonType.RAPID_MESSAGES,
        score: points,
        details: 'Too many messages in short time'
      });
    }

    // User trust score modifier
    if (userProfile.trust_score < 30) {
      score += 20;
    } else if (userProfile.trust_score > 70) {
      score -= 20; // Trusted users get lower scores
    }

    // Check if user is whitelisted
    if (userProfile.is_whitelisted || settings.whitelist_user_ids.includes(BigInt(userProfile.telegram_id))) {
      score = 0; // Whitelisted users bypass all checks
      reasons.length = 0;
    }

    // Check if user is blacklisted
    if (userProfile.is_blacklisted) {
      score = 100;
      reasons.push({
        type: SpamReasonType.GLOBAL_BAN_LIST,
        score: 100,
        details: 'User is blacklisted'
      });
    }

    // Check global ban list
    if (config.featureFlags.enableGlobalBanList) {
      const isGloballyBanned = await db.isGloballyBanned(BigInt(userProfile.telegram_id));
      if (isGloballyBanned) {
        score += 100;
        reasons.push({
          type: SpamReasonType.GLOBAL_BAN_LIST,
          score: 100,
          details: 'User is on global ban list'
        });
      }
    }

    // Cap score at 100
    score = Math.min(score, 100);

    // Determine recommended action
    let recommendedAction: ActionType = ActionType.ALLOWED;

    if (score >= settings.spam_score_ban) {
      recommendedAction = ActionType.BANNED;
    } else if (score >= settings.spam_score_delete) {
      recommendedAction = ActionType.DELETED;
    } else if (score >= settings.spam_score_warn) {
      recommendedAction = ActionType.WARNED;
    }

    const isSpam = score >= settings.spam_score_delete;

    logger.debug('Spam score calculated', {
      score,
      isSpam,
      recommendedAction,
      reasonCount: reasons.length
    });

    return {
      isSpam,
      score,
      reasons,
      recommendedAction,
      metadata: {
        profileAnalysis,
        messageAnalysis
      }
    };
  }

  /**
   * Full spam analysis for a new user joining
   */
  public async analyzeNewMember(
    groupId: bigint,
    user: User,
    settings: GroupSettings,
    bio?: string,
    profilePhotoUrl?: string
  ): Promise<SpamAnalysisResult> {
    try {
      // Get or create user profile
      const userProfile = await db.getOrCreateUserProfile({
        telegramId: BigInt(user.id),
        username: user.username,
        firstName: user.first_name,
        lastName: user.last_name
      });

      // Analyze profile
      const profileAnalysis = await this.analyzeProfile(user, bio, profilePhotoUrl);

      // No message to analyze for new members
      const messageAnalysis: MessageAnalysisResult = {
        hasLinks: false,
        linkCount: 0,
        hasForbiddenWords: false,
        forbiddenWordMatches: [],
        emojiCount: 0,
        isDuplicate: false,
        isRapidFire: false,
        blacklistedDomains: []
      };

      // Calculate spam score
      const result = await this.calculateSpamScore(
        profileAnalysis,
        messageAnalysis,
        userProfile,
        settings
      );

      return result;
    } catch (error) {
      logger.error('New member analysis failed', {
        groupId: groupId.toString(),
        userId: user.id,
        error
      });

      // Return safe default on error
      return {
        isSpam: false,
        score: 0,
        reasons: [],
        recommendedAction: ActionType.ALLOWED,
        metadata: {}
      };
    }
  }

  /**
   * Full spam analysis for a message
   */
  public async analyzeFullMessage(
    groupId: bigint,
    message: Message.TextMessage,
    settings: GroupSettings,
    bio?: string,
    profilePhotoUrl?: string
  ): Promise<SpamAnalysisResult> {
    try {
      const user = message.from;

      // Get or create user profile
      const userProfile = await db.getOrCreateUserProfile({
        telegramId: BigInt(user.id),
        username: user.username,
        firstName: user.first_name,
        lastName: user.last_name
      });

      // Analyze profile (cached if recently checked)
      const profileAnalysis = await this.analyzeProfile(user, bio, profilePhotoUrl);

      // Analyze message
      const messageAnalysis = await this.analyzeMessage(groupId, message, settings);

      // Calculate spam score
      const result = await this.calculateSpamScore(
        profileAnalysis,
        messageAnalysis,
        userProfile,
        settings
      );

      return result;
    } catch (error) {
      logger.error('Full message analysis failed', {
        groupId: groupId.toString(),
        messageId: message.message_id,
        error
      });

      return {
        isSpam: false,
        score: 0,
        reasons: [],
        recommendedAction: ActionType.ALLOWED,
        metadata: {}
      };
    }
  }
}

// Singleton instance
export const spamAnalyzer = new SpamAnalyzerService();
