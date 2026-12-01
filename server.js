const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 5001;

// Allow the usual local Live Server origin to call the API on port 5001.
// The app served by this Express server remains same-origin.
app.use((req, res, next) => {
  const origin = req.get("Origin");
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):5500$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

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

// -------------------- START SERVER --------------------
app.listen(PORT, () => {
  console.log(`BugLens running on port ${PORT}`);
});
