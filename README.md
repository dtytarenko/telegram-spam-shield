# 🛡️ Telegram Anti-Spam Bot

A **privacy-first, AI-powered anti-spam bot** for Telegram groups with NSFW detection, bio link checking, and advanced spam scoring.

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%203.0-blue.svg)](https://opensource.org/licenses/AGPL-3.0)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green)](https://nodejs.org/)

## ✨ Features

### 🔍 Detection Capabilities

- **NSFW Avatar Detection** (93% accuracy)
  - Uses TensorFlow.js and NSFWJS for real-time avatar scanning
  - Detects: Porn, Hentai, Sexy content
  - Automatic profile photo analysis

- **Bio Link Checking**
  - 10M+ porn domain blacklist (Bon-Appetit/porn-domains)
  - Optional Klazify API integration for new domains
  - Real-time URL categorization

- **Username Pattern Analysis**
  - Detects suspicious patterns (girl_xxx123, porn_, etc.)
  - Pattern matching for spam bots

- **Account Age Detection**
  - Estimates Telegram account creation date
  - Flags new accounts (<7 days old)

- **Message Spam Detection**
  - Duplicate message detection
  - Rate limiting (rapid fire detection)
  - Too many links/emojis
  - Forbidden words filtering
  - Edit detection

- **Global Ban List** (optional)
  - Shared bans across multiple groups
  - Automatic propagation

### 🔒 Privacy & Security

- **Privacy-First Architecture**
  - ❌ Message content is **NOT stored**
  - ✅ Only spam scores and metadata logged
  - ✅ SHA-256 hashes instead of content
  - ✅ Auto-delete logs after 7 days (configurable)

- **Multi-Tenant Isolation**
  - PostgreSQL Row-Level Security (RLS)
  - Each group's data fully isolated
  - Encrypted sensitive data

- **Open Source**
  - Full transparency
  - Community auditable
  - Self-hosting option

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- PostgreSQL 15+
- Redis 7+
- Telegram Bot Token

### Option 1: Docker (Recommended)

```bash
# Clone the repository
git clone https://github.com/yourusername/telegram-antispam-bot.git
cd telegram-antispam-bot

# Copy environment file
cp .env.example .env

# Edit .env with your credentials
nano .env

# Start with Docker Compose
docker-compose up -d

# Seed porn domain blacklist
docker-compose exec bot node scripts/seed.js
```

### Option 2: Manual Installation

```bash
# Install dependencies
npm install

# Setup database
createdb antispam_bot
npm run db:migrate
npm run db:seed

# Build TypeScript
npm run build

# Start the bot
npm start
```

## ⚙️ Configuration

Edit `.env` file:

```env
# Required
BOT_TOKEN=your_bot_token_here
BOT_USERNAME=YourBotUsername
DATABASE_URL=postgresql://user:password@localhost:5432/antispam_bot
REDIS_URL=redis://localhost:6379

# Spam Detection Thresholds
SPAM_SCORE_DELETE=80   # Delete message
SPAM_SCORE_BAN=90      # Ban user
SPAM_SCORE_WARN=60     # Warn user

# Features
ENABLE_NSFW_DETECTION=true
ENABLE_BIO_LINK_CHECK=true
ENABLE_USERNAME_PATTERN_CHECK=true
ENABLE_ACCOUNT_AGE_CHECK=true
ENABLE_GLOBAL_BAN_LIST=false

# Privacy
DATA_RETENTION_DAYS=7
ENCRYPTION_KEY=generate_random_32_byte_key
```

## 📖 Usage

### Setup in Telegram Group

1. **Add the bot to your group**
   ```
   /start
   ```

2. **Make the bot an admin** with permissions:
   - Delete messages
   - Ban users
   - See all messages (Privacy Mode: OFF)

3. **Configure settings**
   ```
   /settings
   ```

### Admin Commands

| Command | Description |
|---------|-------------|
| `/start` | Activate bot in group |
| `/help` | Show help message |
| `/settings` | View/change settings |
| `/stats` | View spam statistics |
| `/stats 30` | Stats for last 30 days |
| `/whitelist <user_id>` | Whitelist a user |
| `/blacklist <user_id>` | Blacklist a user |
| `/test` | Test spam detection on yourself |

### Settings Configuration

```
/settings spam_score_ban 95
/settings enable_nsfw_detection true
/settings spam_score_delete 85
```

## 🏗️ Architecture

```
┌────────────────────────────────────────────┐
│         Telegram Bot API (Telegraf)        │
└──────────────────┬─────────────────────────┘
                   │
┌──────────────────▼─────────────────────────┐
│       Message Processing Pipeline          │
├────────────────────────────────────────────┤
│ 1. Quick Checks (~10ms)                    │
│    - Whitelist/Blacklist                   │
│    - Global ban list                       │
├────────────────────────────────────────────┤
│ 2. Profile Analysis (~1-2sec)              │
│    - NSFW avatar detection (NSFWJS)        │
│    - Bio link check (10M+ blacklist)       │
│    - Username patterns                     │
│    - Account age estimation                │
├────────────────────────────────────────────┤
│ 3. Message Analysis (~50ms)                │
│    - Link detection & checking             │
│    - Forbidden words                       │
│    - Duplicate detection                   │
│    - Rate limiting                         │
├────────────────────────────────────────────┤
│ 4. Spam Scoring & Decision (~10ms)         │
│    - Calculate total spam score            │
│    - Determine action (allow/warn/delete/ban) │
└──────────────────┬─────────────────────────┘
                   │
┌──────────────────▼─────────────────────────┐
│    PostgreSQL (Row-Level Security)         │
│    Redis Cache                             │
└────────────────────────────────────────────┘
```

## 📊 Database Schema

Key tables:
- `groups` - Telegram groups using the bot
- `user_profiles` - User profiles with trust scores
- `spam_logs` - Privacy-first spam detection logs (no content!)
- `global_ban_list` - Shared ban list
- `domain_blacklist` - 10M+ porn domains

See [database/schema.sql](database/schema.sql) for full schema.

## 🔧 Development

```bash
# Development mode with hot reload
npm run dev

# Run tests
npm test

# Lint code
npm run lint

# Build for production
npm run build
```

## 🌟 Unique Selling Points

| Feature | Combot | Rose | ModerAI | **This Bot** |
|---------|--------|------|---------|--------------|
| **AI Context Analysis** | ❌ | ❌ | ✅ | ✅ |
| **NSFW Avatar Detection** | ❌ | ❌ | ✅ | ✅ |
| **Bio Link Checking** | ❌ | ❌ | ❌ | ✅ |
| **Open Source** | ❌ | ✅ | ❌ | ✅ |
| **Privacy-First** | ❌ | ❌ | ❌ | ✅ |
| **Row-Level Security** | ❌ | ❌ | ❌ | ✅ |
| **Price/month** | $3-42 | $0 | **$9** | **$3.99** |

## 💰 Pricing (Future)

- **FREE**: Up to 100 members
- **PRO** ($3.99/mo): Unlimited members, AI detection
- **PREMIUM** ($6.99/mo): Up to 5 groups, global ban list
- **ENTERPRISE**: Custom pricing, self-hosted option

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📝 License

This project is licensed under the **AGPL-3.0 License** - see the [LICENSE](LICENSE) file for details.

This means:
- ✅ You can use it for free
- ✅ You can modify it
- ✅ You can distribute it
- ⚠️ You must open-source any modifications
- ⚠️ You must credit the original authors

## 🙏 Acknowledgments

- [NSFWJS](https://github.com/infinitered/nsfwjs) - NSFW detection library
- [Bon-Appetit/porn-domains](https://github.com/Bon-Appetit/porn-domains) - Porn domain blacklist
- [Telegraf](https://telegraf.js.org/) - Telegram bot framework

## 📧 Support

- Issues: [GitHub Issues](https://github.com/yourusername/telegram-antispam-bot/issues)
- Email: support@yourdomain.com
- Telegram: @YourSupportChannel

## 🗺️ Roadmap

- [ ] AI text analysis (Llama 3.1 integration)
- [ ] Web dashboard for analytics
- [ ] Stripe/Paddle payment integration
- [ ] Multi-language support
- [ ] Advanced captcha system
- [ ] Machine learning model training interface

---

Made with ❤️ for safer Telegram communities

**Star ⭐ this repo if you find it useful!**
