import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.ADMIN_PORT || 3002;
const GAME_API = process.env.GAME_API || 'http://localhost:3001';

const BASIC_USER = process.env.BASIC_USER || 'admin';
const BASIC_PASS = process.env.BASIC_PASS || '';

if (BASIC_PASS) {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Basic ')) {
      res.set('WWW-Authenticate', 'Basic realm="Crownville Admin"');
      return res.status(401).send('Authentication required');
    }
    const decoded = Buffer.from(auth.slice(6), 'base64').toString();
    const [user, pass] = decoded.split(':');
    if (user === BASIC_USER && pass === BASIC_PASS) return next();
    res.set('WWW-Authenticate', 'Basic realm="Crownville Admin"');
    res.status(401).send('Invalid credentials');
  });
  console.log(`[admin] Basic Auth enabled (user: ${BASIC_USER})`);
}

app.post('/api/admin/upload', async (req, res) => {
  const targetUrl = `${GAME_API}/api/admin/upload`;
  try {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      const headers = {
        'content-type': req.headers['content-type'],
        'content-length': body.length,
      };
      if (req.headers.authorization) headers['authorization'] = req.headers.authorization;
      const upstream = await fetch(targetUrl, { method: 'POST', headers, body });
      const data = await upstream.json();
      const status = upstream.status === 401 ? 403 : upstream.status;
      res.status(status).json(data);
    });
  } catch (e) {
    res.status(502).json({ error: 'Upload failed: ' + e.message });
  }
});

app.use(express.json());

app.all('/api/admin/*', async (req, res) => {
  const targetUrl = `${GAME_API}${req.originalUrl}`;
  try {
    const fetchOptions = {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (req.headers.authorization) {
      fetchOptions.headers['Authorization'] = req.headers.authorization;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      fetchOptions.body = JSON.stringify(req.body);
    }
    const upstream = await fetch(targetUrl, fetchOptions);
    const data = await upstream.json();
    const status = upstream.status === 401 ? 403 : upstream.status;
    res.status(status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Game server unavailable: ' + e.message });
  }
});

app.get('/uploads/*', async (req, res) => {
  try {
    const upstream = await fetch(`${GAME_API}${req.originalUrl}`);
    if (!upstream.ok) return res.status(upstream.status).end();
    res.set('content-type', upstream.headers.get('content-type'));
    res.set('cache-control', 'public, max-age=86400');
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch {
    res.status(502).end();
  }
});

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  },
}));

app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Admin panel running on http://localhost:${PORT}`);
  console.log(`Proxying API to ${GAME_API}`);
});
