# BugLens authentication and backend setup

BugLens uses Firebase Authentication for email sign-in links, Firebase Admin
to verify signed-in users on the server, and Cloud Firestore to store reports.
The previous demo-code login endpoint is not used by the new backend.

## 1. Configure Firebase Authentication

1. Create or open a Firebase project and register a Web app in **Project
   settings → Your apps**.
2. Copy its `apiKey`, `authDomain`, `projectId`, and `appId` into
   `firebase-config.js`, replacing the `REPLACE_...` placeholders.
3. In **Authentication → Sign-in method**, enable **Email/Password** and
   **Email link (passwordless sign-in)**.
4. In **Authentication → Settings → Authorized domains**, add `localhost` for
   local work and the deployed website's hostname for production.

The web app config is public client configuration. Do not put a service-account
private key in `firebase-config.js` or any browser file.

## 2. Configure Firestore

In the Firebase console, create a **Cloud Firestore** database in production
mode. The backend uses a `reports` collection. It creates it when the first
report is submitted.

## 3. Give the backend private Firebase credentials

Create a service account key for the same Firebase project. Keep the JSON file
outside the repository and never commit it. On macOS, from the BugLens folder,
set the path in the terminal before starting the app:

```sh
export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/firebase-service-account.json"
export FIREBASE_PROJECT_ID="your-firebase-project-id"
export REVIEWER_EMAILS="reviewer@your-domain.com"
npm start
```

Use comma-separated addresses for multiple reviewers. On a hosting provider,
set these as private environment variables instead of uploading the JSON file.
`FRONTEND_ORIGINS` should contain the exact website origin(s), separated by
commas. For example, a GitHub Pages project site uses the account's
`https://ACCOUNT.github.io` origin; do not include the repository path.

## 4. Run locally

Open `http://localhost:5001`. The sign-in link is emailed by Firebase. If it is
opened on a different browser or device, BugLens asks for the same email again.
The backend checks the signed-in identity and serves reporters only their own
reports; only addresses in `REVIEWER_EMAILS` can see the review queue or update
report status.

For local work with VS Code Live Server on port 5500, the API URL is set to
`http://localhost:5001` automatically. For a separately hosted frontend and
backend, set `apiBaseUrl` in `firebase-config.js` to the backend's HTTPS origin,
and set `FRONTEND_ORIGINS` on the backend to the frontend's exact origin.

## Notes

- The new backend stores reports in Firestore. Existing `reports.json` data is
  left untouched and is not automatically imported.
- The backend uses the Firebase Admin SDK to verify ID tokens. Never accept a
  user email or reviewer role supplied by the browser as proof of identity.
- Keep your service account JSON private. If it is exposed, revoke and rotate
  that key in Google Cloud immediately.
