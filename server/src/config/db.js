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

  if (!mongoUri || !mongoUri.trim()) {
    throw new Error("MONGO_URI is not set in environment variables.");
  }

  try {
    return await connectWithUri(mongoUri.trim());
  } catch (error) {
    if (mongoUri.trim().startsWith("mongodb+srv://") && isSrvDnsError(error)) {
      try {
        dns.setServers(["8.8.8.8", "1.1.1.1"]);
        return await connectWithUri(mongoUri.trim());
      } catch (retryError) {
        console.error(`MongoDB connection failed after DNS retry: ${retryError.message}`);
        throw retryError;
      }
    }

    console.error(`MongoDB connection failed: ${error.message}`);
    throw error;
  }
};

mongoose.connection.on("error", (error) => {
  if (hasConnected) {
    console.error(`MongoDB runtime error: ${error.message}`);
  }
});

module.exports = connectDB;
