import { Injectable, Logger } from '@nestjs/common';
import { ConsultasPdoLegado, type SesionLegado } from '@erp/database';
import {
  acumularPuntosFidelizacion,
  aplicarCupon,
  candadoPagos,
  cerrarFactura,
  cerrarFacturaCredito,
  crearFacturaHeader,
  insertarCoordenadas,
  insertarDomicilio,
  numerarFactura,
  recalcularTotalesFactura,
  registrarEventoFactura,
  registrarPago,
  upsertExtrafieldsFactura,
  validarAperturaCaja,
} from './venta-pos-pasos.js';
import { crearLineasFactura } from './venta-pos-lineas.js';
import {
  candadoTareaFactura,
  encolarTarea,
  mensajeErrorSql,
  procesarAsientos,
  procesarJsonDian,
} from './venta-pos-tareas.js';
import { candadoDeVenta, type ResultadoVentaPos } from './venta-pos.repositorio.js';

/** Nombres de los 50 parámetros de `sp_pos_validar_factura_pos`, en orden. */
export const PARAMETROS_VALIDAR_FACTURA_POS = [
  'fk_facture',
  'fecha',
  'socid',
  'employee_id',
  'pos_source',
  'note_private',
  'nivel_precio_global',
  'cash_id',
  'lineas',
  'metodos_pago',
  'tipo_fac',
  'ref_local',
  'efectivo',
  'regreso',
  'modo',
  'tipo_numeracion',
  'from_app',
  'ref_local_apertura',
  'direccion_entrega',
  'telefono_entrega',
  'detalle_entrega',
  'numero_bolsas',
  'fk_tipo_domicilio',
  'lat',
  'lng',
  'id_coupon',
  'total_field',
  'eliminar_item',
  'es_cotizacion',
  'autorizacion',
  'app',
  'fecha_pos',
  'tuvo_error',
  'detalle_error',
  'numeracion_local',
  'num_fac_local',
  'consecutivo_local',
  'cufe_local',
  'qr_local',
  'resolucion_local',
  'resolucion_numero_local',
  'software_id_local',
  'fecha_factura_local',
  'note_public',
  'desbloquear',
  'lineas_calculadas',
  'retefuente',
  'reteica',
  'reteiva',
  'nota_facturacion',
] as const;

type Nombre = (typeof PARAMETROS_VALIDAR_FACTURA_POS)[number];
type Parametros = Record<Nombre, unknown>;

/** Resultado del cuerpo de la venta (tmp_resultado_crear_ticket_v1 del procedimiento). */
interface ResultadoTicket {
  idFactura: number | null;
  ref: string | null;
  totalHt: unknown;
  totalTva: unknown;
  status: number;
  message: string;
  statusAsientos: unknown;
  messageAsientos: unknown;
}

/** Error de SQL dentro del cuerpo: el EXIT HANDLER de sp_pos_crear_ticket_v1. */
class ErrorSqlVenta extends Error {}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
/** Texto de un valor escalar de MySQL (NULL → ''). */
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

/**
 * Venta POS orquestada desde TypeScript: port de `sp_pos_validar_factura_pos`
 * y de la rama "venta nueva" de `sp_pos_crear_ticket_v1`, que sigue llamando a
 * los mismos subprocedimientos (líneas, totales, cupón, pagos, extrafields,
 * domicilio, cierre, puntos, asientos, eventos y JSON DIAN) y ejecuta las mismas
 * sentencias de stock. La actualización de una cotización existente
 * (`p_fk_facture` > 0) sigue en el procedimiento.
 *
 * Diferencias con el procedimiento (docs/analisis-venta-pos.md):
 * - H1: el número se toma con un candado por resolución (GET_LOCK) alrededor del
 *   cálculo y del encabezado: no hay choques 1062 ni la cascada de hasta 30
 *   reintentos con SLEEP (se conserva un reintento por si apipos numera a la vez);
 * - H7: el upsert de stock usa `AS nuevo … reel + nuevo.reel` en vez de
 *   `VALUES(reel)` (obsoleto en MySQL 9: ocultaba el error real);
 * - H8: un deadlock en el cuerpo lanza la excepción (el servicio reintenta la
 *   venta completa) en vez de devolverse como AUTH_ERROR.
 */
@Injectable()
export class VentaPosNativa {
  private readonly logger = new Logger(VentaPosNativa.name);

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async validar(valores: unknown[], refLocal: string): Promise<ResultadoVentaPos> {
    const p = Object.fromEntries(
      PARAMETROS_VALIDAR_FACTURA_POS.map((n, i) => [n, valores[i] ?? null]),
    ) as Parametros;
    return this.consultas.sesion(async (s) => {
      await s.bloquear(candadoDeVenta(refLocal));
      try {
        return await this.validarFacturaPos(s, p, valores);
      } finally {
        await s.soltar(candadoDeVenta(refLocal));
      }
    });
  }

