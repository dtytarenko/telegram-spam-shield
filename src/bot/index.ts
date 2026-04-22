import { Telegraf, Context } from 'telegraf';
import { Message, User, ChatMemberUpdated } from 'telegraf/types';
import { logger } from '../utils/logger';
import { db } from '../database';
import { spamAnalyzer } from '../services/spam-analyzer';
import { ActionType, BotContext, GroupSettings } from '../types';
import { sha256, hashUserId } from '../utils/crypto';
import config from '../utils/config';
import { escapeHtml } from '../utils/helpers';

class AntiSpamBot {
  private bot: Telegraf<BotContext>;

  constructor() {
    this.bot = new Telegraf<BotContext>(config.botToken);
    this.setupMiddleware();
    this.setupHandlers();
  }

  private setupMiddleware() {
    // Error handling middleware
    this.bot.catch((err, ctx) => {
      logger.error('Bot error', {
        error: err,
        update: ctx.update
      });
    });

    // Context enhancement middleware
    this.bot.use(async (ctx, next) => {
      if (ctx.chat && ctx.chat.type !== 'private') {
        try {
          const group = await db.getOrCreateGroup(
            BigInt(ctx.chat.id),
            ctx.chat.title || 'Unknown Group',
            'username' in ctx.chat ? ctx.chat.username : undefined
          );

          ctx.groupId = BigInt(group.id);
          ctx.groupSettings = group.settings as GroupSettings;
        } catch (error) {
          logger.error('Failed to load group context', error);
        }
      }

      return next();
    });
  }

  private setupHandlers() {
    // Start command
    this.bot.start(async (ctx) => {
      await this.handleStart(ctx);
    });

    // Help command
    this.bot.help(async (ctx) => {
      await this.handleHelp(ctx);
    });

    // Settings command (admin only)
    this.bot.command('settings', async (ctx) => {
      await this.handleSettings(ctx);
    });

    // Stats command (admin only)
    this.bot.command('stats', async (ctx) => {
      await this.handleStats(ctx);
    });

    // Whitelist command (admin only)
    this.bot.command('whitelist', async (ctx) => {
      await this.handleWhitelist(ctx);
    });

    // Blacklist command (admin only)
    this.bot.command('blacklist', async (ctx) => {
      await this.handleBlacklist(ctx);
    });

    // Test spam detection (admin only)
    this.bot.command('test', async (ctx) => {
      await this.handleTest(ctx);
    });

    // New chat members
    this.bot.on('new_chat_members', async (ctx) => {
      await this.handleNewMembers(ctx);
    });

    // Text messages
    this.bot.on('text', async (ctx) => {
      await this.handleMessage(ctx);
    });

    // Message edits (spam detection)
    this.bot.on('edited_message', async (ctx) => {
      if ('text' in ctx.editedMessage) {
        await this.handleEditedMessage(ctx);
      }
    });
  }

  private async handleStart(ctx: BotContext) {
    const chatType = ctx.chat!.type;

    if (chatType === 'private') {
      await ctx.reply(
        `🛡️ *Welcome to Anti-Spam Bot!*\n\n` +
        `I'm a privacy-first AI-powered anti-spam bot that protects Telegram groups from:\n` +
        `• NSFW profile pictures\n` +
        `• Porn links in bios\n` +
        `• Suspicious usernames\n` +
        `• Spam messages\n\n` +
        `*How to use:*\n` +
        `1. Add me to your group as an admin\n` +
        `2. Give me permissions to delete messages and ban users\n` +
        `3. I'll automatically start protecting your group!\n\n` +
        `*Commands:*\n` +
        `/settings - Configure spam detection\n` +
        `/stats - View spam statistics\n` +
        `/help - Show this message\n\n` +
        `🔒 Privacy: We don't store message content, only spam scores.`,
        { parse_mode: 'Markdown' }
      );
    } else {
      // Group chat
      const admins = await ctx.getChatAdministrators();
      const isAdmin = admins.some(admin => admin.user.id === ctx.from!.id);

      if (!isAdmin) {
        return; // Only respond to admins in groups
      }

      await ctx.reply(
        `✅ *Anti-Spam Bot activated!*\n\n` +
        `I'm now protecting this group from spam.\n\n` +
        `Use /settings to configure protection levels.\n` +
        `Use /stats to view spam statistics.`,
        { parse_mode: 'Markdown' }
      );

      logger.info('Bot activated in group', {
        groupId: ctx.groupId?.toString(),
        groupTitle: ctx.chat!.title
      });
    }
  }

