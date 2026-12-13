# Deploy in 2 minutes — Free, HTTPS, Shareable Link

## Option 1: Railway (easiest, recommended)

1. **Push to GitHub**:
   ```bash
   cd chat-app
   git init
   git add .
   git commit -m "initial"
   gh repo create code-chat --public --push
   ```

2. **Deploy**:
   - Go to [railway.app](https://railway.app) → "New Project" → "Deploy from GitHub repo"
   - Select your repo → Railway auto-detects Dockerfile → deploys
   - Wait ~60 seconds → you get `https://code-chat-production.up.railway.app`

3. **Share that URL** — done. Anyone opens it, creates/joins room, chats instantly.

---

## Option 2: Render (also free)

1. Push to GitHub (same as above)
2. Go to [render.com](https://render.com) → "New Web Service" → connect repo
3. Settings:
   - Build Command: `npm ci`
   - Start Command: `node server.js`
   - Environment: Node
4. Deploy → get `https://code-chat.onrender.com`

---

## Option 3: Fly.io (more control)

```bash
fly launch --dockerfile Dockerfile
fly deploy
# gives you https://<app-name>.fly.dev
```

---

## Option 4: Run locally (for testing)

```bash
cd chat-app
npm install
npm start
# open http://localhost:3000
```

---

## How it works for users

1. Open your deployed URL (e.g., `https://your-app.railway.app`)
2. Click **"create a new room"** → gets a 6-char code like `K7M9X2`
3. Send code to friend (text, WhatsApp, email)
4. Friend opens same URL, enters code, clicks **"Join Room"**
5. **Chat works instantly** — messages sync in real-time via WebSockets

---

## Tech details

- **Backend**: Node.js + Express + Socket.io (WebSockets + polling fallback)
- **Frontend**: Single HTML file, vanilla JS, ~15KB gzipped
- **Rooms**: In-memory, auto-cleanup when empty
- **History**: Last 200 messages per room (survives reconnects)
- **No database, no auth, no accounts** — zero friction
- **HTTPS by default** on all platforms above
- **Works on mobile, desktop, any browser**

---

## Customization

Edit `public/index.html` for UI changes, `server.js` for logic (rate limits, persistence, etc.).

To add persistence later: swap in-memory `rooms` Map for Redis (Railway/Render have managed Redis add-ons).