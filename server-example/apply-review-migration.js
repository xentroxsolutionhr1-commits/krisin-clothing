require("dotenv").config();
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const connectionString = process.env.REVIEW_TEST_DATABASE_URL;
const expectedHost =
  "ep-long-waterfall-ars6eihk-pooler.c-4.us-west-2.aws.neon.tech";

if (!connectionString) {
  throw new Error("REVIEW_TEST_DATABASE_URL is missing. Stopping.");
}

const actualHost = new URL(connectionString).hostname;

if (actualHost !== expectedHost) {
  throw new Error(
    `Unexpected database endpoint: ${actualHost}. Migration stopped.`
  );
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: 1,
  connectionTimeoutMillis: 10000
});

async function migrate() {
  const client = await pool.connect();

  try {
    const check = await client.query(
      "SELECT current_database() AS database_name"
    );
    if (check.rows[0].database_name !== "neondb") {
      throw new Error(
        `Unexpected database: ${check.rows[0].database_name}. Migration stopped.`
      );
    }
    console.log("Verified test database:", check.rows[0].database_name);

    const sql = fs.readFileSync(
      path.join(__dirname, "migrations", "20261204_product_reviews.sql"),
      "utf8"
    );

    await client.query("BEGIN");
    await client.query(sql);
    await client.query("COMMIT");

    console.log("SUCCESS: Reviews migration applied to test branch.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(error => {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
});
