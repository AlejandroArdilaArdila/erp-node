/**
 * Tienda falsa para el comparador del envío a la tienda (nunca la real). Imita lo que el motor usa
 * de la API de integración v1 y guarda cada petición, en orden, en el archivo REGISTRO (una línea
 * JSON por petición; las imágenes en base64 se guardan como su md5 y su tamaño).
 *
 *   GET  /productos?externalId=…|sku=…   200 {producto:{id}} si existe, si no 404
 *   POST /productos                      crea o actualiza; activo=false de uno que no existe → 422
 *   POST /productos/lote {items}         207 {resultados:[{indice, ok, status, accion, producto}]}
 *   GET  /clientes?externalId=…|correo=… 200 {cliente:{id}} si existe, si no 404
 *   POST /clientes                       {accion: creado|actualizado, cliente:{id}}
 *   POST /promociones                    {accion: creado|actualizado, promocion:{id}}
 *   DELETE /promociones/:externalId      200 si existe, si no 404
 *   cualquier otra ruta                  200 {ok:true}
 *
 * EXISTENTES: archivo JSON con [[externalId, sku o correo, id], …] de lo que ya está en la tienda.
 * FALLA: sku o correo que responde 503 (para probar los reintentos por red).
 *
 *   PUERTO=4397 REGISTRO=/tmp/x.jsonl EXISTENTES=/tmp/e.json node sql/diagnostico/tienda-falsa-envio.mjs
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';

const puerto = Number(process.env.PUERTO ?? 4397);
const registro = process.env.REGISTRO;
const falla = process.env.FALLA ?? '';
const fallaCorreo = process.env.FALLA_CORREO ?? '';
const porExterno = new Map();
const porSku = new Map();
for (const [ext, sku, id] of JSON.parse(readFileSync(process.env.EXISTENTES, 'utf8'))) {
  porExterno.set(ext, id);
  porSku.set(sku, id);
}

const md5 = (s) => createHash('md5').update(s).digest('hex');
const limpiar = (v) => {
  if (Array.isArray(v)) return v.map(limpiar);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      o[k] = k === 'base64' && typeof x === 'string' ? `md5:${md5(x)} (${x.length})` : limpiar(x);
    }
    return o;
  }
  return v;
};

/** Crea o actualiza un producto; devuelve el resultado del ítem. */
function producto(p) {
  if (p.sku === falla) return { ok: false, status: 503, error: 'Servicio no disponible' };
  const existe = porExterno.get(p.externalId) ?? porSku.get(p.sku);
  if (p.activo === false && existe === undefined) {
    return { ok: false, status: 422, error: 'El producto no existe' };
  }
  if (existe === undefined && !p.categoria) {
    return {
      ok: false,
      status: 422,
      error: 'Hay datos no válidos.',
      campos: { categoria: 'Obligatoria' },
    };
  }
  const id = existe ?? 900000 + Number(String(p.externalId).split('-').pop());
  porExterno.set(p.externalId, id);
  porSku.set(p.sku, id);
  return {
    ok: true,
    status: existe === undefined ? 201 : 200,
    accion: existe === undefined ? 'creado' : 'actualizado',
    producto: { id },
  };
}

http
  .createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => (cuerpo += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const ruta = url.pathname.replace('/api/integracion/v1', '') || '/';
      let datos = null;
      try {
        datos = cuerpo === '' ? null : JSON.parse(cuerpo);
      } catch {
        datos = cuerpo;
      }
      appendFileSync(
        registro,
        JSON.stringify({ metodo: req.method, ruta, consulta: url.search, cuerpo: limpiar(datos) }) +
          '\n',
      );
      const responder = (status, o) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(o));
      };
      if (!(req.headers.authorization ?? '').startsWith('Bearer ')) {
        return responder(401, { ok: false, error: 'Falta la clave' });
      }
      if (req.method === 'GET' && ruta === '/productos') {
        const ext = url.searchParams.get('externalId');
        const sku = url.searchParams.get('sku');
        const id = ext !== null ? porExterno.get(ext) : porSku.get(sku);
        return id === undefined
          ? responder(404, { ok: false, error: 'No existe' })
          : responder(200, { ok: true, producto: { id } });
      }
      if (req.method === 'POST' && ruta === '/productos') {
        const r = producto(datos);
        return responder(
          r.status,
          r.ok
            ? { ok: true, accion: r.accion, producto: r.producto }
            : { ok: false, error: r.error, campos: r.campos },
        );
      }
      if (req.method === 'POST' && ruta === '/productos/lote') {
        const resultados = datos.items.map((p, indice) => ({ indice, ...producto(p) }));
        return responder(207, { ok: true, resultados });
      }
      if (req.method === 'GET' && ruta === '/clientes') {
        const ext = url.searchParams.get('externalId');
        const id = ext !== null ? porExterno.get(ext) : porSku.get(url.searchParams.get('correo'));
        return id === undefined
          ? responder(404, { ok: false, error: 'No existe' })
          : responder(200, { ok: true, cliente: { id } });
      }
      const crear = (base, clave) => {
        const existe = porExterno.get(datos.externalId) ?? (clave ? porSku.get(clave) : undefined);
        const id = existe ?? base + Number(String(datos.externalId).split('-').pop());
        porExterno.set(datos.externalId, id);
        if (clave) porSku.set(clave, id);
        return { accion: existe === undefined ? 'creado' : 'actualizado', id };
      };
      if (req.method === 'POST' && ruta === '/clientes') {
        if (datos.correo === fallaCorreo)
          return responder(503, { ok: false, error: 'Servicio no disponible' });
        const r = crear(700000, datos.correo);
        return responder(r.accion === 'creado' ? 201 : 200, {
          ok: true,
          accion: r.accion,
          cliente: { id: r.id },
        });
      }
      if (req.method === 'POST' && ruta === '/promociones') {
        const r = crear(800000, null);
        return responder(200, { ok: true, accion: r.accion, promocion: { id: r.id } });
      }
      if (req.method === 'DELETE' && ruta.startsWith('/promociones/')) {
        const ext = decodeURIComponent(ruta.slice('/promociones/'.length));
        if (!porExterno.has(ext)) return responder(404, { ok: false, error: 'No existe' });
        porExterno.delete(ext);
        return responder(200, { ok: true });
      }
      return responder(200, { ok: true });
    });
  })
  .listen(puerto, '127.0.0.1', () => console.log('listo'));
