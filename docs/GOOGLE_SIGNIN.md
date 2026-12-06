# Setting up "Continue with Google"

VoiceCanvas signs people in with Google through its own backend (OAuth 2.0 Authorization
Code with PKCE). The browser never sees Google's tokens; after Google, it gets the same
session cookie as a password sign-in. Without the two settings below, the button is
hidden and everything else works.

## 1. Create the OAuth client (Google Cloud Console, once)
1. Open https://console.cloud.google.com/ and create a project (e.g. "VoiceCanvas").
2. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding/Audience):
   - App name "VoiceCanvas", your support email.
   - User type **External**. Leave it in **Testing**: up to 100 test users can sign in
     without Google reviewing the app. Add your own Google address (and anyone who will
     try it) under **Test users**.
   - Scopes: only `openid` and `email` (the defaults).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized redirect URIs** (exactly, no trailing slash):
     - `http://localhost:5173/api/auth/google/callback` (development)
     - `https://<your-domain>/api/auth/google/callback` (production, add it when you deploy)
   - Leave "Authorized JavaScript origins" empty: the browser doesn't call Google directly.
4. Copy the **Client ID** and **Client secret**.

## 2. Tell the backend
In `backend/.env` (git-ignored; never commit it):
```
VOICECANVAS_GOOGLE_CLIENT_ID=<client id>.apps.googleusercontent.com
VOICECANVAS_GOOGLE_CLIENT_SECRET=<client secret>
# The address people open the app at (default http://localhost:5173 in development):
# VOICECANVAS_PUBLIC_URL=https://<your-domain>
```
Restart the backend. The sign-in dialog now shows **Continue with Google**.

## How it behaves
- The first Google sign-in creates an account, or links to the account that already has the
  same email (Google must have verified it). After that the Google account is recognised
  by Google's stable id, even if its email changes.
- An account made with Google has no password; it signs in with Google.
- Cancelling on Google's page returns to the app with "Google sign-in was cancelled."; any
  other problem says "Couldn't sign in with Google. Try again." (details go to the server
  log, never to the page).
- Checks on the way back: `state` (against the cookie set at the start), the PKCE verifier,
  and the ID token's signature (Google's published keys), audience, issuer, expiry and nonce.

## Troubleshooting
- **"redirect_uri_mismatch" on Google's page:** the address in step 3 must match
  `<VOICECANVAS_PUBLIC_URL>/api/auth/google/callback` exactly (http vs https, port).
- **"Access blocked: app is in testing":** add that Google address under Test users.
