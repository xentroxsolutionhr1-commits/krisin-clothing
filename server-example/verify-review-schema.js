require("dotenv").config();
const { Pool } = require("pg");

const connectionString = process.env.REVIEW_TEST_DATABASE_URL;

if (!connectionString) {
  throw new Error("Test database URL missing. Stopping.");
}

const expectedHost =
  "ep-long-waterfall-ars6eihk-pooler.c-4.us-west-2.aws.neon.tech";
const actualHost = new URL(connectionString).hostname;

if (actualHost !== expectedHost) {
  throw new Error(
    `Unexpected database endpoint: ${actualHost}. Verification stopped.`
  );
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false }
});

async function verify() {
  try {
    const database = await pool.query(
      "SELECT current_database() AS database_name"
    );
    if (database.rows[0].database_name !== "neondb") {
      throw new Error(
        `Unexpected database: ${database.rows[0].database_name}. Verification stopped.`
      );
    }

    const tables = await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'product_reviews',
          'product_review_helpful_votes',
          'product_review_reports'
        )
      ORDER BY table_name;
    `);

    const column = await pool.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'orders'
        AND column_name = 'review_claim_hash';
    `);

    console.log("Review tables:");
    console.table(tables.rows);

    console.log("Orders review column:");
    console.table(column.rows);

    console.log(
      "Structure verification:",
      tables.rows.length === 3 && column.rows.length === 1
        ? "PASSED"
        : "INCOMPLETE"
    );
  } finally {
    await pool.end();
  }
}

verify().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
