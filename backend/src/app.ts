import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import routes from './routes';
import admsRoutes from './modules/hr/adms';
import { requestId } from './middleware/request';
import { errorHandler, notFoundRoute } from './middleware/error';

// Money is bigint paise in the database; serialise as JSON numbers (safe below 2^53 paise)
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Standard middlewares
app.use(helmet());
app.use(cors({ origin: env.APP_URL, credentials: true }));
// Attendance machines (eSSL / ZKTeco ADMS) post plain text and carry no login: their own small API
app.use('/iclock', admsRoutes);
// Keep the raw bytes too: payment webhooks are signed over the exact body (design v2 Step 4b)
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
app.use(cookieParser());
app.use(requestId);

// Root route
app.get('/', (_req, res) => {
  res.json({ message: 'Welcome to AHEAD ERP API', docs: '/api/v1/health' });
});

// API routes
app.use('/api/v1', routes);

// Error handling middlewares
app.use(notFoundRoute);
app.use(errorHandler);

export default app;