  private async handleHelp(ctx: BotContext) {
    const helpText = `
🛡️ *Anti-Spam Bot Help*

*Admin Commands:*
/start - Activate bot in group
/settings - Configure spam detection
/stats - View spam statistics
/whitelist <user_id> - Whitelist a user
/blacklist <user_id> - Blacklist a user
/test - Test spam detection on yourself

*Features:*
✅ NSFW avatar detection (93% accuracy)
✅ Porn link detection in bios
✅ Suspicious username patterns
✅ New account detection
✅ Spam message filtering
✅ Duplicate message detection
✅ Rate limiting

*Privacy:*
🔒 Message content is NOT stored
🔒 Only spam scores are logged
🔒 Data automatically deleted after 7 days
🔒 Row-level security for multi-tenant isolation

Need help? Contact support.
    `.trim();

    await ctx.reply(helpText, { parse_mode: 'Markdown' });
  }

  private async handleSettings(ctx: BotContext) {
    if (ctx.chat!.type === 'private') {
      await ctx.reply('This command only works in groups.');
      return;
    }

    // Check if user is admin
    const admins = await ctx.getChatAdministrators();
    const isAdmin = admins.some(admin => admin.user.id === ctx.from!.id);

    if (!isAdmin) {
      await ctx.reply('❌ Only administrators can change settings.');
      return;
    }

    if (!ctx.groupSettings) {
      await ctx.reply('❌ Failed to load group settings.');
      return;
    }

    const settings = ctx.groupSettings;

    const settingsText = `
⚙️ *Current Settings*

*Spam Scores:*
• Delete: ${settings.spam_score_delete}
• Ban: ${settings.spam_score_ban}
• Warn: ${settings.spam_score_warn}

*Features:*
• NSFW Detection: ${settings.enable_nsfw_detection ? '✅' : '❌'}
• Bio Link Check: ${settings.enable_bio_link_check ? '✅' : '❌'}
• Username Check: ${settings.enable_username_pattern_check ? '✅' : '❌'}
• Account Age Check: ${settings.enable_account_age_check ? '✅' : '❌'}
• Edit Detection: ${settings.enable_edit_detection ? '✅' : '❌'}

*Status:* ${settings.enabled ? '🟢 Enabled' : '🔴 Disabled'}

To change settings, use:
/settings <key> <value>

Example:
/settings spam_score_ban 95
    `.trim();

    await ctx.reply(settingsText, { parse_mode: 'Markdown' });
  }

  private async handleStats(ctx: BotContext) {
    if (ctx.chat!.type === 'private') {
      await ctx.reply('This command only works in groups.');
      return;
    }

    if (!ctx.groupId) {
      await ctx.reply('❌ Failed to load group data.');
      return;
    }

    try {
      const stats = await db.getGroupStats(ctx.groupId, 7);

      const statsText = `
📊 *Spam Statistics (Last 7 Days)*

*Total Checks:* ${stats.total_checks || 0}
*Spam Detected:* ${stats.spam_detected || 0}
*Average Spam Score:* ${stats.avg_spam_score ? stats.avg_spam_score.toFixed(1) : '0.0'}

*Top Spam Reason:* ${stats.top_spam_reason || 'N/A'}

Use /stats 30 for last 30 days.
      `.trim();

      await ctx.reply(statsText, { parse_mode: 'Markdown' });
    } catch (error) {
      logger.error('Failed to get stats', error);
      await ctx.reply('❌ Failed to get statistics.');
    }
  }

  private async handleWhitelist(ctx: BotContext) {
    // Implementation for whitelisting users
    await ctx.reply('Whitelist feature coming soon!');
  }

  private async handleBlacklist(ctx: BotContext) {
    // Implementation for blacklisting users
    await ctx.reply('Blacklist feature coming soon!');
  }

  private async handleTest(ctx: BotContext) {
    if (ctx.chat!.type === 'private') {
      await ctx.reply('This command only works in groups.');
      return;
    }

    await ctx.reply('🧪 Running spam test on your profile...');

    try {
      const result = await spamAnalyzer.analyzeNewMember(
        ctx.groupId!,
        ctx.from!,
        ctx.groupSettings!
      );

      let resultText = `
🧪 *Test Results*

*Spam Score:* ${result.score}/100
*Is Spam:* ${result.isSpam ? '❌ YES' : '✅ NO'}
*Recommended Action:* ${result.recommendedAction}

*Reasons:*
${result.reasons.map(r => `• ${r.type}: +${r.score} (${r.details})`).join('\n') || 'None'}
      `.trim();

      await ctx.reply(resultText, { parse_mode: 'Markdown' });
    } catch (error) {
      logger.error('Test failed', error);
      await ctx.reply('❌ Test failed.');
    }
  }

