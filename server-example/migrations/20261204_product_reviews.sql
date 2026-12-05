ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS review_claim_hash CHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS orders_review_claim_hash_unique
  ON orders (review_claim_hash)
  WHERE review_claim_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS product_reviews (
  id BIGSERIAL PRIMARY KEY,
  product_id VARCHAR NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  order_id VARCHAR REFERENCES orders(id) ON DELETE SET NULL,
  author_key CHAR(64) NOT NULL,
  customer_display_name VARCHAR(80) NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  purchased_size VARCHAR(32),
  purchased_color VARCHAR(64),
  verified_purchase BOOLEAN GENERATED ALWAYS AS (order_id IS NOT NULL) STORED,
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  moderated_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_purchase_unique
  ON product_reviews (order_id, product_id)
  WHERE order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_unverified_author_unique
  ON product_reviews (author_key, product_id)
  WHERE order_id IS NULL;

CREATE INDEX IF NOT EXISTS product_reviews_product_public_date
  ON product_reviews (product_id, created_at DESC)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS product_reviews_status_date
  ON product_reviews (status, created_at DESC);

CREATE TABLE IF NOT EXISTS product_review_helpful_votes (
  review_id BIGINT NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  actor_key CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (review_id, actor_key)
);

CREATE TABLE IF NOT EXISTS product_review_reports (
  id BIGSERIAL PRIMARY KEY,
  review_id BIGINT NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  actor_key CHAR(64) NOT NULL,
  reason VARCHAR(24) NOT NULL
    CHECK (reason IN ('inappropriate', 'fake', 'abusive', 'other')),
  details VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (review_id, actor_key)
);

CREATE INDEX IF NOT EXISTS product_review_reports_review_date
  ON product_review_reports (review_id, created_at DESC);
