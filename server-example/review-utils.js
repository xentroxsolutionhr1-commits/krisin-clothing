function cleanReviewText(value) {
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validateReviewPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { error: "Review details are required." };
  }

  const rawRating = payload.rating;
  const rawBody = payload.body === undefined ? payload.description : payload.body;
  if ((typeof rawRating !== "number" &&
    !(typeof rawRating === "string" && /^\d+$/.test(rawRating))) ||
    typeof payload.displayName !== "string" ||
    typeof payload.title !== "string" || typeof rawBody !== "string") {
    return { error: "Display name, rating, title, and review text must be valid values." };
  }

  const rating = Number(rawRating);
  const displayName = cleanReviewText(payload.displayName);
  const title = cleanReviewText(payload.title);
  const body = cleanReviewText(rawBody);

  if (!displayName || displayName.length > 80) {
    return { error: "Display name must be between 1 and 80 characters." };
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { error: "Choose a rating from 1 to 5 stars." };
  }
  if (!title || title.length > 120) {
    return { error: "Review title must be between 1 and 120 characters." };
  }
  if (!body || body.length > 2000) {
    return { error: "Review must be between 1 and 2000 characters." };
  }

  return { value: { displayName, rating, title, body } };
}

module.exports = { cleanReviewText, validateReviewPayload };
