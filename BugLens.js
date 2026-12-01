/* BugLens – frontend logic (no backend yet; data is kept in localStorage)
   Roles: reporter (researcher) and admin (review team), as in the project PRD. */
const POINTS = { Critical: 500, High: 300, Medium: 150, Low: 50 };
const SEVS = Object.keys(POINTS);
const STATUSES = [
  "Submitted",
  "Under review",
  "Validated",
  "In remediation",
  "Resolved",
  "Rejected",
];
const DONE = ["Resolved", "Rejected"];
const ALLOWED_DOMAIN = ""; // e.g. "company.com" to accept only work emails
const KEY = "buglens:reports:v4";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const fmt = (d) =>
  new Date(d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s = "") =>
  String(s ?? "")
    .toLowerCase()
    .replace(/\s+/g, "-");
const nameOf = (e) =>
  e
    .split("@")[0]
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

/* ---------- sample data ---------- */
const R = (
  id,
  title,
  system,
  type,
  severity,
  finalSeverity,
  status,
  reporter,
  description,
  steps,
  impact,
  hist,
  comments = [],
) => ({
  id,
  title,
  system,
  type,
  severity: null,
  finalSeverity,
  status,
  reporter,
  anon: false,
  description,
  steps,
  impact,
  date: hist[0][1],
  history: hist.map(([s, d]) => ({ s, d })),
  comments: comments.map(([text, d]) => ({ by: "Review team", text, d })),
});
const A = "aryan.navik@company.internal",
  N = "nishanth.gouda@company.internal",
  P = "prarthana.daya@company.internal";
const SEED = [
  R(
    "BL-1006",
    "Debug endpoint exposes environment variables",
    "Internal tools",
    "Sensitive data exposure",
    "High",
    null,
    "Submitted",
    N,
    "The /debug/env page is reachable without login and prints server settings.",
    "Open /debug/env in a private window.",
    "Keys and database details can be read by anyone on the network.",
    [["Submitted", "2026-11-14"]],
  ),
  R(
    "BL-1003",
    "Password reset token never expires",
    "Customer web app",
    "Authentication flaw",
    "High",
    null,
    "Under review",
    P,
    "Reset links keep working after the user has already changed the password.",
    "Request a reset, wait 48 hours, then use the link.",
    "An old email can be used to take over an account.",
    [
      ["Submitted", "2026-10-29"],
      ["Under review", "2026-11-02"],
    ],
  ),
  R(
    "BL-1002",
    "Stored XSS in support ticket comments",
    "Admin dashboard",
    "Cross-site scripting (XSS)",
    "Medium",
    "Medium",
    "In remediation",
    N,
    "Comment text is shown without being cleaned.",
    "Post <img src=x onerror=alert(1)> in a ticket comment.",
    "Script runs in an admin's session.",
    [
      ["Submitted", "2026-10-14"],
      ["Under review", "2026-10-15"],
      ["Validated", "2026-10-18"],
      ["In remediation", "2026-10-20"],
    ],
    [["Confirmed. The owning team is adding output encoding.", "2026-10-18"]],
  ),
  R(
    "BL-1001",
    "SQL injection in /invoices endpoint",
    "Payments API",
    "SQL injection",
    "High",
    "High",
    "Resolved",
    A,
    "The id parameter is added straight into the SQL query.",
    "Open /invoices?id=1' OR '1'='1 as any logged-in user.",
    "Any user can read every invoice.",
    [
      ["Submitted", "2026-10-02"],
      ["Under review", "2026-10-03"],
      ["Validated", "2026-10-05"],
      ["In remediation", "2026-10-07"],
      ["Resolved", "2026-10-12"],
    ],
    [["Fixed with parameterised queries. Thank you.", "2026-10-12"]],
  ),
  R(
    "BL-1004",
    "Missing rate limit on login",
    "Mobile app",
    "Authentication flaw",
    "Low",
    "Low",
    "Resolved",
    P,
    "The login API accepts unlimited attempts.",
    "Send 500 login attempts in one minute.",
    "Password guessing is possible.",
    [
      ["Submitted", "2026-09-21"],
      ["Under review", "2026-09-22"],
      ["Validated", "2026-09-24"],
      ["Resolved", "2026-10-01"],
    ],
  ),
  R(
    "BL-1005",
    "S3 bucket listing is public",
    "Infrastructure",
    "Misconfiguration",
    "Critical",
    "Critical",
    "Resolved",
    A,
    "The storage bucket allows anyone to list and download files.",
    "Browse the bucket URL without credentials.",
    "Backups can be downloaded by anyone.",
    [
      ["Submitted", "2026-09-05"],
      ["Under review", "2026-09-05"],
      ["Validated", "2026-09-06"],
      ["In remediation", "2026-09-06"],
      ["Resolved", "2026-09-08"],
    ],
    [["Bucket locked down. Great catch.", "2026-09-08"]],
  ),
];
let reports = [];
// Live Server commonly hosts the page on :5500 while Express listens on :5001.
// Point API calls at Express in that setup; when Express serves the page, stay
// same-origin so no CORS request is needed.
const API_URL =
  window.BUGLENS_FIREBASE_CONFIG?.apiBaseUrl ||
  (window.location.port === "5500"
    ? `${window.location.protocol}//${window.location.hostname}:5001`
    : "");
