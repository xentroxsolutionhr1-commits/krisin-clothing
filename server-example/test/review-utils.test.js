const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanReviewText, validateReviewPayload } = require("../review-utils");

test("review payload accepts each integer star value and trims content", () => {
  for (let rating = 1; rating <= 5; rating += 1) {
    const result = validateReviewPayload({
      displayName: "  Sam  ",
      rating,
      title: "  Fits well  ",
      body: "  Comfortable\tfabric.  "
    });

    assert.deepEqual(result, {
      value: { displayName: "Sam", rating, title: "Fits well", body: "Comfortable fabric." }
    });
  }
});

test("review payload rejects invalid ratings and empty or oversized content", () => {
  const validName = { displayName: "Sam", rating: 5, title: "T", body: "B" };
  assert.match(validateReviewPayload({ ...validName, rating: 0 }).error, /rating/);
  assert.match(validateReviewPayload({ ...validName, rating: 2.5 }).error, /rating/);
  assert.match(validateReviewPayload({ ...validName, title: " " }).error, /title/);
  assert.match(validateReviewPayload({ ...validName, body: " " }).error, /Review must/);
  assert.match(validateReviewPayload({ ...validName, title: "x".repeat(121) }).error, /title/);
  assert.match(validateReviewPayload({ ...validName, body: "x".repeat(2001) }).error, /Review must/);
  assert.match(validateReviewPayload({ ...validName, rating: true }).error, /valid values/);
  assert.match(validateReviewPayload({ ...validName, title: {} }).error, /valid values/);
  assert.match(validateReviewPayload({ rating: 5, title: "T", body: "B" }).error, /valid values/);
  assert.match(validateReviewPayload({ ...validName, displayName: " " }).error, /[Dd]isplay name/);
  assert.match(validateReviewPayload({ ...validName, displayName: "x".repeat(81) }).error, /[Dd]isplay name/);
  assert.match(validateReviewPayload({ ...validName, displayName: 123 }).error, /valid values/);
});

test("review text removes control characters and normalizes whitespace", () => {
  assert.equal(cleanReviewText("hello\u0000\tworld"), "hello world");
});
