const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const registerReviewRoutes = require("../review-routes");

const claimToken = "A".repeat(43);
const guestKey = crypto.randomBytes(32).toString("base64url");
const expectedGuestActorKey = crypto.createHmac("sha256", "test-review-secret")
  .update("product-review-guest:")
  .update(guestKey)
  .digest("hex");
const paidGuestOrder = {
  id: "guest-order-1",
  customer_email: "guest@example.test",
  customer_name: "Guest Customer",
  items: [{ id: "tee-1", size: "M", color: "Black" }]
};

async function createApi() {
  const state = {
    reviews: [],
    votes: new Set(),
    reports: new Set(),
    moderationStatus: "pending"
  };
  const pool = {
    async query(sql, values = []) {
      if (sql.includes("FROM customers WHERE id = $1")) {
        return { rows: [{ id: "customer-1", name: "Signed Customer", email: "signed@example.test", status: "active" }] };
      }
      if (sql.includes("SELECT id FROM products WHERE id = $1")) {
        return values[0] === "tee-1" ? { rows: [{ id: "tee-1" }] } : { rows: [] };
      }
      if (sql.includes("WHERE review_claim_hash = $1")) {
        const hash = crypto.createHash("sha256").update(claimToken).digest("hex");
        return values[0] === hash ? { rows: [{ ...paidGuestOrder }] } : { rows: [] };
      }
      if (sql.includes("INSERT INTO product_reviews")) {
        const duplicate = state.reviews.some(review =>
          review.values[0] === values[0] &&
          ((values[2] && review.values[2] === values[2]) ||
            (!values[2] && !review.values[2] && review.values[3] === values[3]))
        );
        if (duplicate) {
          const error = new Error("duplicate review");
          error.code = "23505";
          throw error;
        }
        state.reviews.push({ values });
        return { rows: [{ id: state.reviews.length, status: "pending", verified_purchase: values[2] !== null }] };
      }
      if (sql.includes("INSERT INTO product_review_helpful_votes")) {
        const key = `${values[0]}:${values[1]}`;
        if (state.votes.has(key)) {
          const error = new Error("duplicate vote");
          error.code = "23505";
          throw error;
        }
        state.votes.add(key);
        return { rows: [{ review_id: values[0] }] };
      }
      if (sql.includes("INSERT INTO product_review_reports")) {
        const key = `${values[0]}:${values[1]}`;
        if (state.reports.has(key)) {
          const error = new Error("duplicate report");
          error.code = "23505";
          throw error;
        }
        state.reports.add(key);
        return { rows: [{ id: state.reports.size }] };
      }
      if (sql.includes("AS review_count")) {
        return {
          rows: [{
            review_count: 5,
            average_rating: "3.8",
            five_star: 1,
            four_star: 1,
            three_star: 1,
            two_star: 1,
            one_star: 1
          }]
        };
      }
      if (sql.includes("FROM product_reviews r") && sql.includes("ORDER BY r.created_at DESC")) {
        return { rows: [] };
      }
      if (sql.includes("UPDATE product_reviews")) {
        state.moderationStatus = values[1];
        return { rows: [{ id: values[0], status: values[1], moderated_at: "now" }] };
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    }
  };

  const app = express();
  app.use(express.json());
  registerReviewRoutes(app, {
    pool,
    jwt: {
      verify(token) {
        if (token === "customer-token") return { userId: "customer-1" };
        const error = new Error("invalid token");
        error.name = "JsonWebTokenError";
        throw error;
      }
    },
    jwtSecret: "test-review-secret",
    requireAdminAuth(req, res, next) {
      if (req.get("X-Test-Admin") === "yes") return next();
      return res.status(401).json({ error: "Admin authentication required." });
    }
  });
  const server = await new Promise(resolve => {
    const listeningServer = app.listen(0, () => resolve(listeningServer));
  });
  const address = server.address();
  return {
    state,
    close: () => new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    ),
    request: (path, options = {}) => fetch(`http://127.0.0.1:${address.port}${path}`, options)
  };
}

