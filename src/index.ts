import { logger } from './utils/logger';
import { db } from './database';
import { antiSpamBot } from './bot';
import { linkChecker } from './services/link-checker';
import config from './utils/config';

async function bootstrap() {
  try {
    logger.info('🚀 Starting Telegram Anti-Spam Bot...');

    // Check database connection
    logger.info('Checking database connection...');
    const dbHealthy = await db.healthCheck();
    if (!dbHealthy) {
      throw new Error('Database health check failed');
    }
    logger.info('✅ Database connection OK');

    // Wait for link checker to load blacklist
    logger.info('Loading domain blacklist...');
    let retries = 0;
    while (!linkChecker.isReady() && retries < 30) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      retries++;
    }

    if (!linkChecker.isReady()) {
      logger.warn('Link checker blacklist not loaded, continuing anyway...');
    } else {
      logger.info(`✅ Domain blacklist loaded (${linkChecker.getBlacklistSize()} domains)`);
    }

    // Start the bot
    logger.info('Starting Telegram bot...');
    await antiSpamBot.start();

    logger.info('🎉 Bot is running!');
    logger.info(`Username: @${config.botUsername}`);
    logger.info('Press Ctrl+C to stop');
  } catch (error) {
    logger.error('Failed to start bot', error);
    process.exit(1);
  }
}

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason, promise });
  process.exit(1);
});

// Start the application
bootstrap();
