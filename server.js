import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '1mb' }));

// Server-side Gemini proxy when built-in workspace runtime is used (no client customApiKey)
app.post('/api/gemini', async (req, res) => {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      error: {
        message: 'Server GEMINI_API_KEY is not configured. Press [F9] to configure a Gemini API key.'
      }
    });
  }

  const { model, payload } = req.body || {};
  const safeModel = typeof model === 'string' && /^[a-zA-Z0-9._-]+$/.test(model)
    ? model
    : 'gemini-3-flash-preview';

  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: { message: 'Invalid Gemini request payload' } });
  }

  try {
    const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await upstreamRes.json().catch(() => ({}));
    return res.status(upstreamRes.status).json(data);
  } catch (err) {
    console.error('[Gemini Proxy Error]', err);
    return res.status(502).json({ error: { message: 'Upstream Gemini request failed' } });
  }
});

// Serve static assets from root
app.use(express.static(__dirname));

// SPA/HTML fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`ENIGMA-0 Terminal running at http://${HOST}:${PORT}`);
});
