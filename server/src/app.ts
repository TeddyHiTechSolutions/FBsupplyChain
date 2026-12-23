import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import authRoutes from './modules/auth/auth.routes.ts';
import orgRoutes from './modules/organization/org.routes.ts';
import productRoutes from './modules/products/products.routes.ts';
import warehouseRoutes from './modules/warehouses/warehouses.routes.ts';
import inventoryRoutes from './modules/inventory/inventory.routes.ts';
import procurementRoutes from './modules/procurement/procurement.routes.ts';
import transferRoutes from './modules/transfers/transfers.routes.ts';
import departmentRoutes from './modules/departments/departments.routes.ts';
import pharmacyRoutes from './modules/pharmacy/pharmacy.routes.ts';
import opticalRoutes from './modules/optical/optical.routes.ts';
import workshopRoutes from './modules/workshop/workshop.routes.ts';
import financeRoutes from './modules/finance/finance.routes.ts';
import approvalRoutes from './modules/approvals/approvals.routes.ts';
import reportRoutes from './modules/reports/reports.routes.ts';
import rbacRoutes from './modules/rbac/rbac.routes.ts';
import { errorHandler } from './middleware/errorHandler.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginResourcePolicy: false,
      frameguard: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, cb) => cb(null, origin || true),
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());

  // Basic CSRF / Origin guard for cookie-bearing auth mutations
  app.use('/api/auth/refresh', (req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin && host && !origin.includes(String(host)) && !req.headers['x-requested-with']) {
      res.status(403).json({ error: 'Cross-origin refresh blocked' });
      return;
    }
    next();
  });

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'opticare-erp', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/org', orgRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/warehouses', warehouseRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/procurement', procurementRoutes);
  app.use('/api/transfers', transferRoutes);
  app.use('/api/departments', departmentRoutes);
  app.use('/api/pharmacy', pharmacyRoutes);
  app.use('/api/optical', opticalRoutes);
  app.use('/api/workshop', workshopRoutes);
  app.use('/api/finance', financeRoutes);
  app.use('/api/approvals', approvalRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/rbac', rbacRoutes);

  app.use(errorHandler);
  return app;
}
