// Entorno de desarrollo en el servidor (no es producción):
//   pm2 start ecosystem.dev.config.cjs
// - erp-api-dev: API con recarga automática en :3101, compila en dist/dev (no toca dist/apps/api).
// - erp-web-dev: Angular con recarga automática en https://<ip>:3040, /api → :3101.
module.exports = {
  apps: [
    {
      name: 'erp-api-dev',
      cwd: __dirname,
      script: 'node_modules/.bin/nest',
      args: 'start api --watch -p apps/api/tsconfig.dev.json --rspackPath apps/api/rspack.dev.config.cjs',
      watch: false,
      autorestart: true,
      // Los trabajos en segundo plano corren solo en producción: dos instancias sobre la misma
      // base procesarían lo mismo dos veces.
      env: {
        PORT: '3101',
        ENV_FILE: `${__dirname}/tenants/mercaboy.env`,
        BLOQUEOS_TRABAJOS: 'false',
        DIAN_ENVIO_COLA: 'false',
        TIENDA_ENVIO_COLA: 'false',
        VENTA_POS_NATIVA: 'false',
      },
    },
    {
      name: 'erp-web-dev',
      cwd: `${__dirname}/apps/web`,
      script: 'node_modules/.bin/ng',
      args: 'serve --host 0.0.0.0 --port 3040 --ssl --proxy-config proxy.api-dev.json',
      watch: false,
      autorestart: true,
    },
  ],
};
