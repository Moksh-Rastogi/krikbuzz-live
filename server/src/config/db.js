const dns = require("dns");
const mongoose = require("mongoose");

let hasConnected = false;

const isSrvDnsError = (error) => {
  const message = error?.message || "";
  return message.includes("querySrv") && (error?.code === "ECONNREFUSED" || error?.code === "ETIMEOUT" || message.includes("ECONNREFUSED"));
};

const connectWithUri = async (mongoUri) => {
  const conn = await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 10000,
  });
  hasConnected = true;
  console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  return true;
};

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri) {
    console.warn("MONGO_URI is not set in environment variables. Skipping MongoDB connection.");
    return false;
  }

  try {
    return await connectWithUri(mongoUri);
  } catch (error) {
    if (mongoUri.startsWith("mongodb+srv://") && isSrvDnsError(error)) {
      try {
        dns.setServers(["8.8.8.8", "1.1.1.1"]);
        return await connectWithUri(mongoUri);
      } catch (retryError) {
        console.error(`MongoDB connection failed: ${retryError.message}`);
        return false;
      }
    }

    console.error(`MongoDB connection failed: ${error.message}`);
    return false;
  }
};

mongoose.connection.on("error", (error) => {
  if (hasConnected) {
    console.error(`MongoDB runtime error: ${error.message}`);
  }
});

module.exports = connectDB;
