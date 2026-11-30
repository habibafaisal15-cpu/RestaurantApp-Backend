const serverless = require('serverless-http');

let handler;

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function getPathname(req) {
  const headers = req.headers || {};
  const candidates = [
    headers['x-invoke-path'],
    headers['x-forwarded-uri'],
    headers['x-vercel-forwarded-path'],
    req.url,
  ].filter(Boolean);

  for (const raw of candidates) {
    try {
      const pathname = new URL(String(raw), 'http://localhost').pathname;
      if (pathname && pathname !== '/api' && pathname !== '/api/') {
        return pathname;
      }
      if (pathname) return pathname;
    } catch {
      const pathname = String(raw).split('?')[0] || '/';
      if (pathname) return pathname;
    }
  }

  return '/';
}

module.exports = async function vercelHandler(req, res) {
  const pathname = getPathname(req);

  // Fast path — no Express/DB boot required
  if (pathname === '/api/v1/health' || pathname === '/health' || pathname === '/api/health') {
    return sendJson(res, 200, { success: true, message: 'API is running', runtime: 'vercel' });
  }

  try {
    if (!handler) {
      // Serverless-friendly pool: tiny + fail fast
      process.env.DB_CONNECT_TIMEOUT_MS =
        process.env.DB_CONNECT_TIMEOUT_MS || '8000';

      const app = require('../backend/src/app');
      handler = serverless(app, {
        binary: [
          'application/octet-stream',
          'image/*',
          'application/pdf',
        ],
      });
    }

    return handler(req, res);
  } catch (err) {
    console.error('Vercel handler boot failed:', err);
    return sendJson(res, 500, {
      success: false,
      message: err.message || 'API boot failed',
    });
  }
};
