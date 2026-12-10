import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { diferenciasCuenta, fotoCuenta, MEDIOS_PAGO_DIAN } from './bancos-auditoria.js';
import {
  BancosEdicionRepositorio,
  type CuentaGuardada,
  type DatosCuenta,
} from './bancos-edicion.repositorio.js';

/** dol_string_nospecial de Dolibarr: estos caracteres de la referencia pasan a "_". */
const ESPECIALES = /[ '`"\\/:*?<>|[\],;=°$]/g;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^-?\d{1,15}(\.\d{1,8})?$/;
/** Etiqueta del movimiento de saldo inicial ('(' . trans('InitialBankBalance') . ')' en es_CO). */
export const ETIQUETA_SALDO_INICIAL = '(Balance inicial)';

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v ?? '');
const entero = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => (v === null || v === undefined || v === '' ? 0 : Number(v)))
  .refine((v) => Number.isInteger(v) && Math.abs(v) <= 2_000_000_000, 'Debe ser un número entero');

const esquema = z
  .object({
    ref: z.string().trim().min(1, 'La referencia es obligatoria').max(12),
    etiqueta: z.string().trim().min(1, 'El nombre de la cuenta es obligatorio').max(50),
    tipo: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    moneda: z.string().trim().length(3).default('COP'),
    idPais: z.number().int().positive({ message: 'El país es obligatorio' }),
    idDepartamento: z.number().int().positive().nullish(),
    conciliable: z.boolean().default(true),
    url: z
      .string()
      .trim()
      .max(128)
      .nullish()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || /^https?:\/\/\S+$/i.test(v),
        'El sitio web debe empezar por http:// o https://',
      ),
    comentario: textoOpcional(5000),
    minimoPermitido: entero,
    minimoDeseado: entero,
    cuentaContable: z
      .string()
      .trim()
      .max(32)
      .nullish()
      .transform((v) => v ?? ''),
    idDiario: z.number().int().positive().nullish(),
    banco: textoOpcional(60),
    numero: textoOpcional(255),
    bic: textoOpcional(11),
    iban: textoOpcional(100),
    direccionBanco: textoOpcional(255),
    titular: textoOpcional(60),
    direccionTitular: textoOpcional(255),
    codigoPostalTitular: textoOpcional(25),
    ciudadTitular: textoOpcional(50),
    idPaisTitular: z.number().int().positive().nullish(),
    /** Campo de integros: 1 ingreso, 2 egreso, 3 ambos. */
    uso: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
    medioPagoDian: z
      .string()
      .nullish()
      .refine((v) => !v || v in MEDIOS_PAGO_DIAN, 'Medio de pago DIAN inválido')
      .transform((v) => v || null),
    idTerceroBanco: z.number().int().positive().nullish(),
    categorias: z.array(z.number().int().positive()).max(200).default([]),
    /** Solo al crear. */
    saldoInicial: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) =>
        v === null || v === undefined || v === '' ? '0' : String(v).trim().replace(',', '.'),
      )
      .refine((v) => DECIMAL.test(v), 'Saldo inicial inválido'),
    fechaSaldo: z.string().regex(FECHA, 'Fecha del saldo inicial inválida').nullish(),
  })
  .strict();
type Entrada = z.output<typeof esquema>;

function validar(entrada: unknown): Entrada {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  throw new BadRequestException({
    error:
      p?.code === 'custom' || p?.message?.includes(' ')
        ? p.message
        : `Dato inválido (${p?.path.join('.') ?? 'cuerpo'}).`,
  });
}