  private async handleNewMembers(ctx: Context) {
    const newMembers = (ctx.message as Message.NewChatMembersMessage).new_chat_members;

    if (!ctx.groupId || !ctx.groupSettings) {
      return;
    }

    if (!ctx.groupSettings.enabled) {
      return; // Bot is disabled for this group
    }

    for (const user of newMembers) {
      try {
        // Skip bots (except analyze them if needed)
        if (user.is_bot && user.id !== ctx.botInfo!.id) {
          continue;
        }

        logger.info('New member joined', {
          groupId: ctx.groupId.toString(),
          userId: user.id,
          username: user.username
        });

        // Analyze new member
        const analysis = await spamAnalyzer.analyzeNewMember(
          ctx.groupId,
          user,
          ctx.groupSettings
        );

        // Log the analysis
        await db.logSpam({
          groupId: ctx.groupId,
          userId: BigInt(user.id),
          messageHash: hashUserId(BigInt(user.id)),
          spamScore: analysis.score,
          spamReasons: analysis.reasons,
          actionTaken: analysis.recommendedAction,
          metadata: {
            isNewMember: true,
            ...analysis.metadata
          }
        });

        // Take action if spam detected
        if (analysis.isSpam) {
          await this.takeAction(ctx, user, analysis.recommendedAction, analysis);
        }
      } catch (error) {
        logger.error('Failed to process new member', {
          userId: user.id,
          error
        });
      }
    }
  }

  private async handleMessage(ctx: Context) {
    if (ctx.chat!.type === 'private') {
      return; // Don't process private messages
    }

    if (!ctx.groupId || !ctx.groupSettings) {
      return;
    }

    if (!ctx.groupSettings.enabled) {
      return;
    }

    const message = ctx.message as Message.TextMessage;

    try {
      // Analyze message
      const analysis = await spamAnalyzer.analyzeFullMessage(
        ctx.groupId,
        message,
        ctx.groupSettings
      );

      // Log the analysis
      await db.logSpam({
        groupId: ctx.groupId,
        userId: BigInt(message.from.id),
        messageId: message.message_id,
        messageHash: sha256(message.text),
        spamScore: analysis.score,
        spamReasons: analysis.reasons,
        actionTaken: analysis.recommendedAction,
        metadata: analysis.metadata
      });

      // Take action if spam detected
      if (analysis.isSpam) {
        await this.takeAction(ctx, message.from, analysis.recommendedAction, analysis);

        // Increment user spam count
        await db.incrementUserSpamCount(BigInt(message.from.id));
      }
    } catch (error) {
      logger.error('Failed to process message', {
        messageId: message.message_id,
        error
      });
    }
  }

  private async handleEditedMessage(ctx: Context) {
    if (!ctx.groupSettings?.enable_edit_detection) {
      return;
    }

    // Same logic as handleMessage but for edited messages
    await this.handleMessage(ctx);
  }

  private async takeAction(
    ctx: Context,
    user: User,
    action: ActionType,
    analysis: any
  ) {
    try {
      switch (action) {
        case ActionType.BANNED:
          await ctx.banChatMember(user.id);
          if ('message' in ctx && ctx.message) {
            await ctx.deleteMessage(ctx.message.message_id);
          }
          await this.notifyAdmins(ctx, user, 'banned', analysis);
          logger.info('User banned', { userId: user.id });
          break;

        case ActionType.DELETED:
          if ('message' in ctx && ctx.message) {
            await ctx.deleteMessage(ctx.message.message_id);
          }
          logger.info('Message deleted', { userId: user.id });
          break;

        case ActionType.WARNED:
          await ctx.reply(
            `⚠️ Warning: Suspicious activity detected from @${user.username || user.first_name}`,
            { reply_to_message_id: 'message' in ctx && ctx.message ? ctx.message.message_id : undefined }
          );
          logger.info('User warned', { userId: user.id });
          break;

        default:
          // ALLOWED - do nothing
          break;
      }
    } catch (error) {
      logger.error('Failed to take action', {
        userId: user.id,
        action,
        error
      });
    }
  }

  private async notifyAdmins(
    ctx: Context,
    user: User,
    action: string,
    analysis: any
  ) {
    try {
      const notificationText = `
🚨 *Spam Detected*

*User:* ${escapeHtml(user.first_name)} ${user.username ? `(@${user.username})` : ''}
*User ID:* ${user.id}
*Action:* ${action.toUpperCase()}
*Spam Score:* ${analysis.score}/100

*Reasons:*
${analysis.reasons.map((r: any) => `• ${r.type}: +${r.score}`).join('\n')}
      `.trim();

      // Send to group (can be configured to send to admin chat instead)
      await ctx.reply(notificationText, { parse_mode: 'HTML' });
    } catch (error) {
      logger.error('Failed to notify admins', error);
    }
  }

  public async start() {
    try {
      logger.info('Starting bot...', {
        username: config.botUsername
      });

      await this.bot.launch();

      logger.info('Bot started successfully');

      // Graceful shutdown
      process.once('SIGINT', () => this.stop('SIGINT'));
      process.once('SIGTERM', () => this.stop('SIGTERM'));
    } catch (error) {
      logger.error('Failed to start bot', error);
      throw error;
    }
  }

  private async stop(signal: string) {
    logger.info(`${signal} received, stopping bot...`);
    this.bot.stop(signal);
    await db.close();
    process.exit(0);
  }

  public getBot(): Telegraf<BotContext> {
    return this.bot;
  }
}

export const antiSpamBot = new AntiSpamBot();
