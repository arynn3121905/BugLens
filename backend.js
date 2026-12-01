const express = require("express");
const crypto = require("node:crypto");
const path = require("node:path");
const { applicationDefault, cert, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const app = express();
const PORT = Number(process.env.PORT || 5001);
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
const ALLOWED_ORIGINS = new Set(
  (process.env.FRONTEND_ORIGINS || "http://localhost:5001,http://localhost:5500,http://127.0.0.1:5500")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const REVIEWER_EMAILS = new Set(
  (process.env.REVIEWER_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const VALID_SEVERITIES = new Set(["Critical", "High", "Medium", "Low"]);
const VALID_STATUSES = new Set([
  "Submitted",
  "Under review",
  "Validated",
  "In remediation",
  "Resolved",
  "Rejected",
]);

let auth = null;
let db = null;
try {
  const serviceAccountText = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!serviceAccountText && !credentialsPath && !process.env.GOOGLE_CLOUD_PROJECT) {
    throw new Error("Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.");
  }
  const credential = serviceAccountText ? cert(JSON.parse(serviceAccountText)) : applicationDefault();
  const firebaseApp = initializeApp({
    credential,
    ...(PROJECT_ID ? { projectId: PROJECT_ID } : {}),
  });
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
} catch (error) {
  console.error("Firebase Admin could not initialize:", error.message);
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.get("Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "6mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ success: true, service: "BugLens API", authenticationReady: Boolean(auth && db) });
});

async function requireFirebaseUser(req, res, next) {
  if (!auth || !db) {
    return res.status(503).json({ error: "Backend authentication is not configured." });
  }
  const match = /^Bearer\s+(.+)$/i.exec(req.get("Authorization") || "");
  if (!match) return res.status(401).json({ error: "Sign in is required." });
  try {
    const decoded = await auth.verifyIdToken(match[1]);
    const email = String(decoded.email || "").trim().toLowerCase();
    if (!decoded.email_verified || !email) {
      return res.status(403).json({ error: "Verify your email before using BugLens." });
    }
    req.user = {
      uid: decoded.uid,
      email,
      isReviewer: REVIEWER_EMAILS.has(email),
    };
    next();
  } catch (error) {
    console.warn("Firebase ID token rejected:", error.code || error.message);
    res.status(401).json({ error: "Your sign-in expired. Please sign in again." });
  }
}

function requireReviewer(req, res, next) {
  if (!req.user?.isReviewer) {
    return res.status(403).json({ error: "Reviewer access is required." });
  }
  next();
}

function cleanReport(snapshot) {
  return { id: snapshot.id, ...snapshot.data() };
}

app.get("/api/session", requireFirebaseUser, (req, res) => {
  res.json({ email: req.user.email, isReviewer: req.user.isReviewer });
});

app.get("/api/reports", requireFirebaseUser, async (req, res) => {
  try {
    const query = req.user.isReviewer
      ? db.collection("reports")
      : db.collection("reports").where("ownerUid", "==", req.user.uid);
    const result = await query.get();
    const reports = result.docs.map(cleanReport).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    res.json(reports);
  } catch (error) {
    console.error("GET reports failed:", error.message);
    res.status(500).json({ error: "Could not load reports." });
  }
});

app.post("/api/reports", requireFirebaseUser, async (req, res) => {
  const body = req.body || {};
  const title = String(body.title || "").trim();
  const description = String(body.description || "").trim();
  if (!title || title.length > 180 || !description || description.length > 12000) {
    return res.status(400).json({ error: "Enter a title (up to 180 characters) and description (up to 12,000 characters)." });
  }
  try {
    const id = `BL-${crypto.randomInt(100000, 1000000)}`;
    const now = new Date().toISOString();
    const report = {
      title,
      system: String(body.system || "Not specified").slice(0, 180),
      type: String(body.type || "Not specified").slice(0, 100),
      reporter: req.user.email,
      ownerUid: req.user.uid,
      anon: Boolean(body.anon),
      description,
      steps: String(body.steps || "").slice(0, 12000),
      impact: String(body.impact || "").slice(0, 12000),
      file: String(body.file || "").slice(0, 255),
      evidenceName: String(body.evidenceName || "").slice(0, 255),
      evidenceDataUrl: "",
      severity: null,
      finalSeverity: null,
      status: "Submitted",
      date: now,
      history: [{ s: "Submitted", d: now }],
      comments: [],
    };
    await db.collection("reports").doc(id).create(report);
    res.status(201).json({ id, ...report });
  } catch (error) {
    console.error("POST report failed:", error.message);
    res.status(500).json({ error: "Could not save the report." });
  }
});

app.patch("/api/reports/:id", requireFirebaseUser, requireReviewer, async (req, res) => {
  const ref = db.collection("reports").doc(String(req.params.id));
  const body = req.body || {};
  try {
    const snapshot = await ref.get();
    if (!snapshot.exists) return res.status(404).json({ error: "Report not found." });
    const report = cleanReport(snapshot);
    const updates = {};
    const now = new Date().toISOString();
    if (typeof body.severity === "string") {
      if (!VALID_SEVERITIES.has(body.severity)) return res.status(400).json({ error: "Invalid severity." });
      updates.severity = body.severity;
      updates.finalSeverity = body.severity;
    }
    if (typeof body.status === "string" && body.status.trim()) {
      if (!VALID_STATUSES.has(body.status)) return res.status(400).json({ error: "Invalid report status." });
      if (report.status !== body.status) {
        updates.status = body.status;
        updates.history = [...(report.history || []), { s: body.status, d: now }];
      }
    }
    if (typeof body.message === "string" && body.message.trim()) {
      const comments = report.comments || [];
      updates.comments = [...comments, { by: req.user.email, text: body.message.trim().slice(0, 4000), d: now }];
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: "No valid updates were supplied." });
    await ref.update(updates);
    res.json({ success: true, report: { ...report, ...updates } });
  } catch (error) {
    console.error("PATCH report failed:", error.message);
    res.status(500).json({ error: "Could not update the report." });
  }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found." }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.get(["/", "/index.html"], (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/BugLens.js", (_req, res) => res.sendFile(path.join(__dirname, "BugLens.js")));
app.get("/BugLens.css", (_req, res) => res.sendFile(path.join(__dirname, "BugLens.css")));
app.get("/firebase-config.js", (_req, res) => res.sendFile(path.join(__dirname, "firebase-config.js")));
app.use((_req, res) => res.status(404).send("Not found"));

app.listen(PORT, () => {
  console.log(`BugLens API listening on port ${PORT}`);
  if (!auth || !db) {
    console.warn("Add Firebase Admin credentials before using authenticated API routes.");
  }
});
