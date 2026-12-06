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
const ALLOWED_DOMAIN = "gmail.com"; // e.g. "company.com" to accept only work emails
const KEY = "buglens:reports:v4",
  SESS = "buglens:user",
  DEMO_ADMIN = "admin@company.internal";
  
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
let backendReachable = false;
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
// Ask our backend server for the list of reports, falling back to localStorage in static demo mode
async function loadReportsFromBackend() {
  if (!firebaseConfigured) {
    reports = load();
    renderStats();
    renderDash();
    renderBoard();
    const shouldProbeBackend =
      Boolean(window.BUGLENS_FIREBASE_CONFIG?.apiBaseUrl) ||
      ["localhost", "127.0.0.1"].includes(window.location.hostname);
    if (!shouldProbeBackend) return;
  }
  try {
    const response = await apiFetch("/api/reports");
    const contentType = response.headers.get("content-type") || "";
    if (response.ok && contentType.includes("application/json")) {
      const data = await response.json();
      if (Array.isArray(data)) {
        backendReachable = true;
        reports = data;
        renderStats();
        renderDash();
        renderBoard();
        return;
      }
    }
    if (firebaseConfigured) {
      const data = await response.json().catch(() => ({}));
      if (response.status !== 401) toast(data.error || "Could not load reports.");
    }
  } catch (err) {
    if (firebaseConfigured) {
      console.error("Could not connect to BugLens API:", err);
      toast("Could not reach the BugLens API. Check the backend URL and that it is running.");
    }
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

/* ---------- Firebase email-link authentication (with browser demo fallback) ---------- */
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
if (!firebaseConfigured) {
  try {
    user = sessionStorage.getItem(SESS) || "";
  } catch (e) {}
  reviewerMode = user.trim().toLowerCase() === DEMO_ADMIN.toLowerCase();
  const loginLead = $("#loginLead"),
    loginHint = $("#loginHint"),
    emailSubmitBtn = $("#emailSubmitBtn"),
    demoCodeFields = $("#demoCodeFields");
  if (loginLead) {
    loginLead.textContent =
      "Demo mode: a 6-digit code is generated in this browser; no email is sent. No password needed. New here? A demo account is created on first login.";
  }
  if (loginHint) {
    loginHint.innerHTML =
  "Use <strong>username@gmail.com</strong> to access the Admin Dashboard. Any other email is a reporter.";
  }
  if (emailSubmitBtn) emailSubmitBtn.textContent = "Send code";
  if (demoCodeFields) demoCodeFields.hidden = false;
}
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

  if (!firebaseConfigured && !backendReachable) {
    const id = "BL-" + (1000 + Math.floor(Math.random() * 9000));
    const now = today();
    const savedReport = {
      id,
      ...newReportData,
      severity: null,
      finalSeverity: null,
      status: "Submitted",
      date: now,
      history: [{ s: "Submitted", d: now }],
      comments: [],
    };
    reports.unshift(savedReport);
    save();
    form.reset();
    toast(`Report ${savedReport.id} submitted (saved in this browser).`);
    location.hash = "#dashboard";
    return;
  }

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
      const data = await response.json().catch(() => ({}));
      toast(data.error || "Failed to submit report to server.");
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
  const r = reports.find((x) => x.id === id);
  if (!r) return;
  const admin = isAdmin(),
    box = $("#detail"),
    sev = sevOf(r);
  box.hidden = false;
  box.innerHTML = `
    <h2>${esc(r.id)}: ${esc(r.title)}</h2>
    <dl>
      <dt>Affected area</dt><dd>${esc(r.system)}</dd>
      <dt>Category</dt><dd>${esc(r.type)}</dd>
      <dt>Severity</dt><dd><span class="badge ${sev.replace(" ", "")}">${sev}</span></dd>
      <dt>Reported by</dt><dd>${esc(r.reporter)} on ${fmt(r.date)}</dd>
      <dt>Description</dt><dd>${esc(r.description)}</dd>
      <dt>Steps</dt><dd>${esc(r.steps)}</dd>
      <dt>Impact</dt><dd>${esc(r.impact)}</dd>
      ${r.file ? `<dt>Evidence</dt><dd>${esc(r.file)}</dd>` : ""}
      <dt>Progress</dt><dd><ol class="tl">${(r.history || []).map((h) => `<li><b>${esc(h.s)}</b> <span>${fmt(h.d)}</span></li>`).join("")}</ol></dd>
      <dt>Messages</dt><dd>${(r.comments || []).length ? r.comments.map((c) => `<div class="cm"><b>${esc(c.by)}</b> <small>${fmt(c.d)}</small><br>${esc(c.text)}</div>`).join("") : "No messages yet."}</dd>
      ${r.status === "Resolved" ? `<dt>Reward</dt><dd>${POINTS[sev]} points</dd>` : ""}
    </dl>
    ${
      admin
        ? `<div class="ctl">
      <div class="row">
        <label>Status<select id="setStatus">${STATUSES.map((s) => `<option ${s === r.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label>Final severity<select id="setSev"><option value="">Not rated yet</option>${SEVS.map((s) => `<option ${r.finalSeverity === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      </div>
      <label>Message to reporter<textarea id="note" rows="2" placeholder="${firebaseConfigured || backendReachable ? "Message saved with this report." : "Demo message, saved in this browser only."}"></textarea></label>
      <div class="row"><button class="btn primary" id="saveUpd" type="button">Save update</button><button class="btn" id="aiBtn" type="button">Suggest triage (demo)</button></div>
      <div class="ai" id="aiOut" hidden></div>
    </div>`
        : ""
    }
    <a class="btn" href="${mail(r)}">Email this report</a><button class="btn" id="closeDetail" type="button">Close</button>`;
  $("#closeDetail").onclick = () => (box.hidden = true);
  if (admin) {
    $("#saveUpd").onclick = async () => {
      const st = $("#setStatus").value,
        sv = $("#setSev").value || null,
        note = $("#note").value.trim();
      if (st === r.status && sv === (r.finalSeverity || null) && !note)
        return toast("Nothing to update.");
      if (st === "Resolved" && !sv)
        return toast(
          "Set a final severity before resolving, so points can be awarded.",
        );
      if (firebaseConfigured || backendReachable) {
        try {
          const payload = { status: st };
          if (sv) payload.severity = sv;
          if (note) payload.message = note;
          const res = await apiFetch(`/api/reports/${encodeURIComponent(r.id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return toast(data.error || "Could not update report.");
          }
          if (data.report) Object.assign(r, data.report);
          renderDash();
          showDetail(id);
          renderBoard();
          toast(`${r.id} updated.`);
        } catch (err) {
          console.error(err);
          toast("Network error while updating report.");
        }
        return;
      }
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
        historyLength: (r.history || []).length,
        commentsLength: (r.comments || []).length,
      };
      r.history = r.history || [];
      r.comments = r.comments || [];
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
      renderBoard();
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
const DEMO_CODE_TTL_MS = 5 * 60 * 1000;
const DEMO_MAX_ATTEMPTS = 5;
let pendingDemoAuth = null;
const emailForm = $("#emailForm"),
  codeForm = $("#codeForm");
const setErr = (f, m) => {
  const input = $("input", f);
  if (!input) return;
  const l = input.closest("label");
  if (!l) return;
  l.classList.toggle("bad", !!m);
  $(".err", l).textContent = m;
};
const generateDemoCode = () => {
  if (window.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return String(100000 + (buf[0] % 900000));
  }
  return String(Math.floor(100000 + Math.random() * 900000));
};

emailForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = emailForm.email.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return setErr(emailForm, "Enter a valid email address.");
  if (ALLOWED_DOMAIN && !email.endsWith(`@${ALLOWED_DOMAIN}`) && !email.endsWith("@company.internal"))
    return setErr(emailForm, `Use an @${ALLOWED_DOMAIN} email address.`);
  setErr(emailForm, "");

  if (!firebaseConfigured) {
    const code = generateDemoCode();
    pendingDemoAuth = {
      email,
      code,
      expiresAt: Date.now() + DEMO_CODE_TTL_MS,
      attempts: 0,
    };
    emailForm.hidden = true;
    codeForm.hidden = false;
    $("#demoCodeFields").hidden = false;
    $("#codeHint").textContent = `Demo code generated: ${code}`;
    setErr(codeForm, "");
    codeForm.code.value = "";
    codeForm.code.focus();
    return;
  }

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
    $("#demoCodeFields").hidden = true;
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

codeForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (firebaseConfigured) return;
  const code = codeForm.code.value.trim();
  setErr(codeForm, "");

  if (!pendingDemoAuth) {
    return setErr(codeForm, "Please enter your email first.");
  }
  if (Date.now() > pendingDemoAuth.expiresAt) {
    pendingDemoAuth = null;
    return setErr(codeForm, "Code expired. Request a new code.");
  }
  if (pendingDemoAuth.attempts >= DEMO_MAX_ATTEMPTS) {
    pendingDemoAuth = null;
    return setErr(codeForm, "Too many wrong attempts. Request a new code.");
  }
  if (code !== pendingDemoAuth.code) {
    pendingDemoAuth.attempts++;
    const left = DEMO_MAX_ATTEMPTS - pendingDemoAuth.attempts;
    return setErr(
      codeForm,
      left > 0
        ? `Incorrect code. ${left} attempts left.`
        : "Too many wrong attempts. Request a new code.",
    );
  }

  user = pendingDemoAuth.email;
  reviewerMode = user.trim().toLowerCase() === DEMO_ADMIN.toLowerCase();
  pendingDemoAuth = null;
  try {
    sessionStorage.setItem(SESS, user);
  } catch (err) {}
  codeForm.reset();
  codeForm.hidden = true;
  emailForm.hidden = false;
  emailForm.reset();
  toast(`Logged in as ${user}${isAdmin() ? " (review team)" : ""}.`);
  const target = "#" + (isAdmin() ? "dashboard" : next);
  if (location.hash === target) route();
  else location.hash = target;
});

$("#backEmail").addEventListener("click", () => {
  pendingDemoAuth = null;
  codeForm.reset();
  setErr(codeForm, "");
  codeForm.hidden = true;
  emailForm.hidden = false;
  $("#emailSubmitBtn").textContent = firebaseConfigured
    ? "Email me a sign-in link"
    : "Send code";
  emailForm.email.focus();
});
$("#authLink").addEventListener("click", (e) => {
  if (!user) return;
  e.preventDefault();
  if (firebaseConfigured) {
    firebaseReady.then((sdk) => {
      if (sdk && firebaseAuth) sdk.signOut(firebaseAuth);
    });
  } else {
    user = "";
    reviewerMode = false;
    try {
      sessionStorage.removeItem(SESS);
    } catch (err) {}
    toast("Logged out.");
  }
  if (location.hash !== "#home") location.hash = "#home";
  else route();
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

if (!firebaseConfigured) {
  reports = load();
  loadReportsFromBackend();
}
route();
