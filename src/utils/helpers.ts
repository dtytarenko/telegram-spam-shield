/**
 * Extract URLs from text
 */
export function extractUrls(text: string): string[] {
  const urlRegex = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\+.~#?&//=]*)/gi;
  return text.match(urlRegex) || [];
}

/**
 * Extract domain from URL
 */
export function extractDomain(url: string): string {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Extract domains from text
 */
export function extractDomains(text: string): string[] {
  const urls = extractUrls(text);
  return urls.map(extractDomain).filter(Boolean);
}

/**
 * Count emojis in text
 */
export function countEmojis(text: string): number {
  const emojiRegex = /(\p{Emoji_Presentation}|\p{Emoji}\uFE0F)/gu;
  const matches = text.match(emojiRegex);
  return matches ? matches.length : 0;
}

/**
 * Check if username matches suspicious patterns
 */
export function isSuspiciousUsername(username: string): boolean {
  if (!username) return false;

  const suspiciousPatterns = [
    /^(girl|lady|woman|female|babe|hot|sexy|cute)_?\d+$/i,
    /^(sex|porn|xxx|adult|escort|vip)_?/i,
    /_?(girl|lady|woman|sex|porn|xxx|hot|sexy)\d*$/i,
    /\d{4,}$/, // Ends with 4+ digits (often bots)
    /^[a-z]{1,3}\d{5,}$/i, // Short prefix + many digits
    /OnlyFans|OF_/i,
    /telegram_?girls?/i,
  ];

  return suspiciousPatterns.some(pattern => pattern.test(username));
}

/**
 * Check if text contains forbidden words
 */
export function containsForbiddenWords(
  text: string,
  forbiddenWords: string[]
): { found: boolean; matches: string[] } {
  const textLower = text.toLowerCase();
  const matches: string[] = [];

  for (const word of forbiddenWords) {
    const wordLower = word.toLowerCase();
    if (textLower.includes(wordLower)) {
      matches.push(word);
    }
  }

  return {
    found: matches.length > 0,
    matches
  };
}

/**
 * Detect Unicode tricks (mixing different alphabets)
 */
export function hasUnicodeTricks(text: string): boolean {
  const cyrillicCount = (text.match(/[\u0400-\u04FF]/g) || []).length;
  const latinCount = (text.match(/[a-zA-Z]/g) || []).length;
  const totalLetters = cyrillicCount + latinCount;

  // If both Cyrillic and Latin are present in significant amounts
  if (cyrillicCount > 0 && latinCount > 0 && totalLetters > 10) {
    const cyrillicRatio = cyrillicCount / totalLetters;
    const latinRatio = latinCount / totalLetters;

    // Mixed usage (both >20%) is suspicious
    return cyrillicRatio > 0.2 && latinRatio > 0.2;
  }

  return false;
}

/**
 * Estimate account age based on Telegram user ID
 * (Lower IDs = older accounts, approximately)
 */
export function estimateAccountAge(userId: bigint): Date | null {
  // This is a rough estimation based on Telegram's ID assignment
  // User IDs started around 2013-2014
  // Very rough approximation: newer IDs = newer accounts

  const id = Number(userId);

  // Known approximate ranges (very rough!)
  if (id < 100000000) {
    // Very old account (2013-2014)
    return new Date('2014-01-01');
  } else if (id < 500000000) {
    // Old account (2015-2017)
    return new Date('2016-01-01');
  } else if (id < 1000000000) {
    // Medium age (2018-2019)
    return new Date('2019-01-01');
  } else if (id < 2000000000) {
    // Newer account (2020-2021)
    return new Date('2021-01-01');
  } else if (id < 5000000000) {
    // Recent account (2022-2024)
    return new Date('2023-01-01');
  } else {
    // Very new account (2024+)
    return new Date('2024-01-01');
  }
}

/**
 * Check if account is new (within specified days)
 */
export function isNewAccount(userId: bigint, withinDays: number = 30): boolean {
  const estimatedCreation = estimateAccountAge(userId);
  if (!estimatedCreation) return false;

  const daysSinceCreation = (Date.now() - estimatedCreation.getTime()) / (1000 * 60 * 60 * 24);
  return daysSinceCreation < withinDays;
}

/**
 * Sleep for specified milliseconds
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Retry a function with exponential backoff
 */
export async function retry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  delayMs: number = 1000
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;
      if (attempt < maxRetries - 1) {
        await sleep(delayMs * Math.pow(2, attempt));
      }
    }
  }

  throw lastError || new Error('Retry failed');
}

/**
 * Truncate string to specified length
 */
export function truncate(str: string, maxLength: number = 100): string {
  if (str.length <= maxLength) return str;
  return str.substring(0, maxLength - 3) + '...';
}

/**
 * Format number with thousands separator
 */
export function formatNumber(num: number): string {
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Calculate percentage
 */
export function percentage(value: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((value / total) * 100);
}

/**
 * Sanitize text for Telegram HTML parsing
 */
export function escapeHtml(text: string): string {
  const map: { [key: string]: string } = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}