  /** Port de sp_pos_validar_factura_pos. */
  private async validarFacturaPos(
    s: SesionLegado,
    p: Parametros,
    valores: unknown[],
  ): Promise<ResultadoVentaPos> {
    const responder = async (reason: string, json: string, args: unknown[]) => {
      const [f] = await s.filas(`SELECT ${json} AS j`, args);
      return { reason, responseJson: txt(f?.j) };
    };
    const requerido = (mensaje: string) =>
      responder('REQUIRED_FIELD', "JSON_OBJECT('error', ?)", [mensaje]);

    // Validaciones con las mismas conversiones de tipo que el procedimiento.
    const [chk] = await s.filas(
      `SELECT IFNULL(CAST(? AS SIGNED), 0) <= 0 AS sin_cliente, IFNULL(CAST(? AS SIGNED), 0) <= 0 AS sin_empleado,
              CAST(IFNULL(?, '0') AS UNSIGNED) NOT IN (1, 2, 3) AS tipo_invalido,
              (? IS NULL OR JSON_LENGTH(?) = 0) AS sin_lineas,
              TRIM(IFNULL(?, '')) AS ref_local, IFNULL(CAST(? AS SIGNED), 0) AS fk_facture,
              LOWER(IFNULL(?, '')) AS modo`,
      [p.socid, p.employee_id, p.tipo_fac, p.lineas, p.lineas, p.ref_local, p.fk_facture, p.modo],
    );
    if (num(chk.sin_cliente)) return requerido("El campo 'customerId' es obligatorio.");
    if (num(chk.sin_empleado)) return requerido("El campo 'employeeId' es obligatorio.");
    if (num(chk.tipo_invalido)) return requerido("El campo 'tipo_fac' debe ser 1, 2 o 3.");
    if (num(chk.sin_lineas)) {
      return requerido(
        "El campo 'lines' es obligatorio y debe ser un arreglo con al menos un elemento.",
      );
    }
    let refLocal = txt(chk.ref_local);
    const fkOriginal = num(chk.fk_facture);
    const modo = txt(chk.modo);
    let fkFacture: number | null = p.fk_facture === null ? null : fkOriginal;

    if (refLocal !== '') {
      const [e] = await s.filas(
        'SELECT fk_object FROM llx_facture_extrafields WHERE ref_local = ? LIMIT 1',
        [refLocal],
      );
      if (e) {
        const extraFk = num(e.fk_object);
        if (fkOriginal <= 0 && modo !== 'provisional') {
          const [f] = await s.filas('SELECT ref FROM llx_facture WHERE rowid = ?', [extraFk]);
          const ref = typeof f?.ref === 'string' ? f.ref : null;
          if (ref !== null && !ref.startsWith('(PROV')) {
            return responder(
              'OK',
              "JSON_OBJECT('error', 1, 'message', 'Factura ya validada previamente.', 'idFactura', ?, 'referencia', ?)",
              [extraFk, ref],
            );
          }
        }
        fkFacture = extraFk;
      }
    }

    // Actualizar una cotización existente: sigue en el procedimiento (todavía
    // no se escribió nada en esta sesión, así que se le pasa la venta tal cual).
    if (fkFacture !== null && fkFacture > 0) {
      const marcadores = valores.map(() => '?').join(', ');
      const resultados = await s.filas(`CALL sp_pos_validar_factura_pos(${marcadores})`, valores);
      const fila = (resultados as unknown[])
        .flat()
        .find(
          (x): x is Record<string, unknown> => x !== null && typeof x === 'object' && 'reason' in x,
        );
      return {
        reason: typeof fila?.reason === 'string' ? fila.reason : null,
        responseJson: typeof fila?.response_json === 'string' ? fila.response_json : null,
      };
    }

    if (refLocal === '' && modo === 'provisional') {
      const [g] = await s.filas(
        "SELECT CONCAT(?, '-COT-', DATE_FORMAT(NOW(3), '%Y%m%d%H%i%s%f'), '-ERP') AS r",
        [p.employee_id],
      );
      refLocal = txt(g.r);
    }
    if (refLocal === '') return requerido("El campo 'refLocal' es obligatorio.");

    await s.ejecutar("SET @pos_nota_facturacion = NULLIF(TRIM(?), '')", [p.nota_facturacion]);
    let r: ResultadoTicket;
    try {
      r = await this.crearTicket(s, p, refLocal);
    } finally {
      await s.ejecutar('SET @pos_nota_facturacion = NULL');
    }

    await s.ejecutar(
      'UPDATE llx_societe_extrafields SET autorizacion_credito = 0 WHERE fk_object = ?',
      [p.socid],
    );
    if (r.status !== 1 || r.idFactura === null) {
      // p_fk_facture es NULL/0 en una venta nueva: no se marca en_pedido.
      const mensaje = r.message;
      void modo;
      const [aut] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 0 AS sin', [
        p.autorizacion,
      ]);
      if (num(aut.sin) && mensaje.includes('Facturas vencidas')) {
        const [json] = await s.llamar('sp_pos_facturas_vencidas', [p.socid], 1);
        return responder(
          'FACTURAS_VENCIDAS',
          "JSON_OBJECT('error', 'El cliente tiene facturas vencidas, no se puede confirmar el pedido.', 'facturas_vencidas', CAST(IFNULL(?, JSON_ARRAY()) AS JSON))",
          [json],
        );
      }
      if (num(aut.sin) && mensaje.includes('supera el cupo disponible')) {
        const [json] = await s.llamar('sp_pos_estado_cupo_credito', [p.socid], 1);
        return responder(
          'CUPO_EXCEDIDO',
          "JSON_MERGE_PATCH(JSON_OBJECT('error', ?), CAST(IFNULL(?, JSON_OBJECT()) AS JSON))",
          [mensaje, json],
        );
      }
      const args = [r.idFactura, r.ref, r.status, r.message];
      const cuerpo = "JSON_OBJECT('idFactura', ?, 'ref', ?, 'status', ?, 'message', ?)";
      if (mensaje.includes('Duplicate entry') && mensaje.includes('idx_facture_uk_facnumber')) {
        return responder('DUPLICATE_NUMBERING', cuerpo, args);
      }
      return responder(r.status === 0 ? 'REJECTED' : 'AUTH_ERROR', cuerpo, args);
    }

    if (modo !== 'provisional')
      await s.llamar('sp_pos_asignar_idresolucion_factura', [r.idFactura]);
    const [ret] = await s.filas(
      `SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS desbloquear, NULLIF(TRIM(?), '') IS NOT NULL AS nota`,
      [p.desbloquear, p.nota_facturacion],
    );
    if (
      num(ret.desbloquear) ||
      p.retefuente !== null ||
      p.reteica !== null ||
      p.reteiva !== null ||
      num(ret.nota)
    ) {
      await s.ejecutar(
        `UPDATE llx_facture_extrafields
            SET bloqueo_usuario = IF(IFNULL(?, 0) = 1, 0, bloqueo_usuario),
                retefuente = IFNULL(?, retefuente), reteica = IFNULL(?, reteica), reteiva = IFNULL(?, reteiva),
                nota_facturacion = IFNULL(NULLIF(TRIM(?), ''), nota_facturacion)
          WHERE fk_object = ?`,
        [p.desbloquear, p.retefuente, p.reteica, p.reteiva, p.nota_facturacion, r.idFactura],
      );
    }
    if (modo === 'provisional') {
      return responder(
        'OK',
        "JSON_OBJECT('status', 1, 'message', 'OK', 'idFactura', ?, 'refLocal', ?)",
        [r.idFactura, refLocal],
      );
    }
    const [loc] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS local', [
      p.numeracion_local,
    ]);
    if (num(loc.local)) {
      return responder(
        'OK',
        "JSON_OBJECT('success', CAST(TRUE AS JSON), 'idFactura', ?, 'num_referencia', ?, 'statusAsientos', ?, 'messageAsientos', ?)",
        [r.idFactura, r.ref, r.statusAsientos, r.messageAsientos],
      );
    }
    return responder(
      'OK',
      "JSON_OBJECT('error', 1, 'message', IFNULL(?, 'OK'), 'idFactura', ?, 'referencia', ?, 'statusAsientos', ?, 'messageAsientos', ?)",
      [r.message, r.idFactura, r.ref, r.statusAsientos, r.messageAsientos],
    );
  }

  /** Port de la rama "venta nueva" (p_fk_facture vacío) de sp_pos_crear_ticket_v1. */
  private async crearTicket(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
  ): Promise<ResultadoTicket> {
    const r: ResultadoTicket = {
      idFactura: null,
      ref: null,
      totalHt: null,
      totalTva: null,
      status: 1,
      message: '',
      statusAsientos: null,
      messageAsientos: null,
    };
    const fallar = (mensaje: string) => {
      r.status = 2;
      r.message = mensaje;
      r.idFactura = null;
      return r;
    };
    let headerSeparado = false;
    const liberar = async () => {
      if (headerSeparado && r.idFactura !== null) {
        await s.llamar('sp_pos_ticket_liberar_numero_interna', [r.idFactura], 2);
      }
    };
    /** Corre un paso del cuerpo; un error de SQL hace lo del EXIT HANDLER del procedimiento. */
    const paso = async <T>(trabajo: () => Promise<T>): Promise<T> => {
      try {
        return await trabajo();
      } catch (error) {
        const e = error as { code?: string; sqlState?: string; sqlMessage?: string };
        if (e.sqlState === undefined) throw error;
        // H8: un deadlock o un lock wait timeout se reintenta completo desde el servicio.
        if (e.code === 'ER_LOCK_DEADLOCK' || e.code === 'ER_LOCK_WAIT_TIMEOUT') {
          await s.deshacer();
          await liberar();
          throw error;
        }
        await s.deshacer();
        await liberar();
        throw new ErrorSqlVenta(`Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`);
      }
    };

    try {
      return await this.cuerpoTicket(s, p, refLocal, r, fallar, liberar, paso, (v) => {
        headerSeparado = v;
      });
    } catch (error) {
      if (error instanceof ErrorSqlVenta) return fallar(error.message);
      throw error;
    }
  }

  private async cuerpoTicket(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
    r: ResultadoTicket,
    fallar: (m: string) => ResultadoTicket,
    liberar: () => Promise<void>,
    paso: <T>(t: () => Promise<T>) => Promise<T>,
    marcarHeaderSeparado: (v: boolean) => void,
  ): Promise<ResultadoTicket> {
    // Idempotencia (venta tipo 0 con ese ref_local; el candado de la venta la protege).
    const [existente] = await paso(() =>
      s.filas(
        `SELECT f.rowid, f.ref, f.total_ht, f.total_tva FROM llx_facture_extrafields fe
           JOIN llx_facture f ON f.rowid = fe.fk_object AND f.type = 0
          WHERE fe.ref_local = ? LIMIT 1`,
        [refLocal],
      ),
    );
    if (existente) {
      r.idFactura = num(existente.rowid);
      r.ref = txt(existente.ref);
      r.totalHt = existente.total_ht;
      r.totalTva = existente.total_tva;
      r.message = 'ref_local duplicada, retornando ticket existente';
      return r;
    }
    // LOWER(IFNULL(p_modo, 'normal')): NULL es normal, '' es inválido.
    const [mt] = await s.filas("SELECT LOWER(IFNULL(?, 'normal')) AS m, ? AS crudo", [
      p.modo,
      p.modo,
    ]);
    const modoFinal = txt(mt.m);
    if (!['normal', 'borrador', 'provisional'].includes(modoFinal)) {
      return fallar(
        `p_modo invalido [${txt(mt.crudo)}]. Valores validos: normal, borrador, provisional`,
      );
    }

    // Métodos de pago y categoría de cada cuenta (UPPER(label) de la primera
    // categoría). Como en el procedimiento, si la cuenta no existe la categoría
    // queda con el valor anterior (SELECT … INTO sin filas no cambia la variable).
    const metodos = await paso(() =>
      s.filas(
        `SELECT jt.idMetodo, jt.valor, jt.metodo_json,
                (SELECT UPPER(IFNULL(c.label, '')) FROM llx_bank_account ba
                   LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid
                   LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie
                  WHERE ba.rowid = jt.idMetodo LIMIT 1) AS categoria,
                EXISTS (SELECT 1 FROM llx_bank_account ba WHERE ba.rowid = jt.idMetodo) AS existe
           FROM JSON_TABLE(?, '$[*]' COLUMNS (idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor',
                metodo_json JSON PATH '$')) jt`,
        [p.metodos_pago],
      ),
    );
    let categoria: string | null = null;
    const categorias = metodos.map((m) => {
      if (num(m.existe)) categoria = txt(m.categoria);
      return categoria;
    });
    const esCredito = categorias.includes('CREDITO');
    // El ciclo de pagos reutiliza la misma variable: arranca con la última categoría.
    const categoriasPagos = metodos.map((m) => {
      if (num(m.existe)) categoria = txt(m.categoria);
      return categoria;
    });
    if (esCredito && modoFinal !== 'normal') {
      return fallar('Venta a credito solo soportada en modo normal');
    }
    let condReglement = 0;
    if (esCredito) {
      const [c] = await paso(() =>
        s.filas(
          `SELECT IFNULL(NULLIF(IFNULL((SELECT cond_reglement FROM llx_societe WHERE rowid = ?), 0), 0),
                         (SELECT CAST(value AS UNSIGNED) FROM llx_const WHERE name = 'POS_TERMINOS_PAGO_DEFAULT' AND entity = 1 LIMIT 1)) AS c`,
          [p.socid],
        ),
      );
      condReglement = num(c.c);
      if (condReglement === 0) {
        return fallar(
          'Venta a credito requiere terminos de pago. Configure los terminos en la ficha del cliente o en la configuracion del modulo POS.',
        );
      }
    }

    // Stock (si no se permiten ventas sin stock).
    const [sinStock] = await paso(() =>
      s.filas(
        "SELECT (SELECT value FROM llx_const WHERE name = 'VENTAS_SIN_STOCK' AND entity = 1 LIMIT 1) IS NULL AS revisar",
      ),
    );
    if (num(sinStock.revisar)) {
      const lineas = await paso(() =>
        s.filas(
          `SELECT jt.idProduct, jt.cant,
                  (SELECT IFNULL(fk_product_type, 0) FROM llx_product WHERE rowid = jt.idProduct) AS tipo,
                  (SELECT CAST(IFNULL(lps.reel, 0) AS SIGNED) FROM llx_product_stock lps
                     LEFT JOIN llx_pos_cash lpc ON lpc.fk_warehouse = lps.fk_entrepot
                    WHERE lps.fk_product = jt.idProduct AND lpc.rowid = ? LIMIT 1) AS disponible,
                  EXISTS (SELECT 1 FROM llx_product_stock lps LEFT JOIN llx_pos_cash lpc ON lpc.fk_warehouse = lps.fk_entrepot
                           WHERE lps.fk_product = jt.idProduct AND lpc.rowid = ?) AS hay
             FROM JSON_TABLE(?, '$[*]' COLUMNS (idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant')) jt`,
          [p.cash_id, p.cash_id, p.lineas],
        ),
      );
      let disponible: number | null = null;
      const faltantes: string[] = [];
      for (const l of lineas) {
        // `(SELECT tipo) = 0`: un producto inexistente (NULL) no se revisa.
        if (l.tipo === null || num(l.tipo) !== 0) continue;
        if (num(l.hay)) disponible = num(l.disponible);
        const cant = txt(l.cant);
        if ((disponible ?? 0) < Number(cant)) {
          faltantes.push(
            `producto id ${txt(l.idProduct)} (disponible ${disponible ?? 0}, solicitado ${cant})`,
          );
        }
      }
      if (faltantes.length > 0) return fallar(`Stock insuficiente: ${faltantes.join(', ')}`);
    }

    const [apertura, stApertura, msgApertura] = await paso(() =>
      validarAperturaCaja(s, p.from_app ?? 0, p.ref_local_apertura, p.cash_id),
    );
    if (num(stApertura) !== 1) return fallar(txt(msgApertura));
    const idApertura = num(apertura);

    const modoReglement = metodos[0]?.idMetodo ?? null;
    const [statut, paye] = modoFinal === 'normal' ? (esCredito ? [1, 0] : [2, 1]) : [0, 0];
    const condHeader = esCredito ? condReglement : 1;
    const header = (ref: string | null) =>
      crearFacturaHeader(s, {
        ref,
        socid: p.socid,
        posSource: p.pos_source,
        modeReglement: modoReglement,
        condReglement: condHeader,
        notePrivate: p.note_private,
        employeeId: p.employee_id,
        fkStatut: statut,
        paye,
        type: 0,
        notePublic: p.note_public ?? '',
        fecha: p.fecha,
      });
    const [loc] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS local', [
      p.numeracion_local,
    ]);

    let refHeader: string | null = null;
    if (modoFinal === 'provisional') {
      await s.iniciar();
      const [id, ref, st, msg] = await paso(() => header(null));
      if (num(st) !== 1) {
        await s.deshacer();
        return fallar(txt(msg));
      }
      r.idFactura = num(id);
      r.ref = txt(ref);
    } else if (num(loc.local)) {
      refHeader = p.num_fac_local === null ? null : txt(p.num_fac_local);
      await s.iniciar();
      const [id, ref, st, msg] = await paso(() => header(refHeader));
      if (num(st) !== 1) {
        await s.deshacer();
        return fallar(txt(msg));
      }
      r.idFactura = num(id);
      r.ref = txt(ref);
      await s.confirmar();
      marcarHeaderSeparado(true);
      await s.iniciar();
    } else {
      // H1: candado por resolución alrededor del cálculo del número y el encabezado.
      const [res] = await paso(() =>
        s.filas(
          `SELECT CASE IFNULL(?, 2) WHEN 1 THEN fk_resolucion_factura WHEN 3 THEN fk_resolucion_borrador
                  ELSE fk_resolucion_pos END AS id FROM llx_pos_cash WHERE rowid = ?`,
          [p.tipo_numeracion, p.cash_id],
        ),
      );
      const idResolucion = res?.id ?? null;
      const candado = `numeracion-pos:${txt(p.tipo_numeracion ?? 2)}:${txt(idResolucion)}`;
      await s.bloquear(candado, 30);
      try {
        for (let intento = 1; ; intento++) {
          const [ref, st, msg] = await paso(() =>
            numerarFactura(s, p.tipo_numeracion ?? 2, 0, idResolucion),
          );
          if (num(st) !== 1) return fallar(txt(msg));
          r.ref = txt(ref);
          refHeader = r.ref;
          await s.iniciar();
          try {
            const [id, refFinal, stH, msgH] = await header(refHeader);
            if (num(stH) !== 1) {
              await s.deshacer();
              return fallar(txt(msgH));
            }
            r.idFactura = num(id);
            r.ref = txt(refFinal);
            await s.confirmar();
            break;
          } catch (error) {
            // Choque con un número tomado fuera de este candado (apipos numerando a la vez).
            if ((error as { errno?: number }).errno !== 1062) {
              return await paso(() => Promise.reject(error as Error));
            }
            await s.deshacer();
            if (intento >= 30) {
              return fallar(
                'No se pudo asignar un número de factura tras varios intentos (alta concurrencia) - intente de nuevo',
              );
            }
          }
        }
      } finally {
        await s.soltar(candado);
      }
      await paso(async () => {
        const [ex] = await s.filas(
          'SELECT EXISTS (SELECT 1 FROM llx_facture_extrafields WHERE fk_object = ?) AS hay',
          [r.idFactura],
        );
        if (num(ex.hay)) {
          await s.ejecutar(
            'UPDATE llx_facture_extrafields SET idresolucion = ? WHERE fk_object = ?',
            [idResolucion, r.idFactura],
          );
        } else {
          await s.ejecutar(
            'INSERT INTO llx_facture_extrafields (fk_object, idresolucion) VALUES (?, ?)',
            [r.idFactura, idResolucion],
          );
        }
      });
      marcarHeaderSeparado(true);
      await s.iniciar();
    }
    const idFactura = r.idFactura;

    // Cuerpo de la venta (una transacción).
    const [stL, msgL] = await paso(() => crearLineasFactura(s, idFactura, p.lineas));
    if (num(stL) !== 1) {
      await s.deshacer();
      await liberar();
      return fallar(txt(msgL));
    }
    const [totalHt, totalTva, totalTtc] = await paso(() =>
      recalcularTotalesFactura(s, idFactura, modoFinal === 'normal'),
    );
    r.totalHt = totalHt;
    r.totalTva = totalTva;
    if (modoFinal === 'normal' && num(p.id_coupon) > 0) {
      const [, stC, msgC] = await paso(() =>
        aplicarCupon(s, p.id_coupon, p.total_field, idFactura),
      );
      if (num(stC) !== 1) {
        await s.deshacer();
        await liberar();
        return fallar(txt(msgC));
      }
    }

    /** Texto final de metodoPago para extrafields (null = el JSON de entrada normalizado). */
    let metodosTexto: unknown = null;
    /** Candados de consecutivo de pagos tomados (B33): se sueltan al confirmar. */
    const prefijosPago = new Set<string>();
    if (modoFinal === 'normal') {
      let efectivoId: unknown = null;
      // DECIMAL de MySQL: una suma con NULL queda NULL.
      let pagado: bigint | null = 0n;
      let credito: bigint | null = 0n;
      const sumar = (a: bigint | null, v: unknown) =>
        a === null || v === null || v === undefined ? null : a + decimal8(v);
      for (const [i, m] of metodos.entries()) {
        const cat = categoriasPagos[i];
        if (cat === 'EFECTIVO') efectivoId = m.idMetodo;
        else if (cat === 'CREDITO') credito = sumar(credito, m.valor);
        else {
          const [, stP, msgP, prefijoP] = await paso(() =>
            registrarPago(s, {
              idFactura,
              metodo: m.idMetodo,
              monto: m.valor,
              empleado: p.employee_id,
              override: null,
              statut: 1,
              fecha: p.fecha,
            }),
          );
          if (num(stP) !== 1) {
            await s.deshacer();
            await liberar();
            return fallar(txt(msgP));
          }
          if (prefijoP !== null) prefijosPago.add(prefijoP);
          pagado = sumar(pagado, m.valor);
        }
      }
      const restante =
        totalTtc === null || pagado === null || credito === null
          ? null
          : decimal8(totalTtc) - pagado - credito;
      if (efectivoId !== null && restante !== null && restante > 0n) {
        const [, stP, msgP, prefijoP] = await paso(() =>
          registrarPago(s, {
            idFactura,
            metodo: efectivoId,
            monto: aTexto8(restante),
            empleado: p.employee_id,
            override: null,
            statut: 1,
            fecha: p.fecha,
          }),
        );
        if (num(stP) !== 1) {
          await s.deshacer();
          await liberar();
          return fallar(txt(msgP));
        }
        if (prefijoP !== null) prefijosPago.add(prefijoP);
      }
      // JSON_ARRAYAGG y CAST … AS CHAR en la misma consulta: así los valores
      // conservan su tipo DECIMAL (8350.00000000), como en el procedimiento.
      const [mf] = await paso(() =>
        s.filas(
          `SELECT CAST(IFNULL((SELECT JSON_ARRAYAGG(JSON_SET(metodo_json, '$.valor', IF(idMetodo = 3, CAST(? AS DECIMAL(24,8)), valor)))
                                 FROM JSON_TABLE(?, '$[*]' COLUMNS (metodo_json JSON PATH '$', idMetodo INT PATH '$.idMetodo',
                                      valor DECIMAL(24,8) PATH '$.valor')) jt
                                WHERE NOT (idMetodo = 3 AND CAST(? AS DECIMAL(24,8)) <= 0)), CAST(? AS JSON)) AS CHAR) AS j`,
          [
            restante === null ? null : aTexto8(restante),
            p.metodos_pago,
            restante === null ? null : aTexto8(restante),
            p.metodos_pago,
          ],
        ),
      );
      metodosTexto = mf?.j ?? null;

      await paso(() => this.descontarStock(s, p, idFactura, idApertura, refHeader));
    }

    // CAST(IFNULL(final, p_metodos_pago) AS CHAR): fuera del modo normal, el JSON de entrada normalizado.
    if (metodosTexto === null) {
      const [mj] = await paso(() =>
        s.filas('SELECT CAST(CAST(? AS JSON) AS CHAR) AS j', [p.metodos_pago]),
      );
      metodosTexto = mj?.j ?? null;
    }
    await paso(() =>
      upsertExtrafieldsFactura(s, {
        idFactura,
        tipoFac: p.tipo_fac,
        metodoPagoJson: metodosTexto,
        efectivo: p.efectivo,
        regreso: p.regreso,
        fkApertura: idApertura,
        refLocal,
        fecha: p.fecha,
      }),
    );
    await paso(() =>
      insertarDomicilio(s, {
        idFactura,
        direccion: p.direccion_entrega,
        telefono: p.telefono_entrega,
        detalle: p.detalle_entrega,
        numeroBolsas: p.numero_bolsas,
        fkTipoDomicilio: p.fk_tipo_domicilio,
      }),
    );
    await paso(() =>
      insertarCoordenadas(s, {
        idFactura,
        employeeId: p.employee_id,
        fromApp: p.from_app ?? 0,
        lat: p.lat,
        lng: p.lng,
      }),
    );
    if (modoFinal === 'normal' && !esCredito) {
      await paso(() => cerrarFactura(s, idFactura, p.employee_id, p.fecha));
    } else if (modoFinal === 'normal') {
      await paso(() => cerrarFacturaCredito(s, idFactura, p.cash_id));
    }
    if (modoFinal === 'normal') {
      const [stF, msgF] = await paso(() =>
        acumularPuntosFidelizacion(
          s,
          idFactura,
          p.socid,
          totalHt === null || totalTva === null
            ? null
            : aTexto8(decimal8(totalHt) + decimal8(totalTva)),
        ),
      );
      if (num(stF) !== 1) {
        await s.deshacer();
        await liberar();
        return fallar(txt(msgF));
      }
    }
    const tipoFac = txt(p.tipo_fac);
    const conAsientos = modoFinal === 'normal' && ['1', '2', '3'].includes(tipoFac);
    const conJsonDian = tipoFac === '1' || tipoFac === '2';
    const local = num(loc.local)
      ? [
          p.cufe_local,
          p.qr_local,
          p.fecha_factura_local,
          p.num_fac_local,
          p.consecutivo_local,
          p.resolucion_local,
          p.resolucion_numero_local,
          p.software_id_local,
        ]
      : null;
    await paso(() =>
      modoFinal === 'normal'
        ? s.ejecutar(
            'UPDATE llx_facture_extrafields SET en_pedido = NULL, bloqueo_usuario = 0 WHERE fk_object = ?',
            [idFactura],
          )
        : s.ejecutar('UPDATE llx_facture_extrafields SET bloqueo_usuario = ? WHERE fk_object = ?', [
            p.employee_id,
            idFactura,
          ]),
    );
    // H3: la contabilidad y el JSON DIAN quedan encolados con la venta (o todo o nada).
    if (conAsientos) {
      await paso(() => encolarTarea(s, idFactura, 'asientos', { usuario: p.employee_id }));
    }
    // Un borrador o una cotización (PROV) no va a la DIAN: se arma en línea como en el
    // procedimiento (responde "referencia provisional"), pero no se reintenta.
    if (conJsonDian && modoFinal === 'normal') {
      await paso(() => encolarTarea(s, idFactura, 'json_dian', { tipoFac: p.tipo_fac, local }));
    }
    await paso(() => s.confirmar());
    for (const prefijo of prefijosPago) await s.soltar(candadoPagos(prefijo));

    // Después del COMMIT: la venta ya está guardada. Ningún error de aquí en adelante
    // la deshace ni se le devuelve al POS como venta fallida (B35).
    let enLinea = true;
    try {
      await s.bloquear(candadoTareaFactura(idFactura));
    } catch {
      // La cola la está procesando (casi imposible: espera 2 minutos); que termine ella.
      enLinea = false;
      this.logger.warn({ idFactura }, 'Tareas de la venta ocupadas: quedan en la cola');
    }
    try {
      if (conAsientos && !enLinea) {
        r.statusAsientos = 2;
        r.messageAsientos = 'Contabilización pendiente (en cola).';
      } else if (conAsientos) {
        // H3: los asientos salen de la transacción de la venta (los candados de stock,
        // pagos y numeración ya se soltaron) pero se ejecutan antes de responder, para
        // devolver statusAsientos/messageAsientos como el procedimiento.
        const a = await procesarAsientos(s, idFactura, p.employee_id);
        if (a.errorSql !== null) {
          this.logger.warn({ idFactura, error: a.errorSql }, 'Asientos de la venta en la cola');
        }
        r.statusAsientos = a.status;
        r.messageAsientos = a.mensaje;
      }
      if (modoFinal === 'normal') {
        await this.despuesDelCommit(s, idFactura, () =>
          registrarEventoFactura(s, {
            idFactura,
            socid: p.socid,
            usuario: p.employee_id,
            typeCode: 'AC_OTH_AUTO',
            code: 'AC_BILL_VALIDATE',
            label: `Factura ${r.ref ?? ''} validada`,
            note: null,
          }),
        );
        if (r.statusAsientos !== null && num(r.statusAsientos) !== 1) {
          await this.despuesDelCommit(s, idFactura, () =>
            registrarEventoFactura(s, {
              idFactura,
              socid: p.socid,
              usuario: p.employee_id,
              typeCode: 'AC_OTH',
              code: 'AC_OTH',
              label: `Factura ${r.ref ?? ''} guardada sin contabilizar`,
              note: r.messageAsientos,
            }),
          );
        }
      }
      r.status = 1;
      r.message = `OK (modo=${modoFinal}${esCredito ? ',credito' : ''})`;
      if (conJsonDian && enLinea) {
        const d = await procesarJsonDian(s, idFactura, p.tipo_fac, local);
        if (d.errorSql !== null) {
          this.logger.warn({ idFactura, error: d.errorSql }, 'JSON DIAN de la venta en la cola');
        }
      }
    } finally {
      await s.soltar(candadoTareaFactura(idFactura));
    }
    return r;
  }

  /**
   * Un paso posterior al COMMIT: si falla por SQL se registra y se sigue (la
   * venta ya está guardada; el procedimiento devolvía error al POS, B35).
   */
  private async despuesDelCommit(
    s: SesionLegado,
    idFactura: number,
    trabajo: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await trabajo();
    } catch (error) {
      const mensaje = mensajeErrorSql(error);
      if (mensaje === null) throw error;
      this.logger.warn({ idFactura, error: mensaje }, 'Paso posterior a la venta falló');
    }
  }

  /** Stock de la venta: mismas sentencias que el procedimiento (con el bloqueo ordenado). */
  private async descontarStock(
    s: SesionLegado,
    p: Parametros,
    idFactura: number,
    idApertura: number,
    ref: string | null,
  ): Promise<void> {
    let almacen = 0;
    if (idApertura > 0) {
      const [a] = await s.filas(
        'SELECT fk_warehouse FROM llx_integrospos_terminal_aperturacierre WHERE rowid = ?',
        [idApertura],
      );
      almacen = num(a?.fk_warehouse);
    }
    if (almacen <= 0) {
      const [c] = await s.filas('SELECT fk_warehouse FROM llx_pos_cash WHERE rowid = ?', [
        p.cash_id,
      ]);
      almacen = num(c?.fk_warehouse);
    }
    if (almacen <= 0) return;
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas');
    await s.ejecutar('CREATE TEMPORARY TABLE tmp_stock_lineas (idProduct INT, cant DECIMAL(24,8))');
    await s.ejecutar(
      `INSERT INTO tmp_stock_lineas SELECT jt.idProduct, fn_pos_stock_cant(jt.cant)
         FROM JSON_TABLE(?, '$[*]' COLUMNS (idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant')) jt
        WHERE jt.idProduct IS NOT NULL AND jt.cant > 0`,
      [p.lineas],
    );
    await s.ejecutar(
      `INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, fk_user_author, label, price, fk_origin, origintype, fk_projet)
       SELECT NOW(), idProduct, ?, -cant, 2, ?, CONCAT('Factura POS ', ?), 0, ?, 'facture', 0 FROM tmp_stock_lineas`,
      [almacen, p.employee_id, ref, idFactura],
    );
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado');
    await s.ejecutar(
      'CREATE TEMPORARY TABLE tmp_stock_agregado (idProduct INT PRIMARY KEY, total_cant DECIMAL(24,8))',
    );
    await s.ejecutar(
      'INSERT INTO tmp_stock_agregado SELECT idProduct, SUM(cant) FROM tmp_stock_lineas GROUP BY idProduct ORDER BY idProduct',
    );
    // Productos bloqueados en orden de id antes del upsert (ADR 0004, regla 3).
    await s.filas(
      `SELECT p.rowid FROM llx_product p WHERE p.rowid IN (SELECT idProduct FROM tmp_stock_agregado)
        ORDER BY p.rowid FOR UPDATE`,
    );
    // H7: alias de fila en vez de VALUES(reel) (obsoleto en MySQL 9).
    await s.ejecutar(
      `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel)
       SELECT * FROM (SELECT idProduct, ? AS almacen, -total_cant AS delta FROM tmp_stock_agregado) AS dt
       ON DUPLICATE KEY UPDATE reel = reel + dt.delta`,
      [almacen],
    );
    await s.ejecutar(
      `UPDATE llx_product p JOIN tmp_stock_agregado t ON t.idProduct = p.rowid
          SET p.stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = p.rowid)`,
    );
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado');
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas');
  }
}

/** DECIMAL(24,8) como entero de 1e-8 (sin flotantes). */
export function decimal8(v: unknown): bigint {
  const t = txt(v).trim() || '0';
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m) return BigInt(Math.round(Number(t) * 1e8));
  const frac = (m[3] ?? '').padEnd(8, '0').slice(0, 8);
  const valor = BigInt(m[2] === '' ? '0' : m[2]) * 100000000n + BigInt(frac === '' ? '0' : frac);
  return m[1] === '-' ? -valor : valor;
}

export function aTexto8(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const entero = a / 100000000n;
  const frac = (a % 100000000n).toString().padStart(8, '0');
  return `${neg ? '-' : ''}${entero}.${frac}`;
}
