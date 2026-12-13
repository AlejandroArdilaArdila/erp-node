// Rspack de la API de desarrollo (PM2 erp-api-dev, puerto 3101): compila en dist/dev
// para no pisar dist/apps/api, que es el que corre producción (erp-node-mercaboy).
const { resolve } = require('node:path');

module.exports = (opciones) => ({
  ...opciones,
  output: { ...opciones.output, path: resolve(__dirname, '../../dist/dev') },
});
