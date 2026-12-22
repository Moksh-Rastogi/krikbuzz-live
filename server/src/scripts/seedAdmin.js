const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const connectDB = require("../config/db");
const User = require("../models/User");

const seedAdmin = async () => {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminName = process.env.ADMIN_NAME?.trim() || "Admin";

  if (!adminEmail || !adminPassword) {
    console.error("ADMIN_EMAIL and ADMIN_PASSWORD must be set in environment variables.");
    process.exitCode = 1;
    return;
  }

  if (adminPassword.length < 6) {
    console.error("ADMIN_PASSWORD must be at least 6 characters long.");
    process.exitCode = 1;
    return;
  }

  const connected = await connectDB();
  if (!connected) {
    process.exitCode = 1;
    return;
  }

  try {
    const existingUser = await User.findOne({ email: adminEmail });

    if (existingUser) {
      if (existingUser.role === "admin") {
        console.log(`Admin account already exists for ${adminEmail}.`);
        return;
      }

      console.error(
        `Account already exists for ${adminEmail} with role "${existingUser.role}". Refusing to overwrite role.`
      );
      process.exitCode = 1;
      return;
    }

    await User.create({
      name: adminName,
      email: adminEmail,
      password: adminPassword,
      role: "admin",
    });

    console.log(`Admin account created successfully for ${adminEmail}.`);
  } catch (error) {
    console.error(`Failed to seed admin account: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
  }
};

seedAdmin();