const apiUrl = (path) => `${API_URL}${path}`;
async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const idToken = await firebaseAuth?.currentUser?.getIdToken();
  if (idToken) headers.set("Authorization", `Bearer ${idToken}`);
  return fetch(apiUrl(path), { ...options, headers });
}
// Ask our backend server for the list of reports
async function loadReportsFromBackend() {
  try {
    const response = await apiFetch("/api/reports");
    if (response.ok) {
      reports = await response.json();
      renderStats();
      renderDash();
    } else {
      const data = await response.json().catch(() => ({}));
      if (response.status !== 401) toast(data.error || "Could not load reports.");
    }
  } catch (err) {
    console.error("Could not connect to BugLens API:", err);
    toast("Could not reach the BugLens API. Check the backend URL and that it is running.");
  }
}

function load() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(r) && r.length) return r;
  } catch (e) {}
  return SEED.slice();
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(reports));
    return true;
  } catch (e) {}
  return false;
}
const sevOf = (r) => r.finalSeverity || "Not rated"; // reporters no longer pick a severity; the review team sets it
const pointsOf = (r) => (r.status === "Resolved" ? POINTS[sevOf(r)] || 0 : 0);

/* ---------- Firebase email-link authentication ---------- */
const FIREBASE_VERSION = "13.3.0";
const EMAIL_LINK_KEY = "buglens:firebase-email";
let user = "",
  next = "dashboard",
  reviewerMode = false,
  firebaseAuth = null;
const firebaseConfig = window.BUGLENS_FIREBASE_CONFIG || {};
const firebaseConfigured = ["apiKey", "authDomain", "projectId", "appId"].every(
  (key) =>
    typeof firebaseConfig[key] === "string" &&
    firebaseConfig[key].length > 0 &&
    !firebaseConfig[key].startsWith("REPLACE_"),
);
const firebaseReady = (async () => {
  if (!firebaseConfigured) return null;
  try {
    const [appModule, authModule] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
    ]);
    const app = appModule.initializeApp(firebaseConfig);
    firebaseAuth = authModule.getAuth(app);
    await authModule.setPersistence(
      firebaseAuth,
      authModule.browserLocalPersistence,
    );
    authModule.onAuthStateChanged(firebaseAuth, async (firebaseUser) => {
      user = firebaseUser?.email?.toLowerCase() || "";
      reviewerMode = false;
      route();
      if (!firebaseUser) return;
      try {
        const response = await apiFetch("/api/session");
        if (!response.ok) throw new Error((await response.json()).error || "Could not load account role.");
        const session = await response.json();
        reviewerMode = Boolean(session.isReviewer);
        await loadReportsFromBackend();
        route();
      } catch (error) {
        console.error("Could not load BugLens account:", error);
        toast(error.message || "Could not connect to the BugLens backend.");
      }
    });

    if (authModule.isSignInWithEmailLink(firebaseAuth, location.href)) {
      const email = localStorage.getItem(EMAIL_LINK_KEY);
      if (email) {
        await authModule.signInWithEmailLink(firebaseAuth, email, location.href);
        localStorage.removeItem(EMAIL_LINK_KEY);
        history.replaceState(null, "", `${location.pathname}#dashboard`);
        route();
      } else {
        emailForm.hidden = false;
        codeForm.hidden = false;
        $("#codeHint").textContent = "This link was opened in a different browser or device. Enter the same email address below to finish signing in.";
        $("#emailForm button[type='submit']").textContent = "Continue sign-in";
      }
    }
    return authModule;
  } catch (error) {
    console.error("Firebase authentication setup failed:", error);
    const message =
      error?.code === "auth/unauthorized-continue-uri"
        ? "Add this site’s domain to Firebase Authentication → Settings → Authorized domains."
        : error?.message || "Could not initialize Firebase Authentication.";
    setTimeout(() => setErr(emailForm, message), 0);
    return null;
  }
})();
const isAdmin = () => reviewerMode;
const mail = (r) =>
  "mailto:security@company.internal?subject=" +
  encodeURIComponent(`[BugLens ${r.id}] ${r.title}`) +
  "&body=" +
  encodeURIComponent(
    `Reporter: ${r.reporter}\nArea: ${r.system}\nCategory: ${r.type}\nSeverity: ${sevOf(r)}\n\nDescription:\n${r.description}\n\nSteps:\n${r.steps}\n\nImpact:\n${r.impact}`,
  );

