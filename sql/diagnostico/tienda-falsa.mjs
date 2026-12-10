/**
 * Tienda falsa para los comparadores de la tienda en línea (nunca la real): responde
 * GET /api/integracion/v1 y GET /api/integracion/v1/categorias con las categorías de la variable
 * CATEGORIAS (JSON). Escucha en 127.0.0.1 en el puerto PUERTO y avisa "listo" por la salida.
 *
 *   PUERTO=4398 CATEGORIAS='[{"slug":"despensa","nombre":"Despensa","subcategorias":[]}]' \
 *     node sql/diagnostico/tienda-falsa.mjs
 */
import http from 'node:http';

const categorias = JSON.parse(process.env.CATEGORIAS ?? '[]');
const puerto = Number(process.env.PUERTO ?? 4398);
http
  .createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (!(req.headers.authorization ?? '').startsWith('Bearer ')) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ ok: false, error: 'Falta la clave' }));
    }
    const ruta = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && ruta === '/api/integracion/v1') {
      return res.end(JSON.stringify({ ok: true, clave: 'Comparador', alcances: ['productos'] }));
    }
    if (req.method === 'GET' && ruta === '/api/integracion/v1/categorias') {
      return res.end(JSON.stringify({ ok: true, categorias }));
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: 'No existe' }));
  })
  .listen(puerto, '127.0.0.1', () => console.log('listo'));
