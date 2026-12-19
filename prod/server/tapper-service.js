// Отдельный процесс тапалки Royal Tap (Олег 09.12: «тапалку — в отдельный процесс, чтобы привлечь много людей»).
// Тот же код маршрутов (routes/tapper.js), та же база, но свои ядро и пул соединений — тапы не тормозят игру.
// nginx шлёт сюда /api/tapper/*, а если этот процесс недоступен — в основную игру (там маршруты тоже есть).
import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { tapperAuth } from './middleware/tapper-auth.js';
import tapperRoutes, { boostFulfilRouter } from './routes/tapper.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '64kb' }));

app.get('/api/tapper-health', (req, res) => res.json({ ok: true, proc: 'tapper', up: Math.round(process.uptime()) }));

const limiter = rateLimit({
  windowMs: 60 * 1000, max: Number(process.env.RATE_LIMIT_TAPPER || 240),
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many requests, try again later' },
});
app.use('/api/tapper/boost/fulfil', boostFulfilRouter); // callback хаба CrownPay (по ключу, без Telegram-входа)
app.use('/api/tapper', tapperAuth, limiter, tapperRoutes);

const port = Number(process.env.TAPPER_PORT || 3002);
app.listen(port, () => console.log(`[tapper-service] listening :${port} (standalone=${process.env.TAPPER_STANDALONE === '1'})`));
process.on('unhandledRejection', (e) => console.error('[tapper-service] unhandled', e && e.message));
