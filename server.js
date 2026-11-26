const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 5001;

app.use(express.json({ limit: "20mb" }));

// -------------------- STATIC FRONTEND --------------------
app.use(express.static(__dirname));

// -------------------- FILE STORAGE --------------------
const REPORTS_FILE = path.join(__dirname, "reports.json");

function readReports() {
  try {
    if (!fs.existsSync(REPORTS_FILE)) {
      fs.writeFileSync(REPORTS_FILE, "[]");
    }

    const data = fs.readFileSync(REPORTS_FILE, "utf8");
    return data.trim() ? JSON.parse(data) : [];
  } catch (error) {
    console.error("Error reading reports:", error);
    throw error;
  }
}

function writeReports(reports) {
  fs.writeFileSync(REPORTS_FILE, JSON.stringify(reports, null, 2));
}

function normalizeEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

// -------------------- HEALTH CHECK --------------------
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "BugLens backend is running!",
  });
});

// -------------------- GET REPORTS --------------------
app.get("/api/reports", (req, res) => {
  try {
    res.json(readReports());
  } catch (error) {
    res.status(500).json({ error: "Failed to load reports." });
  }
});

// -------------------- SUBMIT REPORT --------------------
app.post("/api/reports", (req, res) => {
  try {
    const body = req.body || {};

    if (!body.title || !body.description) {
      return res.status(400).json({
        error: "Title and description are required.",
      });
    }

    const reports = readReports();

    const newReport = {
      id: `BL-${crypto.randomInt(1000, 10000)}`,
      title: String(body.title).trim(),
      system: body.system || body.area || "Not specified",
      type: body.type || body.category || "Not specified",
      reporter: normalizeEmail(body.reporter),
      anon: Boolean(body.anon),
      description: String(body.description).trim(),
      steps: body.steps || "",
      impact: body.impact || "",
      file: body.file || "",
      evidenceName: body.evidenceName || "",
      evidenceDataUrl: body.evidenceDataUrl || "",
      severity: body.severity || null,
      finalSeverity: body.finalSeverity || null,
      status: body.status || "Submitted",
      date: new Date().toISOString(),
      history: [
        {
          s: "Submitted",
          d: new Date().toISOString(),
        },
      ],
      comments: [],
    };

    reports.unshift(newReport);
    writeReports(reports);

    res.status(201).json(newReport);
  } catch (error) {
    console.error("POST report error:", error);
    res.status(500).json({ error: "Failed to save report." });
  }
});

// -------------------- UPDATE REPORT --------------------
app.patch("/api/reports/:id", (req, res) => {
  try {
    const reports = readReports();
    const index = reports.findIndex(
      (report) => String(report.id) === String(req.params.id),
    );

    if (index === -1) {
      return res.status(404).json({ error: "Report not found." });
    }

    const report = reports[index];
    const body = req.body || {};

    if (typeof body.severity === "string") {
      report.severity = body.severity;
      report.finalSeverity = body.severity;
    }

    if (typeof body.status === "string" && body.status.trim()) {
      if (report.status !== body.status) {
        report.status = body.status;

        report.history = Array.isArray(report.history) ? report.history : [];

        report.history.push({
          s: body.status,
          d: new Date().toISOString(),
        });
      }
    }

    if (typeof body.message === "string" && body.message.trim()) {
      report.comments = Array.isArray(report.comments) ? report.comments : [];

      report.comments.push({
        by: "Review team",
        text: body.message.trim(),
        d: new Date().toISOString(),
      });
    }

    reports[index] = report;
    writeReports(reports);

    res.json({ success: true, report });
  } catch (error) {
    console.error("PATCH report error:", error);
    res.status(500).json({ error: "Failed to update report." });
  }
});

// -------------------- LOGIN VERIFICATION --------------------
const verificationCodes = new Map();
const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

app.post("/api/auth/send-code", (req, res) => {
  const email = normalizeEmail(req.body?.email);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      success: false,
      error: "Enter a valid email address.",
    });
  }

  const code = String(crypto.randomInt(100000, 1000000));

  verificationCodes.set(email, {
    code,
    expiresAt: Date.now() + CODE_TTL_MS,
    attempts: 0,
  });

  // DEMO ONLY: Code is printed in terminal and returned to frontend.
  console.log(`[DEMO AUTH] ${email} -> ${code}`);

  res.json({
    success: true,
    code,
    message: "Demo verification code generated.",
  });
});

app.post("/api/auth/verify", (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const submittedCode = String(req.body?.code || "").trim();
  const record = verificationCodes.get(email);

  if (!record) {
    return res.status(400).json({
      success: false,
      error: "No code found. Request a new code.",
    });
  }

  if (Date.now() > record.expiresAt) {
    verificationCodes.delete(email);
    return res.status(400).json({
      success: false,
      error: "Code expired. Request a new code.",
    });
  }

  if (record.attempts >= MAX_ATTEMPTS) {
    verificationCodes.delete(email);
    return res.status(429).json({
      success: false,
      error: "Too many wrong attempts. Request a new code.",
    });
  }

  const expected = Buffer.from(record.code);
  const submitted = Buffer.from(submittedCode);

  const isMatch =
    expected.length === submitted.length &&
    crypto.timingSafeEqual(expected, submitted);

  if (!isMatch) {
    record.attempts++;

    return res.status(401).json({
      success: false,
      error: `Incorrect code. ${MAX_ATTEMPTS - record.attempts} attempts left.`,
    });
  }

  verificationCodes.delete(email);

  const role = email === "admin@company.internal" ? "admin" : "reporter";

  res.json({
    success: true,
    user: { email, role },
  });
});

// -------------------- START SERVER --------------------
app.listen(PORT, () => {
  console.log(`BugLens running on port ${PORT}`);
});
