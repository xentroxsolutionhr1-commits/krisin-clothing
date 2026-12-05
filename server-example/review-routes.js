const crypto = require("crypto");
const { cleanReviewText, validateReviewPayload } = require("./review-utils");

function registerReviewRoutes(app, { pool, jwt, jwtSecret, requireAdminAuth }) {
  function identityKey(email) {
    return crypto.createHmac("sha256", jwtSecret)
      .update(String(email).trim().toLowerCase())
      .digest("hex");
  }

  function guestIdentityKey(token) {
    return crypto.createHmac("sha256", jwtSecret)
      .update("product-review-guest:")
      .update(token)
      .digest("hex");
  }

  function isValidGuestKey(token) {
    return typeof token === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(token) &&
      Buffer.from(token, "base64url").toString("base64url") === token;
  }

  function validClaimToken(token) {
    return /^[A-Za-z0-9_-]{43,128}$/.test(token);
  }

  async function findClaimant(claimToken) {
    const claimHash = crypto.createHash("sha256").update(claimToken).digest("hex");
    const result = await pool.query(
      `SELECT customer_email FROM orders
       WHERE review_claim_hash = $1
         AND LOWER(COALESCE(payment_status, '')) = 'paid'
         AND razorpay_payment_id IS NOT NULL
       LIMIT 1`,
      [claimHash]
    );
    return result.rows[0] || null;
  }

  async function optionalCustomer(req, res) {
    const header = req.headers.authorization;
    if (!header) return null;
    if (!header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Customer session is invalid." });
      return false;
    }

    try {
      const decoded = jwt.verify(header.slice(7), jwtSecret);
      if (!decoded || !decoded.userId) {
        res.status(401).json({ error: "Customer session is invalid." });
        return false;
      }
      const result = await pool.query(
        "SELECT id, name, email, status FROM customers WHERE id = $1",
        [decoded.userId]
      );
      const customer = result.rows[0];
      if (!customer || customer.status === "disabled") {
        res.status(401).json({ error: "Customer session is invalid." });
        return false;
      }
      return customer;
    } catch (err) {
      if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
        res.status(401).json({ error: "Customer session expired. Please sign in again." });
        return false;
      }
      throw err;
    }
  }

  function parseItems(order) {
    if (Array.isArray(order.items)) return order.items;
    if (typeof order.items !== "string") return [];
    try {
      const parsed = JSON.parse(order.items);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function findProductItem(order, productId) {
    return parseItems(order).find(item =>
      item && String(item.productId || item.id || "") === String(productId)
    ) || null;
  }

  function parseReviewId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function getVariant(item, key, customKey) {
    const details = item.custom_details && typeof item.custom_details === "object"
      ? item.custom_details
      : {};
    const value = item[key] || item[customKey] || details[key];
    if (value == null) return null;
    const cleaned = cleanReviewText(value);
    return cleaned ? cleaned.slice(0, key === "size" ? 32 : 64) : null;
  }

  async function findPurchase({ claimToken, productId }) {
    const paidFilter = `LOWER(COALESCE(payment_status, '')) = 'paid'
      AND razorpay_payment_id IS NOT NULL`;

    if (claimToken) {
      const claimHash = crypto.createHash("sha256").update(claimToken).digest("hex");
      const result = await pool.query(
        `SELECT id, customer_email, customer_name, items
         FROM orders
         WHERE review_claim_hash = $1 AND ${paidFilter}
         LIMIT 1`,
        [claimHash]
      );
      const order = result.rows[0];
      if (!order) return { invalidClaim: true };
      const item = findProductItem(order, productId);
      return item ? { order, item } : { invalidClaim: true };
    }

    return null;
  }

  async function resolveActor(req, res) {
    const customer = await optionalCustomer(req, res);
    if (customer === false) return null;
    const claimToken = req.get("X-Review-Claim") || "";
    const guestKey = req.get("X-Review-Guest-Key") || "";
    if (guestKey && !isValidGuestKey(guestKey)) {
      res.status(401).json({ error: "Anonymous review identity is invalid." });
      return null;
    }
    let claimant = null;
    if (claimToken) {
      if (!validClaimToken(claimToken)) {
        res.status(403).json({ error: "This purchase review claim is invalid or unavailable." });
        return null;
      }
      claimant = await findClaimant(claimToken);
      if (!claimant) {
        res.status(403).json({ error: "This purchase review claim is invalid or unavailable." });
        return null;
      }
    }
    if (customer) return { key: identityKey(customer.email) };
    if (guestKey) return { key: guestIdentityKey(guestKey) };
    if (claimant) return { key: identityKey(claimant.customer_email) };
    res.status(401).json({ error: "A valid anonymous review identity is required." });
    return null;
  }

  app.get("/api/products/:id/reviews", async (req, res) => {
    try {
      const productId = String(req.params.id || "").trim();
      if (!productId || productId.length > 128) {
        return res.status(400).json({ error: "A valid product ID is required." });
      }
      const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
      const limit = Math.max(1, Math.min(20, Number.parseInt(req.query.limit, 10) || 10));
      const offset = (page - 1) * limit;
      const summaryResult = await pool.query(
        `SELECT COUNT(*)::int AS review_count,
                COALESCE(ROUND(AVG(rating)::numeric, 1), 0) AS average_rating,
                COUNT(*) FILTER (WHERE rating = 5)::int AS five_star,
                COUNT(*) FILTER (WHERE rating = 4)::int AS four_star,
                COUNT(*) FILTER (WHERE rating = 3)::int AS three_star,
                COUNT(*) FILTER (WHERE rating = 2)::int AS two_star,
                COUNT(*) FILTER (WHERE rating = 1)::int AS one_star
         FROM product_reviews
         WHERE product_id = $1 AND status = 'approved'`,
        [productId]
      );
      const summary = summaryResult.rows[0];
      const listResult = await pool.query(
        `SELECT r.id, r.customer_display_name, r.rating, r.title, r.body,
                r.purchased_size, r.purchased_color, r.verified_purchase, r.created_at,
                (SELECT COUNT(*)::int FROM product_review_helpful_votes v
                 WHERE v.review_id = r.id) AS helpful_count
         FROM product_reviews r
         WHERE r.product_id = $1 AND r.status = 'approved'
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT $2 OFFSET $3`,
        [productId, limit, offset]
      );
      const reviewCount = Number(summary.review_count);
      res.json({
        averageRating: Number(summary.average_rating),
        reviewCount,
        ratingDistribution: {
          5: Number(summary.five_star),
          4: Number(summary.four_star),
          3: Number(summary.three_star),
          2: Number(summary.two_star),
          1: Number(summary.one_star)
        },
        page,
        hasMore: offset + listResult.rows.length < reviewCount,
        reviews: listResult.rows
      });
    } catch (err) {
      console.error("Fetch product reviews error:", err);
      res.status(500).json({ error: "Could not load product reviews." });
    }
  });

  app.post("/api/reviews", async (req, res) => {
    try {
      const validated = validateReviewPayload(req.body);
      if (validated.error) return res.status(400).json({ error: validated.error });
      const rawProductId = req.body.productId || req.body.product_id || req.body.product;
      if ((typeof rawProductId !== "string" && typeof rawProductId !== "number") ||
        !String(rawProductId).trim() || String(rawProductId).length > 128) {
        return res.status(400).json({ error: "A valid product ID is required." });
      }
      const productId = String(rawProductId).trim();
      const productResult = await pool.query(
        "SELECT id FROM products WHERE id = $1 LIMIT 1",
        [productId]
      );
      if (!productResult.rows[0]) return res.status(404).json({ error: "Product not found." });

      const customer = await optionalCustomer(req, res);
      if (customer === false) return;
      const claimToken = req.get("X-Review-Claim") || "";
      const guestKey = req.get("X-Review-Guest-Key") || "";
      if (guestKey && !isValidGuestKey(guestKey)) {
        return res.status(401).json({ error: "Anonymous review identity is invalid." });
      }
      if (claimToken && !validClaimToken(claimToken)) {
        return res.status(403).json({ error: "This purchase review claim is invalid or unavailable." });
      }
      if (!customer && !guestKey && !claimToken) {
        return res.status(401).json({ error: "A valid anonymous review identity is required." });
      }
      const purchase = claimToken ? await findPurchase({ claimToken, productId }) : null;
      if (purchase && purchase.invalidClaim) {
        return res.status(403).json({ error: "This purchase cannot be verified for this product." });
      }
      const order = purchase && purchase.order;
      const item = purchase && purchase.item;
      const authorKey = customer
        ? identityKey(customer.email)
        : guestKey
          ? guestIdentityKey(guestKey)
          : identityKey(order.customer_email);
      const displayName = customer
        ? cleanReviewText(customer.name).slice(0, 80) || validated.value.displayName
        : order
          ? cleanReviewText(order.customer_name || "").slice(0, 80) || validated.value.displayName
          : validated.value.displayName;
      const result = await pool.query(
        `INSERT INTO product_reviews (
           product_id, customer_id, order_id, author_key, customer_display_name,
           rating, title, body, purchased_size, purchased_color, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending')
         RETURNING id, status, verified_purchase`,
        [
          productId,
          customer && (!order ||
            String(order.customer_email).toLowerCase() === String(customer.email).toLowerCase())
            ? customer.id
            : null,
          order ? order.id : null,
          authorKey,
          displayName,
          validated.value.rating,
          validated.value.title,
          validated.value.body,
          item ? getVariant(item, "size", "size") : null,
          item ? getVariant(item, "color", "colour") : null
        ]
      );
      res.status(201).json({
        message: "Review submitted for moderation.",
        reviewId: result.rows[0].id,
        status: result.rows[0].status,
        verifiedPurchase: result.rows[0].verified_purchase
      });
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({ error: "You have already reviewed this product purchase." });
      }
      if (err.code === "23503") {
        return res.status(400).json({ error: "The selected product or purchase is no longer available." });
      }
      console.error("Submit product review error:", err);
      res.status(500).json({ error: "Could not submit your review." });
    }
  });

  app.post("/api/reviews/:id/helpful", async (req, res) => {
    try {
      const reviewId = parseReviewId(req.params.id);
      if (!reviewId) return res.status(400).json({ error: "A valid review ID is required." });
      const actor = await resolveActor(req, res);
      if (!actor) return;
      const result = await pool.query(
        `INSERT INTO product_review_helpful_votes (review_id, actor_key)
         SELECT id, $2 FROM product_reviews WHERE id = $1 AND status = 'approved'
         RETURNING review_id`,
        [reviewId, actor.key]
      );
      if (!result.rows.length) return res.status(404).json({ error: "Review not found." });
      res.status(201).json({ message: "Thank you for your feedback." });
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({ error: "You have already marked this review helpful." });
      }
      console.error("Record helpful review vote error:", err);
      res.status(500).json({ error: "Could not record your vote." });
    }
  });

  app.post("/api/reviews/:id/reports", async (req, res) => {
    try {
      const reviewId = parseReviewId(req.params.id);
      if (!reviewId) return res.status(400).json({ error: "A valid review ID is required." });
      const reasons = ["inappropriate", "fake", "abusive", "other"];
      const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
      const rawDetails = req.body?.details === undefined ? "" : req.body.details;
      if (typeof rawDetails !== "string") {
        return res.status(400).json({ error: "Report details must be text." });
      }
      const details = cleanReviewText(rawDetails);
      if (!reasons.includes(reason) || details.length > 500) {
        return res.status(400).json({ error: "Choose a report reason and keep details under 500 characters." });
      }
      const actor = await resolveActor(req, res);
      if (!actor) return;
      const result = await pool.query(
        `INSERT INTO product_review_reports (review_id, actor_key, reason, details)
         SELECT id, $2, $3, NULLIF($4, '')
         FROM product_reviews WHERE id = $1 AND status = 'approved'
         RETURNING id`,
        [reviewId, actor.key, reason, details]
      );
      if (!result.rows.length) return res.status(404).json({ error: "Review not found." });
      res.status(201).json({ message: "Report sent to our moderation team." });
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({ error: "You have already reported this review." });
      }
      console.error("Report product review error:", err);
      res.status(500).json({ error: "Could not submit your report." });
    }
  });

  app.get("/api/admin/reviews", requireAdminAuth, async (req, res) => {
    try {
      const statuses = ["all", "pending", "approved", "rejected", "removed"];
      const status = String(req.query.status || "all");
      if (!statuses.includes(status)) {
        return res.status(400).json({ error: "Invalid review moderation status." });
      }
      const reportedOnly = req.query.reported === "true";
      const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
      const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 20));
      const result = await pool.query(
        `SELECT r.id, r.product_id, p.name AS product_name, r.customer_display_name,
                r.rating, r.title, r.body, r.purchased_size, r.purchased_color,
                r.verified_purchase, r.status, r.created_at, r.moderated_at,
                COALESCE(report_data.report_count, 0)::int AS report_count,
                COALESCE(report_data.reports, '[]'::json) AS reports,
                COUNT(*) OVER()::int AS total_count
         FROM product_reviews r
         LEFT JOIN products p ON p.id = r.product_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS report_count,
                  JSON_AGG(JSON_BUILD_OBJECT(
                    'reason', rr.reason,
                    'details', rr.details,
                    'createdAt', rr.created_at
                  ) ORDER BY rr.created_at DESC) AS reports
           FROM product_review_reports rr
           WHERE rr.review_id = r.id
         ) report_data ON TRUE
         WHERE ($1 = 'all' OR r.status = $1)
           AND ($2::boolean = FALSE OR COALESCE(report_data.report_count, 0) > 0)
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT $3 OFFSET $4`,
        [status, reportedOnly, limit, (page - 1) * limit]
      );
      res.json({
        reviews: result.rows,
        total: result.rows.length ? Number(result.rows[0].total_count) : 0,
        page,
        limit
      });
    } catch (err) {
      console.error("Fetch admin product reviews error:", err);
      res.status(500).json({ error: "Could not load reviews for moderation." });
    }
  });

  app.patch("/api/admin/reviews/:id/status", requireAdminAuth, async (req, res) => {
    try {
      const reviewId = parseReviewId(req.params.id);
      const status = req.body && req.body.status;
      if (!reviewId || !["approved", "rejected", "removed"].includes(status)) {
        return res.status(400).json({ error: "A valid review ID and moderation status are required." });
      }
      const result = await pool.query(
        `UPDATE product_reviews
         SET status = $2, moderated_at = NOW()
         WHERE id = $1
         RETURNING id, status, moderated_at`,
        [reviewId, status]
      );
      if (!result.rows.length) return res.status(404).json({ error: "Review not found." });
      res.json({ review: result.rows[0] });
    } catch (err) {
      console.error("Moderate product review error:", err);
      res.status(500).json({ error: "Could not update review moderation status." });
    }
  });
}

module.exports = registerReviewRoutes;
