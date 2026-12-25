const http = require("http");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const app = require("./app");
const connectDB = require("./config/db");
const { initDemoMatch } = require("./services/matchService");
const { scorePendingCompletedOvers } = require("./services/predictionService");
const { setChatBroadcastHandler } = require("./services/chatService");
const {
  setCommentaryBroadcastHandler,
} = require("./services/aiCommentaryService");
const {
  enqueueCommentaryJob,
  startCommentaryWorker,
  stopCommentaryWorker,
} = require("./services/commentaryQueueWorker");
const {
  startDemoSimulator,
  stopDemoSimulator,
  setBallBroadcastHandler,
  setCommentaryHandler,
} = require("./simulator/demoSimulator");
const {
  initSocketServer,
  broadcastBall,
  broadcastChatMessage,
  broadcastCommentary,
  closeSocketServer,
} = require("./realtime/socketServer");

const PORT = Number(process.env.PORT) || 5000;

const startServer = async () => {
  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);
  setChatBroadcastHandler(broadcastChatMessage);
  setCommentaryBroadcastHandler(broadcastCommentary);
  setCommentaryHandler(enqueueCommentaryJob);

  try {
    await connectDB();

    const demoMatch = await initDemoMatch();
    console.log(`Demo match ready: ${demoMatch._id} (${demoMatch.title})`);

    try {
      const recovery = await scorePendingCompletedOvers(demoMatch._id);
      if (recovery.totalScored > 0) {
        console.log(
          `Recovered ${recovery.totalScored} pending prediction(s) across ${recovery.checkedOvers} over(s)`
        );
      }
    } catch (recoveryError) {
      console.error(`Prediction recovery error: ${recoveryError.message}`);
    }

    const simResult = startDemoSimulator();
    if (simResult.started) {
      console.log(`Demo simulator started (interval: ${simResult.status.intervalMs}ms)`);
    }

    const workerResult = startCommentaryWorker();
    if (workerResult.started) {
      console.log(
        `Commentary queue worker started (poll: ${workerResult.status.pollIntervalMs}ms, maxRpm: ${workerResult.status.maxRpm})`
      );
    }
  } catch (error) {
    console.error(`Fatal startup error: ${error.message}`);
    stopDemoSimulator();
    stopCommentaryWorker();
    await closeSocketServer();
    process.exit(1);
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT} (Socket.IO path: /ws)`);
  });

  server.on("error", async (error) => {
    console.error(`Server error: ${error.message}`);
    stopDemoSimulator();
    stopCommentaryWorker();
    await closeSocketServer();
    process.exit(1);
  });

  const shutdown = async () => {
    stopDemoSimulator();
    stopCommentaryWorker();
    await closeSocketServer();
    server.close(() => process.exit(0));
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
};

startServer().catch((error) => {
  console.error(`Unhandled startup error: ${error.message}`);
  process.exit(1);
});