/**
 * Crear, editar, habilitar / deshabilitar y eliminar cuentas bancarias y cajas (la ficha de
 * integros, custom/integros/bank/card.php, con Account::create / update / delete de Dolibarr):
 * cuenta, saldo inicial (movimiento SOLD "(Balance inicial)"), campos de integros (uso, medio de
 * pago DIAN, tercero del banco), etiquetas y la auditoría global (módulo "bancos"). Permiso
 * banque.configurer (el controlador).
 *
 * Corrige integros / Dolibarr:
 *  - eliminar revisa todo lo que guarda la cuenta (movimientos, facturas, pedidos, recibos, egresos,
 *    notas, conciliaciones, salarios, comisiones del POS…); integros solo miraba facturas, recibos y
 *    egresos y podía dejar movimientos huérfanos (llx_bank no tiene llave foránea). Borra también el
 *    saldo inicial, que Dolibarr dejaba huérfano;
 *  - el sitio web debe ser http(s) (se muestra como enlace) y los campos se validan en la API;
 *  - cambiar la referencia de una cuenta con documentos se rechaza (Dolibarr renombra su carpeta;
 *    aquí no se mueven archivos);
 *  - todo en una transacción con la cuenta bloqueada, y la auditoría dentro de ella.
 */
@Injectable()
export class BancosEdicionService {
  constructor(
    private readonly repositorio: BancosEdicionRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
  ) {}

  async opciones() {
    return { ...(await this.repositorio.catalogos()), mediosPagoDian: MEDIOS_PAGO_DIAN };
  }

  departamentos(idPais: number) {
    return this.repositorio.departamentos(idPais);
  }

  cuentasContables(q: unknown) {
    const texto = typeof q === 'string' ? q.trim().slice(0, 50) : '';
    return this.repositorio.cuentasContables(texto, 50);
  }

