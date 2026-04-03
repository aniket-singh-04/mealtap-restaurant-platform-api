// import bcrypt from "bcryptjs";
// import crypto from 'crypto'


// // seed-admin.mjs
// import { MongoClient, ObjectId } from "mongodb";

// const MONGODB_URI = 'mongodb+srv://owner_aniket:rKmv2zQ3MGMGJhr4@restaurant-food-orderin.sjzazgu.mongodb.net/Restaurant-db?retryWrites=true&w=majority&appName=restaurant-food-ordering-app';
// const EMAIL = "aniketsingh.lab@gmail.com";
// const PASSWORD = "aniket@1234";

// async function sha256hex(input) {
//   return crypto.createHash("sha256").update(input).digest("hex");
// }

// async function main() {
//   const client = new MongoClient(MONGODB_URI, { useUnifiedTopology: true });
//   await client.connect();
//   const db = client.db();

//   // Admin
//   const adminId = new ObjectId();
//   const passwordHash = bcrypt.hashSync(PASSWORD, 10);

//   const adminDoc = {
//     _id: adminId,
//     email: EMAIL,
//     password: passwordHash,
//     role: "SUPER_ADMIN",
//     isActive: true,
//     lastLoginAt: null,
//     passwordChangedAt: new Date(),
//     createdAt: new Date(),
//     updatedAt: new Date(),
//   };

//   // Session
//   const sessionId = new ObjectId();
//   const jti = crypto.randomUUID();
//   const refreshTokenPlain = crypto.randomUUID() + "." + Date.now();
//   const refreshTokenHash = await sha256hex(refreshTokenPlain);
//   const userAgentHash = await sha256hex("seed-user-agent");
//   const ipHash = await sha256hex("::1");
//   const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000); // 1 year

//   const sessionDoc = {
//     _id: sessionId,
//     adminId,
//     refreshTokenHash,
//     jti,
//     userAgentHash,
//     ipHash,
//     expiresAt,
//     rotatedAt: null,
//     revokedAt: null,
//     createdAt: new Date(),
//     updatedAt: new Date(),
//   };

//   // Audit log
//   const auditDoc = {
//     _id: new ObjectId(),
//     adminId,
//     actionType: "LOGIN_SUCCESS",
//     targetType: "AUTH",
//     targetId: adminId.toHexString(),
//     status: "SUCCESS",
//     timestamp: new Date(),
//     metadata: { note: "Seeded platform owner" },
//     requestId: "seed-1",
//     ipHash,
//     createdAt: new Date(),
//     updatedAt: new Date(),
//   };

//   // Insert
//   await db.collection("admins").insertOne(adminDoc);
//   await db.collection("adminsessions").insertOne(sessionDoc);
//   await db.collection("adminactionlogs").insertOne(auditDoc);

//   console.log("Seed complete:");
//   console.log("  adminId:", adminId.toHexString());
//   console.log("  sessionId:", sessionId.toHexString());
//   console.log("  refreshTokenPlain (store securely):", refreshTokenPlain);
//   await client.close();
// }

// main().catch((err) => {
//   console.error(err);
//   process.exit(1);
// });








// for atlas

// seed-admin.mjs
import { MongoClient, ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import crypto from "crypto";

// 🔐 Use environment variables (VERY IMPORTANT)
const MONGODB_URI = 'mongodb+srv://owner_aniket:rKmv2zQ3MGMGJhr4@restaurant-food-orderin.sjzazgu.mongodb.net/Restaurant-db?retryWrites=true&w=majority&appName=restaurant-food-ordering-app';
const EMAIL = "aniketsingh.lab@gmail.com";
const PASSWORD = "aniket@1234";

if (!MONGODB_URI || !EMAIL || !PASSWORD) {
  console.error("❌ Missing environment variables");
  process.exit(1);
}

function sha256hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

async function main() {
  const client = new MongoClient(MONGODB_URI, {
    tls: true, // Atlas requires TLS
  });

  try {
    // ✅ Connect
    await client.connect();
    console.log("✅ Connected to MongoDB Atlas");

    const db = client.db("Restaurant-db"); // explicitly set DB

    // 🔐 Hash password
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    // 🧑 Admin
    const adminId = new ObjectId();

    const adminDoc = {
      _id: adminId,
      email: EMAIL,
      password: passwordHash,
      role: "SUPER_ADMIN",
      isActive: true,
      lastLoginAt: null,
      passwordChangedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // 🔑 Session
    const sessionId = new ObjectId();
    const jti = crypto.randomUUID();

    const refreshTokenPlain = `${crypto.randomUUID()}.${Date.now()}`;
    const refreshTokenHash = sha256hex(refreshTokenPlain);
    const userAgentHash = sha256hex("seed-script");
    const ipHash = sha256hex("127.0.0.1");

    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

    const sessionDoc = {
      _id: sessionId,
      adminId,
      refreshTokenHash,
      jti,
      userAgentHash,
      ipHash,
      expiresAt,
      rotatedAt: null,
      revokedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // 📜 Audit log
    const auditDoc = {
      _id: new ObjectId(),
      adminId,
      actionType: "LOGIN_SUCCESS",
      targetType: "AUTH",
      targetId: adminId.toHexString(),
      status: "SUCCESS",
      timestamp: new Date(),
      metadata: { note: "Seeded platform owner" },
      requestId: "seed-1",
      ipHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // 🚀 Insert (with safety: avoid duplicates)
    const existing = await db.collection("admins").findOne({ email: EMAIL });

    if (existing) {
      console.log("⚠️ Admin already exists:", EMAIL);
      return;
    }

    await db.collection("admins").insertOne(adminDoc);
    await db.collection("adminsessions").insertOne(sessionDoc);
    await db.collection("adminactionlogs").insertOne(auditDoc);

    console.log("\n🎉 Seed complete:");
    console.log("Admin ID:", adminId.toHexString());
    console.log("Session ID:", sessionId.toHexString());
    console.log("Refresh Token (store securely):", refreshTokenPlain);
  } catch (err) {
    console.error("❌ Error:", err.message);
  } finally {
    await client.close();
    console.log("🔌 Connection closed");
  }
}

main();