test("review API handles public summaries, eligibility, feedback, and moderation", async t => {
  const api = await createApi();
  t.after(() => api.close());
  const customerHeaders = {
    Authorization: "Bearer customer-token",
    "Content-Type": "application/json"
  };
  const guestHeaders = {
    "X-Review-Guest-Key": guestKey,
    "Content-Type": "application/json"
  };

  await t.test("public summary includes every star bucket and empty review page", async () => {
    const response = await api.request("/api/products/tee-1/reviews");
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.averageRating, 3.8);
    assert.equal(data.reviewCount, 5);
    assert.deepEqual(data.ratingDistribution, { 5: 1, 4: 1, 3: 1, 2: 1, 1: 1 });
    assert.deepEqual(data.reviews, []);
  });

  await t.test("anonymous visitor can submit an unverified pending review", async () => {
    const response = await api.request("/api/reviews", {
      method: "POST",
      headers: guestHeaders,
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Guest Reviewer",
        rating: 5,
        title: "Excellent fit",
        body: "Comfortable all day."
      })
    });
    const data = await response.json();
    const args = api.state.reviews[0].values;
    assert.equal(response.status, 201);
    assert.equal(data.status, "pending");
    assert.equal(data.verifiedPurchase, false);
    assert.equal(args[1], null);
    assert.equal(args[2], null);
    assert.equal(args[4], "Guest Reviewer");
    assert.equal(args[3], expectedGuestActorKey);
  });

  await t.test("the same anonymous identity cannot submit a second unverified review", async () => {
    const response = await api.request("/api/reviews", {
      method: "POST",
      headers: guestHeaders,
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "A Different Display Name",
        rating: 3,
        title: "Another review",
        body: "Same guest identity."
      })
    });
    assert.equal(response.status, 409);
  });

  await t.test("signed-in reviews cannot self-assert purchase verification", async () => {
    const response = await api.request("/api/reviews", {
      method: "POST",
      headers: customerHeaders,
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Someone Else",
        rating: 5,
        title: "Excellent fit",
        body: "Comfortable all day.",
        verifiedPurchase: true,
        purchasedSize: "XL",
        purchasedColor: "Gold"
      })
    });
    const data = await response.json();
    assert.equal(response.status, 201);
    assert.equal(data.verifiedPurchase, false);
    assert.equal(api.state.reviews[1].values[2], null);
    assert.equal(api.state.reviews[1].values[8], null);
    assert.equal(api.state.reviews[1].values[9], null);
    assert.equal(api.state.reviews[1].values[4], "Signed Customer");
  });

  await t.test("guest claim verifies a paid order and derives the purchased variant", async () => {
    const response = await api.request("/api/reviews", {
      method: "POST",
      headers: { ...guestHeaders, "X-Review-Claim": claimToken },
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Claim Reviewer",
        rating: 4,
        title: "Soft cotton",
        body: "The fabric feels soft."
      })
    });
    const data = await response.json();
    const args = api.state.reviews[2].values;
    assert.equal(response.status, 201);
    assert.equal(data.verifiedPurchase, true);
    assert.equal(data.status, "pending");
    assert.equal(args[1], null);
    assert.equal(args[2], "guest-order-1");
    assert.equal(args[4], "Guest Customer");
    assert.equal(args[8], "M");
    assert.equal(args[9], "Black");
    assert.equal(args[3], expectedGuestActorKey);
  });

  await t.test("duplicate purchase review is rejected", async () => {
    const response = await api.request("/api/reviews", {
      method: "POST",
      headers: { ...guestHeaders, "X-Review-Claim": claimToken },
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Guest Reviewer",
        rating: 3,
        title: "Another",
        body: "A duplicate."
      })
    });
    assert.equal(response.status, 409);
  });

  await t.test("invalid purchase claims and anonymous identities are rejected", async () => {
    const invalidClaim = await api.request("/api/reviews", {
      method: "POST",
      headers: { ...guestHeaders, "X-Review-Claim": "B".repeat(43) },
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Guest Reviewer",
        rating: 4,
        title: "Claimed",
        body: "This claim must be checked."
      })
    });
    assert.equal(invalidClaim.status, 403);
    const invalidIdentity = await api.request("/api/reviews/1/helpful", {
      method: "POST",
      headers: { "X-Review-Guest-Key": "not-a-random-token" }
    });
    assert.equal(invalidIdentity.status, 401);
    const invalidSession = await api.request("/api/reviews/1/helpful", {
      method: "POST",
      headers: { Authorization: "Bearer invalid-token", ...guestHeaders }
    });
    assert.equal(invalidSession.status, 401);
    const missingIdentity = await api.request("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: "tee-1",
        displayName: "Guest Reviewer",
        rating: 4,
        title: "No identity",
        body: "Identity is required."
      })
    });
    assert.equal(missingIdentity.status, 401);
  });

  await t.test("anonymous helpful votes and reports are accepted once per actor", async () => {
    const vote = () => api.request("/api/reviews/1/helpful", { method: "POST", headers: guestHeaders });
    assert.equal((await vote()).status, 201);
    assert.equal((await vote()).status, 409);
    const reportOptions = {
      method: "POST",
      headers: guestHeaders,
      body: JSON.stringify({ reason: "fake", details: "This seems unrelated." })
    };
    assert.equal((await api.request("/api/reviews/1/reports", reportOptions)).status, 201);
    assert.equal((await api.request("/api/reviews/1/reports", reportOptions)).status, 409);
    assert.equal(api.state.votes.has(`1:${expectedGuestActorKey}`), true);
    assert.equal(api.state.reports.has(`1:${expectedGuestActorKey}`), true);
  });

  await t.test("admin moderation endpoint is protected and updates review status", async () => {
    const denied = await api.request("/api/admin/reviews");
    assert.equal(denied.status, 401);
    const deniedUpdate = await api.request("/api/admin/reviews/1/status", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "approved" })
    });
    assert.equal(deniedUpdate.status, 401);
    const approved = await api.request("/api/admin/reviews/1/status", {
      method: "PATCH",
      headers: { "X-Test-Admin": "yes", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "approved" })
    });
    assert.equal(approved.status, 200);
    assert.equal(api.state.moderationStatus, "approved");
    const rejected = await api.request("/api/admin/reviews/1/status", {
      method: "PATCH",
      headers: { "X-Test-Admin": "yes", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "rejected" })
    });
    assert.equal(rejected.status, 200);
    assert.equal(api.state.moderationStatus, "rejected");
  });
});
