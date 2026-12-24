const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const healthRoutes = require("./routes/health.routes");
const authRoutes = require("./routes/authRoutes");
const matchRoutes = require("./routes/matchRoutes");
const { createCorsOriginValidator } = require("./utils/cors");

const app = express();

// Respect first reverse proxy hop (Render/Railway/etc.) so req.ip reflects real client IP.
app.set("trust proxy", 1);

app.use(
  cors({
    origin: createCorsOriginValidator(),
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/matches", matchRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found" });
});

app.use((err, _req, res, _next) => {
  const statusCode = err.statusCode || err.status || 500;
  if (statusCode >= 500) {
    console.error(err);
  }
  const message =
    err.type === "entity.parse.failed"
      ? "Invalid JSON payload"
      : statusCode >= 500
        ? "Internal Server Error"
        : err.message || "Request error";
  res.status(statusCode).json({
    error: message,
  });
});

module.exports = app;