/* ---------- router ---------- */
function route() {
  let name = (location.hash || "#home").slice(1);
  if (!$("#view-" + name)) name = "home";
  if (["report", "dashboard"].includes(name) && !user) {
    next = name;
    name = "login";
    history.replaceState(null, "", "#login");
    toast("Log in with your email to continue.");
  }
  if (name === "report" && isAdmin()) {
    name = "dashboard";
    history.replaceState(null, "", "#dashboard");
  }
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
  $$("nav a").forEach((a) =>
    a.classList.toggle("active", a.getAttribute("href") === "#" + name),
  );
  $("#reportLink").hidden = isAdmin();
  $("#dashLink").textContent = isAdmin() ? "Review queue" : "My reports";
  $("#authLink").textContent = user ? "Log out" : "Log in";
  $("#authLink").title = user
    ? "Logged in as " + user + (isAdmin() ? " (review team)" : "")
    : "";
  $("#asEmail").textContent = user;
  $("#nav").classList.remove("open");
  $("#menuBtn").setAttribute("aria-expanded", "false");
  if (name === "home") renderStats();
  if (name === "dashboard") renderDash();
  if (name === "leaderboard") renderBoard();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
$("#menuBtn").addEventListener("click", (e) => {
  const open = $("#nav").classList.toggle("open");
  e.currentTarget.setAttribute("aria-expanded", open);
});

/* ---------- home ---------- */
const tiles = (rows) =>
  rows
    .map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`)
    .join("");
function renderStats() {
  const open = reports.filter((r) => !DONE.includes(r.status)).length;
  $("#stats").innerHTML = tiles([
    [reports.length, "Reports received"],
    [open, "Open now"],
    [reports.filter((r) => r.status === "Resolved").length, "Resolved"],
    [reports.reduce((n, r) => n + pointsOf(r), 0), "Points awarded"],
  ]);
}
(function lens() {
  const box = $("#lens");
  const move = (e) => {
    const r = box.getBoundingClientRect();
    box.style.setProperty("--x", e.clientX - r.left + "px");
    box.style.setProperty("--y", e.clientY - r.top + "px");
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerdown", move);
})();

/* ---------- report form (reporter) ---------- */
const form = $("#reportForm");
function validate() {
  let ok = true;
  $$("label", form).forEach((l) => l.classList.remove("bad"));
  $$(".err", form).forEach((e) => (e.textContent = ""));
  $$("[required]", form).forEach((f) => {
    let msg = "";
    if (f.type === "checkbox") {
      if (!f.checked) msg = "You must confirm this to submit.";
    } else if (!f.value.trim()) msg = "This field is required.";
    else if (f.minLength > 0 && f.value.trim().length < f.minLength)
      msg = `Write at least ${f.minLength} characters.`;
    if (msg) {
      ok = false;
      if (f.type === "checkbox") $("#agreeErr").textContent = msg;
      else {
        const l = f.closest("label");
        l.classList.add("bad");
        $(".err", l).textContent = msg;
      }
    }
  });
  const file = $("#fileIn").files[0];
  if (file) {
    const allowed = /\.(png|jpe?g|gif|webp|txt|pdf)$/i.test(file.name);
    if (!allowed || file.size > 5 * 1024 * 1024) {
      ok = false;
      const label = $("#fileIn").closest("label");
      label.classList.add("bad");
      $(".err", label).textContent = !allowed
        ? "Choose an image, TXT, or PDF file."
        : "File must be 5 MB or smaller.";
    }
  }
  return ok;
}
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!validate()) {
    toast("Fix the highlighted fields and submit again.");
    const b = $(".bad input,.bad select,.bad textarea", form);
    if (b) b.focus();
    return;
  }
  const d = new FormData(form);
  const newReportData = {
    title: d.get("title").trim(),
    system: d.get("system"),
    type: d.get("type"),
    reporter: user,
    anon: !!d.get("anon"),
    description: d.get("description").trim(),
    steps: d.get("steps").trim(),
    impact: d.get("impact").trim(),
    file: (d.get("file") && d.get("file").name) || "",
  };

  try {
    const response = await apiFetch("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newReportData),
    });

    if (response.ok) {
      const savedReport = await response.json();
      reports.unshift(savedReport);
      form.reset();
      toast(`Report ${savedReport.id} submitted successfully to the server!`);
      location.hash = "#dashboard";
    } else {
      toast("Failed to submit report to server.");
    }
  } catch (err) {
    console.error(err);
    toast("Network error while submitting report.");
  }
});

/* character counters and chosen-file name */
$$("#reportForm [minlength]").forEach((f) => {
  const c = document.createElement("small");
  c.className = "cnt";
  f.after(c);
  const u = () => {
    const n = f.value.trim().length;
    c.textContent =
      n >= f.minLength ? `${n} characters` : `${n} / ${f.minLength} minimum`;
    c.classList.toggle("ok", n >= f.minLength);
  };
  f.addEventListener("input", u);
  form.addEventListener("reset", () => setTimeout(u));
  u();
});
const FILE_HINT = "PNG, JPG, TXT or PDF. Optional.";
$("#fileIn").addEventListener(
  "change",
  (e) =>
    ($("#fileName").textContent = e.target.files[0]
      ? e.target.files[0].name
      : FILE_HINT),
);
form.addEventListener("reset", () => ($("#fileName").textContent = FILE_HINT));

/* ---------- dashboard (reporter: own reports, admin: all reports) ---------- */
["#q", "#fStatus", "#fSev", "#sortBy"].forEach((s) =>
  $(s).addEventListener("input", renderTable),
);
const mine = () =>
  isAdmin() ? reports : reports.filter((r) => r.reporter === user);
function renderDash() {
  const all = mine(),
    admin = isAdmin();
  $("#dashTitle").textContent = admin ? "Review queue" : "My reports";
  $("#dashLead").textContent = admin
    ? "Every report sent to the security team. Open one to triage it, set the severity and update its status."
    : "Reports raised from your email address. Open one to see its progress and messages.";
  const open = all.filter((r) => !DONE.includes(r.status)).length,
    res = all.filter((r) => r.status === "Resolved");
  $("#dashStats").innerHTML = admin
    ? tiles([
        [all.length, "All reports"],
        [
          all.filter((r) => r.status === "Submitted").length,
          "Waiting for review",
        ],
        [
          all.filter((r) =>
            ["Under review", "Validated", "In remediation"].includes(r.status),
          ).length,
          "In progress",
        ],
        [res.length, "Resolved"],
      ])
    : tiles([
        [all.length, "My reports"],
        [open, "Open"],
        [res.length, "Resolved"],
        [res.reduce((n, r) => n + pointsOf(r), 0), "Points earned"],
      ]);
  $("#thead").innerHTML =
    `<tr><th>ID</th><th>Title</th>${admin ? "<th>Reporter</th>" : ""}<th>Severity</th><th>Status</th><th>Date</th></tr>`;
  renderTable();
}

function renderReportDetail(r, container) {
  if (!container) return;

  if (!r) {
    
function renderReportDetail(r, container) {
  if (!container) return;

  // Close or hide the detail panel
  if (!r) {
    container.hidden = true;
    container.style.display = "none";
    return;
  }

  // Safe text helper to prevent HTML injection
  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => {
      const map = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };
      return map[char];
    });
  }

  const currentSev = r.finalSeverity || r.severity || "Medium";
  const currentStatus = r.status || "Submitted";

  // Show the panel
  container.hidden = false;
  container.style.display = "block";

  // Render report details
  container.innerHTML = `
    <div style="padding:20px; color:#f1f5f9; background:#0b1220;
      border:1px solid #334155; border-radius:16px;">

      <div style="display:flex; justify-content:space-between;
        align-items:flex-start; gap:12px; flex-wrap:wrap;">

        <div>
          <p style="color:#94a3b8; font-size:12px; margin:0 0 8px;">
            REPORT DETAILS
          </p>

          <h2 style="font-size:22px; margin:0; color:#f8fafc;">
            ${escapeHTML(r.id)}
          </h2>

          <h3 style="font-size:18px; margin:8px 0; color:#e2e8f0;">
            ${escapeHTML(r.title || "Untitled Report")}
          </h3>
        </div>

        <button type="button" id="closeDetailBtn"
          style="padding:8px 16px; border-radius:8px;
          border:1px solid #334155; background:#0f172a;
          color:#cbd5e1; font-weight:500; cursor:pointer;">
          Close
        </button>
      </div>

      <div style="margin-top:16px; display:grid;
        grid-template-columns:repeat(auto-fit,minmax(150px,1fr));
        gap:12px;">

        <div style="padding:12px; background:#111827;
          border-radius:10px;">
          <small style="color:#94a3b8;">System</small>
          <p style="margin:6px 0 0;">
            ${escapeHTML(r.system || r.area || "Not specified")}
          </p>
        </div>

        <div style="padding:12px; background:#111827;
          border-radius:10px;">
          <small style="color:#94a3b8;">Category</small>
          <p style="margin:6px 0 0;">
            ${escapeHTML(r.type || r.category || "Not specified")}
          </p>
        </div>

        <div style="padding:12px; background:#111827;
          border-radius:10px;">
          <small style="color:#94a3b8;">Reporter</small>
          <p style="margin:6px 0 0;">
            ${escapeHTML(r.reporter || "Anonymous")}
          </p>
        </div>

        <div style="padding:12px; background:#111827;
          border-radius:10px;">
          <small style="color:#94a3b8;">Date</small>
          <p style="margin:6px 0 0;">
            ${escapeHTML(r.date || r.createdAt || "Not specified")}
          </p>
        </div>
      </div>

      <div style="margin-top:18px;">
        <h4 style="color:#94a3b8; margin-bottom:8px;">Description</h4>
        <div style="white-space:pre-wrap; line-height:1.6;">
          ${escapeHTML(r.description || "No description provided.")}
        </div>
      </div>

      <div style="margin-top:18px;">
        <h4 style="color:#94a3b8; margin-bottom:8px;">Steps to reproduce</h4>
        <div style="white-space:pre-wrap; line-height:1.6;">
          ${escapeHTML(r.steps || "No reproduction steps provided.")}
        </div>
      </div>

      <div style="margin-top:18px;">
        <h4 style="color:#94a3b8; margin-bottom:8px;">Impact</h4>
        <div style="white-space:pre-wrap; line-height:1.6;">
          ${escapeHTML(r.impact || "No impact details provided.")}
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:10px;
        align-items:center; margin-top:20px; padding-top:14px;
        border-top:1px solid rgba(148,163,184,0.16);">

        <label style="font-size:13px; color:#94a3b8;">
          Severity:
          <select id="detailSeveritySelect"
            style="margin-left:6px; padding:6px 10px;
            border-radius:8px; border:1px solid #334155;
            background:#0f172a; color:#f1f5f9;">

            <option value="Critical" ${currentSev === "Critical" ? "selected" : ""}>
              Critical (500 pts)
            </option>

            <option value="High" ${currentSev === "High" ? "selected" : ""}>
              High (300 pts)
            </option>

            <option value="Medium" ${currentSev === "Medium" ? "selected" : ""}>
              Medium (150 pts)
            </option>

            <option value="Low" ${currentSev === "Low" ? "selected" : ""}>
              Low (50 pts)
            </option>
          </select>
        </label>

        <label style="font-size:13px; color:#94a3b8;">
          Status:
          <select id="detailStatusSelect"
            style="margin-left:6px; padding:6px 10px;
            border-radius:8px; border:1px solid #334155;
            background:#0f172a; color:#f1f5f9;">

            ${[
              "Submitted",
              "New",
              "In Review",
              "Accepted",
              "Needs info",
              "Duplicate",
              "Not applicable",
              "Fix in progress",
              "Fixed",
              "Resolved",
              "Closed"
            ].map(status => `
              <option value="${escapeHTML(status)}"
                ${currentStatus === status ? "selected" : ""}>
                ${escapeHTML(status)}
              </option>
            `).join("")}
          </select>
        </label>

        <button type="button" id="saveReportUpdateBtn"
          style="padding:7px 14px; border-radius:8px;
          border:1px solid #2dd4bf; background:#134e4a;
          color:#f0fdfa; font-weight:600; cursor:pointer;">
          Save & Update Board
        </button>
      </div>

      <p id="detailSaveMessage"
        style="font-size:13px; margin-top:12px; color:#94a3b8;">
      </p>
    </div>
  `;

  // CLOSE BUTTON
  const closeBtn = container.querySelector("#closeDetailBtn");

  closeBtn.onclick = function (event) {
    event.preventDefault();
    event.stopPropagation();

    container.hidden = true;
    container.style.display = "none";
  };

  // SAVE BUTTON
  const saveBtn = container.querySelector("#saveReportUpdateBtn");
  const message = container.querySelector("#detailSaveMessage");

  saveBtn.onclick = async function () {
    const severity = container.querySelector("#detailSeveritySelect").value;
    const status = container.querySelector("#detailStatusSelect").value;

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    message.textContent = "";

    try {
      const response = await apiFetch(
        `/api/reports/${encodeURIComponent(r.id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            severity: severity,
            status: status
          })
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Failed to update report.");
      }

      r.severity = severity;
      r.finalSeverity = severity;
      r.status = status;

      message.textContent = "Report successfully updated!";
      message.style.color = "#2dd4bf";

      // Refresh the report board if your project has a render function
      if (typeof loadReports === "function") {
        await loadReports();
      } else if (typeof fetchReports === "function") {
        await fetchReports();
      } else if (typeof renderReports === "function") {
        renderReports();
      }

    } catch (error) {
      console.error("Report update error:", error);

      message.textContent = error.message || "Could not save report.";
      message.style.color = "#f87171";

    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save & Update Board";
    }
  };
}

  }

  container.hidden = false;
  const statusText = r.status || "Submitted";
  const severityText = r.severity || "Not rated";
  const reporterText =
    r.email || r.reportedBy || r.reporter || r.userEmail || "—";

  // Check common property names used when saving reports
  const areaText =
    r.area ||
    r.affectedArea ||
    r.affected_area ||
    r.surface ||
    r.part ||
    r.section ||
    r.target ||
    r.component ||
    r.module ||
    r.asset ||
    r.system ||
    r.scope ||
    r.page ||
    r.url ||
    r.route ||
    r.endpoint ||
    r.location ||
    "—";

  const categoryText =
    r.category ||
    r.bugCategory ||
    r.bug_category ||
    r.type ||
    r.vulnerabilityType ||
    "—";

  const dateText = r.date
    ? new Date(r.date).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

  const evidenceName =
    r.evidenceName ||
    r.fileName ||
    r.file ||
    (typeof r.evidence === "string" ? r.evidence : "") ||
    (r.evidence && typeof r.evidence === "object" ? r.evidence.name : "") ||
    "";

  const evidenceSrc =
    r.evidenceDataUrl ||
    r.evidenceUrl ||
    r.screenshotUrl ||
    (typeof r.evidence === "string" &&
    (r.evidence.startsWith("data:") ||
      r.evidence.startsWith("http") ||
      r.evidence.startsWith("/"))
      ? r.evidence
      : "");

  const isImageEvidence =
    Boolean(evidenceSrc) &&
    (String(evidenceSrc).startsWith("data:image/") ||
      /\.(png|jpe?g|gif|webp)(\?|$)/i.test(evidenceSrc) ||
      /\.(png|jpe?g|gif|webp)$/i.test(evidenceName));

  const evidenceHtml = isImageEvidence
    ? `
      <div style="display:inline-block; vertical-align:top;">
        <div>${evidenceName || "Uploaded screenshot"}</div>
        <img
          src="${evidenceSrc}"
          alt="${evidenceName || "Evidence screenshot"}"
          style="display:block; max-width:280px; max-height:190px; margin-top:8px; border-radius:8px; border:1px solid #334155; object-fit:contain; background:#0f172a;"
        />
      </div>
    `
    : evidenceSrc
      ? `<a href="${evidenceSrc}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8; text-decoration:underline;">${evidenceName || evidenceSrc}</a>`
      : evidenceName || "None";

  function readEvidenceFile(file) {
    return new Promise((resolve) => {
      if (!file) {
        resolve({ evidenceName: "", evidenceDataUrl: "" });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        resolve({
          evidenceName: file.name,
          evidenceDataUrl:
            typeof reader.result === "string" ? reader.result : "",
        });
      };
      reader.onerror = () => {
        resolve({ evidenceName: file.name, evidenceDataUrl: "" });
      };
      reader.readAsDataURL(file);
    });
  }

  const messagesText =
    Array.isArray(r.messages) && r.messages.length
      ? r.messages.join(", ")
      : "No messages yet.";

  container.innerHTML = `
    <h3 style="margin:0 0 14px; font-size:20px; color:#f1f5f9;">${r.id}: ${r.title || "Untitled"}</h3>
    <div style="display:grid; gap:8px; font-size:14px; color:#cbd5e1;">
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Affected area</strong> ${areaText}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Category</strong> ${categoryText}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Severity</strong> <span style="display:inline-block; padding:2px 10px; border-radius:999px; border:1px solid #334155; background:#0f172a; color:#e2e8f0; font-size:12px;">${severityText}</span></div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Reported by</strong> ${reporterText} on ${dateText}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Description</strong> ${r.description || "—"}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Steps</strong> ${r.steps || "—"}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Impact</strong> ${r.impact || "—"}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Evidence</strong> ${evidenceHtml}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Progress</strong> <span style="color:#2dd4bf;">●</span> <strong>${statusText}</strong> ${dateText !== "—" ? dateText : ""}</div>
      <div><strong style="color:#94a3b8; display:inline-block; min-width:120px;">Messages</strong> ${messagesText}</div>
    </div>
    <div style="display:flex; gap:10px; margin-top:18px;">
      <button type="button" id="emailReportBtn" style="padding:8px 16px; border-radius:8px; border:1px solid #334155; background:#16222a; color:#f8fafc; font-weight:600; cursor:pointer;">Email this report</button>
      <button type="button" id="closeDetailBtn" style="padding:8px 16px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#cbd5e1; font-weight:500; cursor:pointer;">Close</button>
    </div>
  

  `;

  container.querySelector("#emailReportBtn")?.addEventListener("click", () => {
    const subject = encodeURIComponent(`${r.id}: ${r.title || "Bug Report"}`);
    const body = encodeURIComponent(
      `Report ID: ${r.id}\nTitle: ${r.title || ""}\nAffected area: ${areaText}\nCategory: ${categoryText}\nStatus: ${statusText}\nDescription: ${r.description || ""}`,
    );
    window.open(
      `https://mail.google.com/mail/?view=cm&fs=1&su=${subject}&body=${body}`,
      "_blank",
    );
  });

  container.addEventListener("click", (e) => {
    const btn = e.target.closest(
      "#closeDetailBtn, [data-close-detail], button",
    );
    if (!btn) return;
    if (
      btn.textContent.trim().toLowerCase() === "close" ||
      btn.matches("#closeDetailBtn, [data-close-detail]")
    ) {
      e.preventDefault();
      renderReportDetail(null, container);
    }
  });

  // Inside renderReportDetail(r, container) AFTER setting container.innerHTML for report r:
  const sevSelect = container.querySelector("#detailSeveritySelect");
  const statusSelect = container.querySelector("#detailStatusSelect");
  const saveBtn = container.querySelector("#saveReportUpdateBtn");

  if (sevSelect) sevSelect.value = r.severity || "Not rated";
  if (statusSelect) statusSelect.value = r.status || "Submitted";

  if (saveBtn) {
    saveBtn.onclick = async () => {
      const updatedSeverity = sevSelect.value;
      const updatedStatus = statusSelect.value;

      const res = await apiFetch(
        `/api/reports/${encodeURIComponent(r.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            severity: updatedSeverity,
            status: updatedStatus,
          }),
        },
      );

      if (!res.ok) {
        alert("Could not save changes. Make sure server.js is running.");
        return;
      }

      const { report: savedReport } = await res.json();

      // Update the in-memory report object and refresh the UI + leaderboard
      Object.assign(r, savedReport);
      renderReportDetail(r, container);
      if (typeof renderBoard === "function") renderBoard();
    };
  }
}

function renderTable() {
  const q = $("#q").value.trim().toLowerCase(),
    st = $("#fStatus").value,
    sv = $("#fSev").value,
    sort = $("#sortBy").value,
    admin = isAdmin();
  const list = mine().filter(
    (r) =>
      (!q ||
        r.title.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)) &&
      (!st || r.status === st) &&
      (!sv || sevOf(r) === sv),
  );
  const sevRank = { Critical: 4, High: 3, Medium: 2, Low: 1, "Not rated": 0 };
  list.sort((a, b) => {
    if (sort === "oldest") return a.date.localeCompare(b.date);
    if (sort === "severity")
      return (
        sevRank[sevOf(b)] - sevRank[sevOf(a)] || b.date.localeCompare(a.date)
      );
    if (sort === "title") return a.title.localeCompare(b.title);
    return b.date.localeCompare(a.date);
  });
  $("#rows").innerHTML = list
    .map(
      (r) => `
    <tr tabindex="0" data-id="${esc(r.id)}" aria-label="Open report ${esc(r.id)}: ${esc(r.title)}">
      <td class="id">${r.id}</td><td class="t">${esc(r.title)}</td>${admin ? `<td>${esc(r.reporter)}</td>` : ""}
      <td><span class="badge ${sevOf(r).replace(" ", "")}">${sevOf(r)}</span></td>
      <td class="st st-${slug(r.status)}">${r.status}</td><td>${fmt(r.date)}</td>
    </tr>`,
    )
    .join("");
  $("#rows")
    .querySelectorAll("tr[data-id]")
    .forEach((tr) => {
      tr.style.cursor = "pointer";
      tr.addEventListener("click", () => {
        const clickedReport = list.find(
          (item) => String(item.id) === tr.dataset.id,
        );
        const detailBox =
          document.querySelector(
            "#reportDetail, #detailPanel, #detail, [id*='detail']",
          ) ||
          $("#rows").closest("section, div")?.parentElement?.lastElementChild;
        console.log("Clicked:", clickedReport, "Box:", detailBox);
        if (clickedReport && typeof renderReportDetail === "function") {
          renderReportDetail(clickedReport, detailBox);
        }
      });
    });
  $("#empty").hidden = list.length > 0;
  $("#empty").textContent = mine().length
    ? "No reports match these search and filter settings. Clear a filter or change the search."
    : "No reports yet. Submit a report to see it here.";
  $("#detail").hidden = true;
}
$("#rows").addEventListener("click", (e) => {
  const tr = e.target.closest("tr");
  if (tr) showDetail(tr.dataset.id);
});
$("#rows").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const tr = e.target.closest("tr");
    if (tr) showDetail(tr.dataset.id);
  }
});

/* demo triage helper: simple keyword rules that stand in for the planned AI model */
function suggest(r) {
  const t = [r.title, r.description, r.steps, r.impact, r.type]
    .join(" ")
    .toLowerCase();
  const has = (...w) => w.some((x) => t.includes(x));
  let sev = "Low",
    why = "Looks like a minor weakness with limited impact.";
  if (
    has(
      "remote code",
      "rce",
      "takeover",
      "backup",
      "bucket",
      "database dump",
      "all customers",
    )
  ) {
    sev = "Critical";
    why = "Wording suggests wide exposure of data or control of a system.";
  } else if (
    has(
      "sql injection",
      "authentication",
      "bypass",
      "token",
      "access control",
      "idor",
      "credential",
      "password",
      "environment variable",
    )
  ) {
    sev = "High";
    why = "Wording suggests access to accounts, secrets or private data.";
  } else if (has("xss", "script", "csrf", "misconfig", "session")) {
    sev = "Medium";
    why = "Wording suggests a flaw that needs user action or a certain setup.";
  }
  const dup = reports.find(
    (x) =>
      x.id !== r.id &&
      x.system === r.system &&
      x.type === r.type &&
      x.status !== "Rejected",
  );
  return { sev, why, dup, thin: r.steps.length < 40 };
}

function showDetail(id) {
  const r = reports.find((x) => x.id === id),
    admin = isAdmin(),
    box = $("#detail"),
    sev = sevOf(r);
  box.hidden = false;
  box.innerHTML = `
    <h2>${r.id}: ${esc(r.title)}</h2>
    <dl>
      <dt>Affected area</dt><dd>${esc(r.system)}</dd>
      <dt>Category</dt><dd>${esc(r.type)}</dd>
      <dt>Severity</dt><dd><span class="badge ${sev.replace(" ", "")}">${sev}</span></dd>
      <dt>Reported by</dt><dd>${esc(r.reporter)} on ${fmt(r.date)}</dd>
      <dt>Description</dt><dd>${esc(r.description)}</dd>
      <dt>Steps</dt><dd>${esc(r.steps)}</dd>
      <dt>Impact</dt><dd>${esc(r.impact)}</dd>
      ${r.file ? `<dt>Evidence</dt><dd>${esc(r.file)}</dd>` : ""}
      <dt>Progress</dt><dd><ol class="tl">${r.history.map((h) => `<li><b>${h.s}</b> <span>${fmt(h.d)}</span></li>`).join("")}</ol></dd>
      <dt>Messages</dt><dd>${r.comments.length ? r.comments.map((c) => `<div class="cm"><b>${esc(c.by)}</b> <small>${fmt(c.d)}</small><br>${esc(c.text)}</div>`).join("") : "No messages yet."}</dd>
      ${r.status === "Resolved" ? `<dt>Reward</dt><dd>${POINTS[sev]} points</dd>` : ""}
    </dl>
    ${
      admin
        ? `<div class="ctl">
      <div class="row">
        <label>Status<select id="setStatus">${STATUSES.map((s) => `<option ${s === r.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label>Final severity<select id="setSev"><option value="">Not rated yet</option>${SEVS.map((s) => `<option ${r.finalSeverity === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      </div>
      <label>Message to reporter<textarea id="note" rows="2" placeholder="Demo message, saved in this browser only."></textarea></label>
      <div class="row"><button class="btn primary" id="saveUpd" type="button">Save update</button><button class="btn" id="aiBtn" type="button">Suggest triage (demo)</button></div>
      <div class="ai" id="aiOut" hidden></div>
    </div>`
        : ""
    }
    <a class="btn" href="${mail(r)}">Email this report</a><button class="btn" id="closeDetail" type="button">Close</button>`;
  $("#closeDetail").onclick = () => (box.hidden = true);
  if (admin) {
    $("#saveUpd").onclick = () => {
      const st = $("#setStatus").value,
        sv = $("#setSev").value || null,
        note = $("#note").value.trim();
      if (st === r.status && sv === (r.finalSeverity || null) && !note)
        return toast("Nothing to update.");
      if (st === "Resolved" && !sv)
        return toast(
          "Set a final severity before resolving, so points can be awarded.",
        );
      if (
        (st !== r.status || sv !== (r.finalSeverity || null)) &&
        !window.confirm(
          `Save changes to ${r.id}? The status or severity will change in this browser's demo data.`,
        )
      )
        return;
      const previous = {
        status: r.status,
        finalSeverity: r.finalSeverity,
        historyLength: r.history.length,
        commentsLength: r.comments.length,
      };
      if (st !== r.status) {
        r.status = st;
        r.history.push({ s: st, d: today() });
      }
      r.finalSeverity = sv;
      if (note) r.comments.push({ by: "Review team", text: note, d: today() });
      if (!save()) {
        r.status = previous.status;
        r.finalSeverity = previous.finalSeverity;
        r.history.length = previous.historyLength;
        r.comments.length = previous.commentsLength;
        toast(
          "Could not save the update. Enable browser storage or try another browser.",
        );
        renderDash();
        showDetail(id);
        return;
      }
      renderDash();
      showDetail(id);
      // TODO backend: PATCH /reports/:id, then email the reporter about the change
      toast(`${r.id} updated in this browser's demo data.`);
    };
    $("#aiBtn").onclick = () => {
      const s = suggest(r),
        out = $("#aiOut");
      out.hidden = false;
      out.innerHTML = `<b>Suggested severity: ${s.sev}</b><br>${s.why}${s.dup ? `<br>Possible duplicate of ${s.dup.id}.` : ""}${s.thin ? "<br>The steps are short. Ask the reporter for more detail." : ""}<br><small>Demo rules running in the browser, not a real AI model. A reviewer must confirm every decision.</small><br><button class="btn" id="applyAI" type="button">Use this suggestion</button>`;
      $("#applyAI").onclick = () => {
        $("#setSev").value = s.sev;
        if ($("#setStatus").value === "Submitted")
          $("#setStatus").value = "Under review";
        toast("Suggestion filled in. Review it, then click Save update.");
      };
    };
  }
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- leaderboard ---------- */

function renderBoard() {
  const boardEl = document.querySelector("#board");
  if (!boardEl) return;

  const score = {};
  (Array.isArray(reports) ? reports : [])
    .filter((r) => r.status === "Resolved" && !r.anon && r.reporter)
    .forEach((r) => {
      score[r.reporter] = score[r.reporter] || { pts: 0, n: 0 };
      score[r.reporter].pts += pointsOf(r);
      score[r.reporter].n++;
    });

  const rows = Object.entries(score).sort(
    (a, b) => b[1].pts - a[1].pts || b[1].n - a[1].n,
  );

  boardEl.innerHTML = rows.length
    ? rows
        .map(
          ([e, s], i) =>
            `<li><span class="rk">${i + 1}</span><div>${esc(nameOf(e))}<small>${s.n} resolved ${s.n === 1 ? "report" : "reports"}</small></div><span class="pts">${s.pts}</span></li>`,
        )
        .join("")
    : `<li class="board-empty" style="width:100%; display:block;"><div style="width:100%; padding:18px 20px; box-sizing:border-box;">No resolved reports yet. Once a report is resolved, points will appear here on the board.</div></li>`;
}

/* ---------- email login ---------- */
const emailForm = $("#emailForm"),
  codeForm = $("#codeForm");
const setErr = (f, m) => {
  const l = $("input", f).closest("label");
  l.classList.toggle("bad", !!m);
  $(".err", l).textContent = m;
};

emailForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = emailForm.email.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return setErr(emailForm, "Enter a valid email address.");

  try {
    const sdk = await firebaseReady;
    if (!sdk || !firebaseAuth)
      throw new Error(
        "Firebase is not configured yet. Add your Firebase web app settings to firebase-config.js.",
      );
    if (sdk.isSignInWithEmailLink(firebaseAuth, location.href)) {
      await sdk.signInWithEmailLink(firebaseAuth, email, location.href);
      localStorage.removeItem(EMAIL_LINK_KEY);
      history.replaceState(null, "", `${location.pathname}#dashboard`);
      route();
      return;
    }
    const continueUrl = `${location.origin}${location.pathname}#login`;
    await sdk.sendSignInLinkToEmail(firebaseAuth, email, {
      url: continueUrl,
      handleCodeInApp: true,
    });
    localStorage.setItem(EMAIL_LINK_KEY, email);
    emailForm.hidden = true;
    codeForm.hidden = false;
    $("#codeHint").textContent = `A sign-in link was sent to ${email}. Open it in this same browser to finish signing in.`;
  } catch (err) {
    console.error("Firebase email-link request failed:", err);
    const message =
      err?.code === "auth/unauthorized-continue-uri"
        ? "This site’s domain is not authorized in Firebase Authentication. Add it under Authentication → Settings → Authorized domains."
        : err?.code === "auth/operation-not-allowed"
          ? "Enable Email link sign-in in Firebase Authentication → Sign-in method."
          : err?.code === "auth/invalid-api-key"
            ? "The Firebase API key is invalid. Check firebase-config.js."
            : err?.message || "Could not send the sign-in link. Check Firebase setup and try again.";
    setErr(emailForm, message);
  }
});

