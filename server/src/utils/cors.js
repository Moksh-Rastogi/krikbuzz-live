const DEFAULT_CLIENT_URL = "http://localhost:3000";

const getAllowedOrigins = (rawEnv = process.env.CLIENT_URL) => {
  const source = typeof rawEnv === "string" && rawEnv.trim() ? rawEnv : DEFAULT_CLIENT_URL;
  return source
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
};

/**
 * Shared CORS origin validator for both Express REST and Socket.IO.
 * - Allows requests with no Origin header (e.g., curl, Postman, server-to-server).
 * - Allows exact matches against comma-separated CLIENT_URL entries (trimmed).
 * - Rejects unapproved origins without wildcard + credentials.
 */
const createCorsOriginValidator = (rawEnv) => (origin, callback) => {
  if (!origin) {
    return callback(null, true);
  }
  const allowedOrigins = getAllowedOrigins(rawEnv);
  if (allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  return callback(null, false);
};

module.exports = {
  DEFAULT_CLIENT_URL,
  getAllowedOrigins,
  createCorsOriginValidator,
};
