/**
 * erp-node: documento DIAN armado, pdfDian (sin el binario) y enviarFactura
 * (comparar con comparar-documento-dian-apipos.php). Solo contra una copia.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { DocumentoDianRepositorio } =
  await import('../../libs/domain/src/facturacion/documento-dian.repositorio.js');
const { DocumentoDianService } =
  await import('../../libs/domain/src/facturacion/documento-dian.service.js');
const { EnvioFacturaService } =
  await import('../../libs/domain/src/facturacion/envio-factura.service.js');
const { validarEnv } = await import('../../libs/shared/src/config/env.schema.js');

const env = process.env;
if (!env.LEGACY_DB_NAME?.includes('prueba')) throw new Error('Solo contra una copia.');
const [metodo = 'documento', json = '{}'] = process.argv.slice(2);
const entrada = JSON.parse(json) as Record<string, unknown>;
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  charset: 'utf8mb4',
  timezone: 'local',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const valores = validarEnv(process.env) as unknown as Record<string, unknown>;
const config = new AppConfig({ get: (k: string) => valores[k] } as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const repo = new DocumentoDianRepositorio(new ConsultasPdoLegado(pool as never));
const docs = new DocumentoDianService(repo, constantes, config, new Reloj());
const envios = new EnvioFacturaService(docs, repo, constantes, config, new Reloj());
let resultado: unknown;
try {
  if (metodo === 'documento') {
    const d = await docs.armarDocumento(Number(entrada.idFactura));
    resultado = { ...d, resolucion: d.resolucion ?? [], validada: docs.validadaDian(d) };
  } else if (metodo === 'pdf') {
    const r = await docs.generar(entrada);
    resultado = { ...r, pdf: Buffer.from(r.pdf, 'base64').subarray(0, 5).toString() };
  } else {
    const r = await envios.enviar(entrada, 1);
    resultado = { _status: r.status, _cuerpo: r.cuerpo };
  }
} catch (e) {
  if (!(e instanceof HttpException)) throw e;
  resultado = { _status: e.getStatus(), _cuerpo: e.getResponse() };
}
console.log(phpJsonEncode(resultado));
await pool.end();
