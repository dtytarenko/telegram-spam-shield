const { Pool } = require('pg');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

async function downloadPornDomains() {
  console.log('📥 Downloading porn domain blacklist...');

  try {
    // Download from Bon-Appetit/porn-domains GitHub repo
    const response = await axios.get(
      'https://raw.githubusercontent.com/Bon-Appetit/porn-domains/master/block.txt',
      { timeout: 30000 }
    );

    const domains = response.data
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#'));

    console.log(`✅ Downloaded ${domains.length} porn domains`);
    return domains;
  } catch (error) {
    console.error('❌ Failed to download porn domains:', error.message);
    return [];
  }
}

async function seedDatabase() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL
  });

  try {
    console.log('🌱 Seeding database...');

    // Download porn domains
    const pornDomains = await downloadPornDomains();

    if (pornDomains.length > 0) {
      console.log('💾 Inserting domains into database...');

      const batchSize = 1000;
      let inserted = 0;

      for (let i = 0; i < pornDomains.length; i += batchSize) {
        const batch = pornDomains.slice(i, i + batchSize);
        const values = batch.map((_, idx) => `($${idx * 3 + 1}, $${idx * 3 + 2}, $${idx * 3 + 3})`).join(',');
        const params = batch.flatMap(domain => [domain, 'porn', 'bon-appetit/porn-domains']);

        const query = `
          INSERT INTO domain_blacklist (domain, category, source)
          VALUES ${values}
          ON CONFLICT (domain) DO NOTHING
        `;

        const result = await pool.query(query, params);
        inserted += result.rowCount || 0;

        if ((i + batchSize) % 10000 === 0) {
          console.log(`  Processed ${i + batchSize}/${pornDomains.length} domains...`);
        }
      }

      console.log(`✅ Inserted ${inserted} porn domains`);
    }

    console.log('✅ Database seeding completed successfully');
  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seedDatabase();
