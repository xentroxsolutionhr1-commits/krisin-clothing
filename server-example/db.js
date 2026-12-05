require("dotenv").config();
const { Pool } = require("pg");

const connectionString =
  process.env.REVIEW_TEST_DATABASE_URL || process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    "REVIEW_TEST_DATABASE_URL or DATABASE_URL is missing from environment variables."
  );
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

module.exports = pool;
