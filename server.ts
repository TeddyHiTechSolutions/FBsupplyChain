import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { env } from './server/src/config/env.ts';
import { initDatabase } from './server/src/database/db.ts';
import { ensureStandardDepartmentsForAllOrgs } from './server/src/database/departmentHeadsSeed.ts';
import { consolidateAllOrgsToCentralMainStore } from './server/src/database/centralStoreSeed.ts';
import { syncRbacV2ForAllOrgs } from './server/src/database/rbacAuditSync.ts';
import { closeMysqlPool, isMysqlConfigured, testMysqlConnection } from './server/src/database/mysql.ts';
import { createApp } from './server/src/app.ts';

async function startServer() {
  initDatabase();
  ensureStandardDepartmentsForAllOrgs();
  consolidateAllOrgsToCentralMainStore();
  syncRbacV2ForAllOrgs();
  const app = createApp();
  const httpServer = http.createServer(app);

  if (env.nodeEnv !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const shutdown = () => {
    void closeMysqlPool().finally(() => {
      httpServer.close(() => process.exit(0));
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`OptiCare ERP listening on http://0.0.0.0:${env.port} (SQLite WAL: ${env.sqliteDbPath})`);
    if (isMysqlConfigured()) {
      void testMysqlConnection().then((status) => {
        if (status.connected) {
          console.log(
            `MySQL pool connected: ${status.host}:${status.port}/${status.database} (${status.serverVersion || 'MySQL'}, ${status.tableCount ?? 0} tables, ${status.latencyMs}ms)`,
          );
        }
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start OptiCare ERP server:', err);
  process.exit(1);
});
