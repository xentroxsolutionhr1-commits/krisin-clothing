require("dotenv").config();

const connectionString = process.env.REVIEW_TEST_DATABASE_URL;

if (!connectionString) {
  throw new Error("REVIEW_TEST_DATABASE_URL is not set. Stopping safely.");
}

const expectedHost =
  "ep-long-waterfall-ars6eihk-pooler.c-4.us-west-2.aws.neon.tech";
const endpoint = new URL(connectionString).hostname;

if (endpoint !== expectedHost) {
  throw new Error(`Unexpected database endpoint: ${endpoint}. Stopping safely.`);
}

const pool = require("./db");

async function verify() {
  try {
    const result = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user
    `);

    console.log("Selected connection: REVIEW_TEST_DATABASE_URL");
    console.log("Endpoint:", endpoint);
    console.log("Database:", result.rows[0].database_name);
    console.log("User:", result.rows[0].database_user);
    if (result.rows[0].database_name !== "neondb") {
      throw new Error(
        `Unexpected database: ${result.rows[0].database_name}. Stopping safely.`
      );
    }
  } finally {
    await pool.end();
  }
}

verify().catch(error => {
  console.error("Verification failed:", error.message);
  process.exitCode = 1;
});
