const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const app = require("./app");
const connectDB = require("./config/db");
const { initDemoMatch } = require("./services/matchService");
const { startDemoSimulator, stopDemoSimulator } = require("./simulator/demoSimulator");

const PORT = Number(process.env.PORT) || 5000;

const startServer = async () => {
  const connected = await connectDB();

  if (connected) {
    try {
      const demoMatch = await initDemoMatch();
      console.log(`Demo match ready: ${demoMatch._id} (${demoMatch.title})`);
      const simResult = startDemoSimulator();
      if (simResult.started) {
        console.log(`Demo simulator started (interval: ${simResult.status.intervalMs}ms)`);
      }
    } catch (error) {
      console.error(`Failed to initialize demo match: ${error.message}`);
    }
  }

  const server = app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });

  server.on("error", (error) => {
    console.error(`Server error: ${error.message}`);
    stopDemoSimulator();
  });

  const shutdown = () => {
    stopDemoSimulator();
    server.close(() => process.exit(0));
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
};

startServer();
