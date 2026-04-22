import axios from 'axios';
import { logger } from '../utils/logger';
import { db } from '../database';
import { extractUrls, extractDomain } from '../utils/helpers';
import { BioLinkCheckResult, URLCheckResult } from '../types';
import config from '../utils/config';

class LinkCheckerService {
  private localBlacklist: Set<string> = new Set();
  private blacklistLoaded: boolean = false;
  private klazifyApiKey: string | undefined;

  constructor() {
    this.klazifyApiKey = process.env.KLAZIFY_API_KEY;
    this.loadBlacklist();
  }

  /**
   * Load porn domain blacklist from database
   */
  private async loadBlacklist(): Promise<void> {
    try {
      logger.info('Loading domain blacklist from database...');

      const result = await db.query<{ domain: string }>(
        'SELECT domain FROM domain_blacklist WHERE category = $1',
        ['porn']
      );

      this.localBlacklist = new Set(result.rows.map(row => row.domain));
      this.blacklistLoaded = true;

      logger.info('Domain blacklist loaded', {
        count: this.localBlacklist.size
      });
    } catch (error) {
      logger.error('Failed to load domain blacklist', error);
      // Continue with empty blacklist
      this.blacklistLoaded = true;
    }
  }

  /**
   * Reload blacklist from database (for updates)
   */
  public async reloadBlacklist(): Promise<void> {
    this.blacklistLoaded = false;
    await this.loadBlacklist();
  }

  /**
   * Check if domain is in local blacklist
   */
  private isInLocalBlacklist(domain: string): boolean {
    if (!domain) return false;

    const normalizedDomain = domain.toLowerCase().replace(/^www\./, '');

    // Check exact match
    if (this.localBlacklist.has(normalizedDomain)) {
      return true;
    }

    // Check parent domains (e.g., subdomain.pornsite.com -> pornsite.com)
    const parts = normalizedDomain.split('.');
    for (let i = 1; i < parts.length - 1; i++) {
      const parentDomain = parts.slice(i).join('.');
      if (this.localBlacklist.has(parentDomain)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Check URL using Klazify API (optional premium feature)
   */
  private async checkWithKlazify(url: string): Promise<URLCheckResult> {
    if (!this.klazifyApiKey || !config.featureFlags.klazifyEnabled) {
      return {
        isPorn: false,
        isBlacklisted: false,
        domain: extractDomain(url)
      };
    }

    try {
      const response = await axios.post(
        'https://www.klazify.com/api/categorize',
        { url },
        {
          headers: {
            'Authorization': `Bearer ${this.klazifyApiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 5000
        }
      );

      const data = response.data;
      const category = data.category || '';
      const confidence = data.confidence || 0;

      const isPorn = category.toLowerCase().includes('adult') ||
                      category.toLowerCase().includes('porn') ||
                      category.toLowerCase().includes('xxx');

      return {
        isPorn,
        isBlacklisted: isPorn,
        category,
        confidence,
        domain: extractDomain(url)
      };
    } catch (error) {
      logger.error('Klazify API check failed', { url, error });
      return {
        isPorn: false,
        isBlacklisted: false,
        domain: extractDomain(url)
      };
    }
  }

  /**
   * Check single URL
   */
  public async checkUrl(url: string): Promise<URLCheckResult> {
    if (!this.blacklistLoaded) {
      await this.loadBlacklist();
    }

    const domain = extractDomain(url);
    if (!domain) {
      return {
        isPorn: false,
        isBlacklisted: false,
        domain: ''
      };
    }

    // First, check local blacklist (fast)
    const isBlacklisted = this.isInLocalBlacklist(domain);

    if (isBlacklisted) {
      logger.debug('Domain found in local blacklist', { domain });
      return {
        isPorn: true,
        isBlacklisted: true,
        domain
      };
    }

    // If not in blacklist, check with Klazify API (if enabled)
    if (config.featureFlags.klazifyEnabled) {
      const klazifyResult = await this.checkWithKlazify(url);

      // If Klazify confirms it's porn, add to our blacklist
      if (klazifyResult.isPorn) {
        await db.addDomainToBlacklist(domain, 'porn', 'klazify-api');
        this.localBlacklist.add(domain);
        logger.info('Added new porn domain to blacklist', { domain });
      }

      return klazifyResult;
    }

    // Not found in blacklist and Klazify not enabled
    return {
      isPorn: false,
      isBlacklisted: false,
      domain
    };
  }

  /**
   * Check bio for porn links
   */
  public async checkBio(bio: string): Promise<BioLinkCheckResult> {
    if (!bio) {
      return {
        hasPornLink: false,
        detectedDomains: [],
        isBlacklisted: false
      };
    }

    const urls = extractUrls(bio);
    if (urls.length === 0) {
      return {
        hasPornLink: false,
        detectedDomains: [],
        isBlacklisted: false
      };
    }

    const results = await Promise.all(urls.map(url => this.checkUrl(url)));

    const pornResults = results.filter(r => r.isPorn);
    const detectedDomains = pornResults.map(r => r.domain);
    const hasPornLink = pornResults.length > 0;
    const isBlacklisted = results.some(r => r.isBlacklisted);

    if (hasPornLink) {
      logger.info('Porn links detected in bio', { detectedDomains, bio });
    }

    return {
      hasPornLink,
      detectedDomains,
      isBlacklisted
    };
  }

  /**
   * Check message text for suspicious links
   */
  public async checkMessageLinks(text: string): Promise<{
    hasBlacklistedLinks: boolean;
    blacklistedDomains: string[];
    totalLinks: number;
  }> {
    const urls = extractUrls(text);
    const totalLinks = urls.length;

    if (totalLinks === 0) {
      return {
        hasBlacklistedLinks: false,
        blacklistedDomains: [],
        totalLinks: 0
      };
    }

    const results = await Promise.all(urls.map(url => this.checkUrl(url)));

    const blacklistedResults = results.filter(r => r.isBlacklisted);
    const blacklistedDomains = blacklistedResults.map(r => r.domain);

    return {
      hasBlacklistedLinks: blacklistedResults.length > 0,
      blacklistedDomains,
      totalLinks
    };
  }

  /**
   * Add domain to blacklist manually
   */
  public async addToBlacklist(
    domain: string,
    category: string = 'porn',
    source: string = 'manual'
  ): Promise<void> {
    const normalizedDomain = domain.toLowerCase().replace(/^www\./, '');

    await db.addDomainToBlacklist(normalizedDomain, category, source);
    this.localBlacklist.add(normalizedDomain);

    logger.info('Added domain to blacklist', { domain: normalizedDomain, category, source });
  }

  /**
   * Bulk import domains from text file
   */
  public async bulkImport(domains: string[], category: string = 'porn', source?: string): Promise<number> {
    const normalizedDomains = domains
      .map(d => d.trim().toLowerCase().replace(/^www\./, ''))
      .filter(d => d.length > 0);

    const insertedCount = await db.bulkInsertDomains(normalizedDomains, category, source);

    // Update local cache
    normalizedDomains.forEach(domain => this.localBlacklist.add(domain));

    logger.info('Bulk imported domains', {
      total: domains.length,
      inserted: insertedCount,
      category,
      source
    });

    return insertedCount;
  }

  /**
   * Get blacklist size
   */
  public getBlacklistSize(): number {
    return this.localBlacklist.size;
  }

  /**
   * Check if blacklist is loaded
   */
  public isReady(): boolean {
    return this.blacklistLoaded;
  }
}

// Singleton instance
export const linkChecker = new LinkCheckerService();