  /** Valores guardados con la forma del formulario (para editar). */
  async formulario(actor: UsuarioAutenticado, id: number) {
    const c = await this.repositorio.cuenta(this.repositorio.ejecutorLectura(), id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    const f = c.fila;
    const num = (v: string | null) => (v === null || v === '' || Number(v) <= 0 ? null : Number(v));
    return {
      ref: f.ref ?? '',
      etiqueta: f.label ?? '',
      tipo: Number(f.courant ?? 0),
      moneda: f.currency_code ?? 'COP',
      idPais: num(f.fk_pays),
      idDepartamento: num(f.state_id),
      conciliable: Number(f.rappro ?? 1) === 1,
      url: f.url ?? '',
      comentario: f.comment ?? '',
      minimoPermitido: Number(f.min_allowed ?? 0),
      minimoDeseado: Number(f.min_desired ?? 0),
      cuentaContable: f.account_number ?? '',
      idDiario: num(f.fk_accountancy_journal),
      banco: f.bank ?? '',
      numero: f.number ?? '',
      bic: f.bic ?? '',
      iban: f.iban_prefix ?? '',
      direccionBanco: f.domiciliation ?? '',
      titular: f.proprio ?? '',
      direccionTitular: f.owner_address ?? '',
      codigoPostalTitular: f.owner_zip ?? '',
      ciudadTitular: f.owner_town ?? '',
      idPaisTitular: num(f.owner_country_id),
      uso: Number(f.tipo_cuenta ?? 2),
      medioPagoDian: f.medio_pago_dian ?? null,
      idTerceroBanco: num(f.tercero_banco),
      categorias: c.categorias,
      estado: Number(f.clos ?? 0),
    };
  }

  /** Valida referencias a catálogos y la cuenta contable obligatoria. */
  private async revisar(tx: LegacyEjecutor, e: Entrada, entity: number, id: number) {
    const ref = e.ref.replace(ESPECIALES, '_');
    if (await this.repositorio.refUsada(tx, ref, entity, id)) {
      throw new ConflictException({ error: `Ya existe una cuenta con la referencia ${ref}.` });
    }
    if (await this.repositorio.etiquetaUsada(tx, e.etiqueta, entity, id)) {
      throw new ConflictException({ error: `Ya existe una cuenta llamada "${e.etiqueta}".` });
    }
    const req = (await this.constantes.valores(['MAIN_BANK_ACCOUNTANCY_CODE_ALWAYS_REQUIRED'])).get(
      'MAIN_BANK_ACCOUNTANCY_CODE_ALWAYS_REQUIRED',
    );
    if (Number(req ?? 0) && !e.cuentaContable) {
      throw new BadRequestException({ error: 'La cuenta contable es obligatoria.' });
    }
    const checar: Array<
      [
        Parameters<BancosEdicionRepositorio['existe']>[1],
        string | number | null | undefined,
        string,
      ]
    > = [
      ['pais', e.idPais, 'El país no existe.'],
      ['departamento', e.idDepartamento, 'El departamento no existe.'],
      ['moneda', e.moneda, 'La moneda no existe.'],
      [
        'cuenta',
        e.cuentaContable || null,
        'La cuenta contable no existe o está inactiva en el PUC.',
      ],
      ['diario', e.idDiario, 'El diario contable no existe.'],
      ['pais', e.idPaisTitular, 'El país del titular no existe.'],
      ['tercero', e.idTerceroBanco, 'El tercero del banco no existe.'],
    ];
    for (const [que, valor, error] of checar) {
      if (
        valor !== null &&
        valor !== undefined &&
        !(await this.repositorio.existe(tx, que, valor))
      ) {
        throw new BadRequestException({ error });
      }
    }
    const categorias = await this.repositorio.categoriasValidas(tx, [...new Set(e.categorias)]);
    return { ref, categorias };
  }

  private datos(e: Entrada, ref: string, previo: CuentaGuardada | null): DatosCuenta {
    return {
      ref,
      label: e.etiqueta,
      courant: e.tipo,
      clos: previo ? Number(previo.clos ?? 0) : 0,
      rappro: e.conciliable ? 1 : 0,
      url: e.url,
      account_number: e.cuentaContable,
      fk_accountancy_journal: e.idDiario ?? null,
      bank: e.banco,
      // Campos de Francia que la ficha web no muestra: se conservan.
      code_banque: previo?.code_banque ?? '',
      code_guichet: previo?.code_guichet ?? '',
      number: e.numero,
      cle_rib: previo?.cle_rib ?? '',
      bic: e.bic,
      iban_prefix: e.iban,
      domiciliation: e.direccionBanco,
      pti_in_ctti: previo ? Number(previo.pti_in_ctti ?? 0) : 0,
      proprio: e.titular,
      owner_address: e.direccionTitular,
      owner_zip: e.codigoPostalTitular,
      owner_town: e.ciudadTitular,
      owner_country_id: e.idPaisTitular ?? null,
      currency_code: e.moneda.toUpperCase(),
      min_allowed: e.minimoPermitido,
      min_desired: e.minimoDeseado,
      comment: e.comentario,
      state_id: e.idDepartamento ?? null,
      fk_pays: e.idPais,
      ics: previo?.ics ?? '',
      ics_transfer: previo?.ics_transfer ?? '',
    };
  }

  /** Auditoría global: foto antes (dentro de la transacción) y fila con lo que cambió. */
  private async auditar(
    tx: LegacyEjecutor,
    id: number,
    antes: ReturnType<typeof fotoCuenta>,
    idUsuario: number,
    ahora: string,
  ) {
    const despues = fotoCuenta(await this.repositorio.datosFoto(tx, id));
    const cambios = diferenciasCuenta(antes, despues);
    if (cambios.length)
      await this.repositorio.registrarAuditoria(tx, { id, idUsuario, ahora, cambios });
    return cambios.length;
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<{ id: number }> {
    const e = validar(entrada);
    if (!e.fechaSaldo)
      throw new BadRequestException({ error: 'La fecha del saldo inicial es obligatoria.' });
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo('erp_bancos_cuentas', async (tx) => {
      const { ref, categorias } = await this.revisar(tx, e, actor.entity, 0);
      const id = await this.repositorio.insertar(
        tx,
        this.datos(e, ref, null),
        actor.entity,
        actor.id,
        ahora,
      );
      await this.repositorio.saldoInicial(tx, {
        id,
        monto: Decimal.desdeTexto(e.saldoInicial).redondear(8).toString(),
        fecha: e.fechaSaldo as string,
        etiqueta: ETIQUETA_SALDO_INICIAL,
        idUsuario: actor.id,
        ahora,
      });
      await this.repositorio.guardarExtras(tx, id, {
        tipo_cuenta: String(e.uso),
        medio_pago_dian: e.medioPagoDian,
        tercero_banco: e.idTerceroBanco ?? null,
      });
      await this.repositorio.ponerCategorias(tx, id, categorias);
      await this.auditar(tx, id, fotoCuenta(null), actor.id, ahora);
      return { id };
    });
  }

  private async cuentaBloqueada(tx: LegacyEjecutor, id: number, entity: number) {
    const c = await this.repositorio.cuenta(tx, id, entity, true);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    return c;
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number; cambios: number }> {
    const e = validar(entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo('erp_bancos_cuentas', async (tx) => {
      const c = await this.cuentaBloqueada(tx, id, actor.entity);
      const antes = fotoCuenta(await this.repositorio.datosFoto(tx, id));
      const { ref, categorias } = await this.revisar(tx, e, actor.entity, id);
      // Regla de integros: el uso no cambia a ingreso o egreso si ya tiene documentos del otro tipo.
      const usoAntes = Number(c.fila.tipo_cuenta ?? 2);
      if (usoAntes !== e.uso && e.uso !== 3 && (await this.repositorio.usadaComo(tx, id, e.uso))) {
        throw new ConflictException({
          error: `La cuenta bancaria ya está relacionada con uno o varios documentos de tipo ${e.uso === 1 ? 'egreso' : 'ingreso'}.`,
        });
      }
      const refAntes = c.fila.ref ?? '';
      if (ref !== refAntes) {
        const docs = await this.documentos
          .listar(
            { modulo: 'bank', id, subcarpeta: refAntes, tipoObjeto: 'bank_account' },
            actor.entity,
          )
          .catch(() => ({ documentos: [] as unknown[] }));
        if (docs.documentos.length > 0) {
          throw new ConflictException({
            error:
              'La cuenta tiene documentos: su referencia no se puede cambiar aquí (cámbiela en el ERP clásico, que mueve la carpeta).',
          });
        }
      }
      await this.repositorio.actualizar(tx, id, this.datos(e, ref, c.fila), actor.id);
      await this.repositorio.guardarExtras(tx, id, {
        tipo_cuenta: String(e.uso),
        medio_pago_dian: e.medioPagoDian,
        tercero_banco: e.idTerceroBanco ?? null,
      });
      await this.repositorio.ponerCategorias(tx, id, categorias);
      const cambios = await this.auditar(tx, id, antes, actor.id, ahora);
      return { id, cambios };
    });
  }

  /** Habilitar (0) o deshabilitar (-1), como el botón de la ficha de integros. */
  async estado(actor: UsuarioAutenticado, id: number, habilitar: boolean): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.cuentaBloqueada(tx, id, actor.entity);
      const actual = Number(c.fila.clos ?? 0);
      const nuevo = habilitar ? 0 : -1;
      if (actual === nuevo || (!habilitar && actual !== 0)) {
        throw new ConflictException({
          error: habilitar
            ? 'La cuenta ya está habilitada.'
            : 'La cuenta ya está deshabilitada o cerrada.',
        });
      }
      const antes = fotoCuenta(await this.repositorio.datosFoto(tx, id));
      await this.repositorio.estado(tx, id, nuevo, actor.id);
      await this.auditar(tx, id, antes, actor.id, ahora);
    });
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.cuentaBloqueada(tx, id, actor.entity);
      const usos = await this.repositorio.usos(tx, id);
      if (usos.length > 0) {
        throw new ConflictException({
          error: `La cuenta bancaria ya está siendo usada (${usos.join(', ')}): deshabilítela en lugar de eliminarla.`,
        });
      }
      const antes = fotoCuenta(await this.repositorio.datosFoto(tx, id));
      await this.repositorio.eliminar(tx, id);
      await this.auditar(tx, id, antes, actor.id, ahora);
    });
  }
}