$("#backEmail").addEventListener("click", () => {
  codeForm.hidden = true;
  emailForm.hidden = false;
  $("#emailForm button[type='submit']").textContent = "Email me a sign-in link";
  emailForm.email.focus();
});
$("#authLink").addEventListener("click", (e) => {
  if (!user) return;
  e.preventDefault();
  firebaseReady.then((sdk) => {
    if (sdk && firebaseAuth) sdk.signOut(firebaseAuth);
  });
  if (location.hash !== "#home") location.hash = "#home";
});

/* ---------- toast ---------- */
let tt;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(tt);
  tt = setTimeout(() => t.classList.remove("show"), 3500);
}

route();

function renderLeaderboard() {
  const container = document.querySelector("#leaderboardList"); // Update selector if your container has a different id/class
  if (!container) return;

  container.innerHTML = "";

  // 1. Filter for resolved reports where the reporter did not hide their email
  const resolvedReports = reports.filter(
    (r) => r.status === "resolved" && !r.anon,
  );

  if (resolvedReports.length === 0) {
    container.innerHTML = `<p class="empty-msg">No resolved reports yet. Submit one to get on the board.</p>`;
    return;
  }

  // 2. Tally up points based on severity
  const scores = {};
  resolvedReports.forEach((r) => {
    let points = 1; // Default points
    const severity = (r.severity || "").toLowerCase();

    if (severity === "critical") points = 10;
    else if (severity === "high") points = 5;
    else if (severity === "medium") points = 3;

    scores[r.reporter] = (scores[r.reporter] || 0) + points;
  });

  // 3. Sort reporters by highest points
  const sortedReporters = Object.entries(scores).sort((a, b) => b[1] - a[1]);

  // 4. Build the HTML list
  sortedReporters.forEach(([email, pts], index) => {
    const row = document.createElement("div");
    row.className = "leaderboard-row";
    row.innerHTML = `
      <span class="rank">#${index + 1}</span>
      <span class="email">${email}</span>
      <span class="points">${pts} pts</span>
    `;
    container.appendChild(row);
  });
}

document.querySelector("#sendCodeBtn")?.addEventListener("click", async (e) => {
  e.preventDefault();
  const emailVal = document.querySelector("#emailInput")?.value || "";
  try {
    await requestVerificationCode(emailVal);
    alert("Code sent! Check your server terminal.");
  } catch (err) {
    alert(err.message);
  }
});

document.querySelector("#verifyBtn")?.addEventListener("click", async (e) => {
  e.preventDefault();
  const codeVal = document.querySelector("#codeInput")?.value || "";
  try {
    const user = await verifyLoginCode(codeVal);
    console.log("Logged in as:", user);
    // Call your existing function that hides login and shows the dashboard
  } catch (err) {
    alert(err.message);
  }
});
