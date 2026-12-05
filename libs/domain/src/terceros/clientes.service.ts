import { Injectable, Logger } from '@nestjs/common';
import { ConstantesService, DiccionariosService } from '@erp/domain/configuracion';
import { phpEntero, phpEnteroDeEntrada, phpString, phpTrim, Reloj } from '@erp/shared';
import {
  type CampoOrdenCliente,
  type ClienteFila,
  ClientesRepositorio,
  type FiltroClientes,
  ORDEN_CLIENTES,
} from './clientes.repositorio.js';
import { PuntosService } from './puntos.service.js';

/** Elemento de POST /api.php/integrospos/customers/clients (contrato apipos). */
export interface ClienteLegado {
  rowid: number;
  nom: string | null;
  typent: number;
  address: string;
  /** Ojo: (int) del teléfono, como apipos (ver B11 en docs/pendientes-equipo.md). */
  phone: number;
  email: string;
  siren: string | null;
  /** Ojo: (int) del código DIAN de la ciudad, como apipos (B11). */
  zipcode: number;
  fk_departement: number;
  iva: number;
  depto: string;
  code: string;
  code_depto: string;
  ciudad: string;
  idCiudad: number;
  ciuu: string;
  agrupacion: number | null;
  clasificacion: string;
  tipoContribuyente: number;
  aplicaRetefuente: boolean;
  aplicaReteica: boolean;
  aplicaReteiva: boolean;
  fk_reteiva: number | null;
  tipoDocumento: string;
  aplicaPuntos: boolean;
  venderSinCupon: boolean;
  venderConFacturasVencidas: boolean;
  historicoPuntos: number;
  puntosRedimibles: number;
  proximosVencer: number;
  fechaProximosVencer: string;
  tieneResumenPuntos: boolean;
  descuentoGlobal: number;
  listaPrecios: number;
  medioPagoId: number | null;
  medioPago: string | null;
  terminoPagoId: number | null;
  terminoPago: string | null;
}

const CONSTANTES = [
  'BUSQUEDA_CODIGO_CLIENTE_defecto_documento',
  'APLICAR_RETENCIONES',
  'MAIN_INFO_SOCIETE_TOWN_ID',
  'INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD',
] as const;

/** Cada cuánto, como mínimo, se vencen los puntos caducados antes de listar. */
const INTERVALO_PUNTOS_MS = 60_000;

/** `trim((string) $valor)`; un array era un 500 en apipos. */
function texto(valor: unknown): string {
  if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
  return phpTrim(phpString(valor));
}

/** `$x ? (int) $x : $siNo` de PHP para columnas de texto o número. */
const enteroSi = <T>(valor: string | number | null, siNo: T): number | T => {
  if (valor === null || valor === '' || valor === '0' || valor === 0) return siNo;
  return phpEntero(valor);
};

const dos = (n: number) => String(n).padStart(2, '0');

@Injectable()
export class ClientesService {
  private readonly logger = new Logger(ClientesService.name);
  private ultimaActualizacionPuntos = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly clientes: ClientesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly diccionarios: DiccionariosService,
    private readonly reloj: Reloj,
    private readonly puntos: PuntosService,
  ) {}

  /**
   * Réplica de ClientesService::listarClientes (apipos), para
   * POST /api.php/integrospos/customers/clients. El permiso `backend/read` lo
   * exige el controlador (PermisoGuard).
   *
   * Filtros (se combinan): `byId` (excluye los demás), `byDocument` (en
   * code_client si existe la constante BUSQUEDA_CODIGO_CLIENTE_defecto_documento;
   * si no, en siren), `byNombre` (LIKE), `fk_vendedor`, `orderBy`/`orderType` y
   * `limit`.
   *
   * Corrige apipos (ADR 0008):
   * - `limit: 1` limita a un cliente (apipos solo limitaba con más de 1 y
   *   devolvía TODOS);
   * - el vencimiento de puntos (sp_pos_actualizar_puntos_fidelizacion) corre
   *   como mucho una vez por minuto, no en cada búsqueda de cada caja, y si
   *   falla la búsqueda responde igual (con los puntos de la última vez);
   * - `fechaProximosVencer` por defecto: fin de mes en hora local (apipos: UTC).
   * Se conserva (B11): `phone` y `zipcode` como enteros.
   */
  async listar(entrada: Record<string, unknown>): Promise<ClienteLegado[]> {
    const porId = texto(entrada.byId ?? '');
    const porDocumento = texto(entrada.byDocument ?? '');
    const porNombre = texto(entrada.byNombre ?? '');
    const campoOrden = texto(entrada.orderBy ?? '');
    const tipoOrden = texto(entrada.orderType ?? '').toUpperCase();
    const limite = phpEnteroDeEntrada(entrada.limit ?? 0);
    const idVendedor = phpEnteroDeEntrada(entrada.fk_vendedor ?? 0);

    const [constantes] = await Promise.all([
      this.constantes.valores([...CONSTANTES]),
      this.vencerPuntos(),
    ]);

    const filtro: FiltroClientes = {};
    if (porId !== '') {
      filtro.id = phpEntero(porId);
    } else {
      if (porDocumento !== '') {
        filtro.documento = {
          valor: porDocumento,
          // isset(): cualquier valor de la constante activa la búsqueda por code_client.
          enCodigoCliente: constantes.has('BUSQUEDA_CODIGO_CLIENTE_defecto_documento'),
        };
      }
      if (porNombre !== '') filtro.nombre = porNombre;
    }
    if (idVendedor > 0) filtro.idVendedor = idVendedor;
    if (campoOrden in ORDEN_CLIENTES) {
      filtro.orden = { campo: campoOrden as CampoOrdenCliente, descendente: tipoOrden === 'DESC' };
    }
    if (limite > 0) filtro.limite = limite;

    const filas = await this.clientes.buscar(filtro);
    if (filas.length === 0) return [];
    return this.formatear(filas, constantes);
  }

  private async formatear(
    filas: ClienteFila[],
    constantes: Map<string, string>,
  ): Promise<ClienteLegado[]> {
    const deFilas = <T>(f: (c: ClienteFila) => T | null) =>
      filas.map(f).filter((v): v is T => v !== null);
    const [puntos, ciudades, ciiu, medios, terminos, clasificaciones, exclusiones] =
      await Promise.all([
        this.clientes.puntosDe(filas.map((c) => c.id)),
        this.diccionarios.ciudadesPorCodigos(deFilas((c) => c.zip)),
        this.diccionarios.agrupacionesCiiu(deFilas((c) => c.ape)),
        this.diccionarios.mediosPago(deFilas((c) => c.modeReglement)),
        this.diccionarios.terminosPago(deFilas((c) => c.condReglement)),
        this.diccionarios.clasificacionesTributarias(),
        this.diccionarios.exclusionesRetencionVentaTercero(),
      ]);

    const aplicarRetenciones = phpEntero(constantes.get('APLICAR_RETENCIONES') ?? 0) === 1;
    const ciudadEmpresa = phpEntero(constantes.get('MAIN_INFO_SOCIETE_TOWN_ID') ?? 0);
    const omitirCiudad =
      phpEntero(constantes.get('INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD') ?? 0) === 1;
    const finDeMes = this.finDeMes();

    return filas.map((c) => {
      const ciudad = c.zip === null ? undefined : ciudades.get(c.zip);
      const resumen = puntos.get(c.id);
      const clasificacion = phpEntero(c.clasificacionTributaria ?? 0);
      const excluida = exclusiones.get(clasificacion);
      // calcularRetencionIca(): solo si el tercero está en la ciudad de la empresa.
      const ciudadTercero = phpEntero(c.town ?? 0);
      const icaPorCiudad =
        omitirCiudad || (ciudadEmpresa > 0 && ciudadTercero > 0 && ciudadEmpresa === ciudadTercero);
      const agrupacion = c.ape === null ? undefined : ciiu.get(c.ape);

      return {
        rowid: c.id,
        nom: c.nom,
        typent: c.fkTypent ?? 0,
        address: c.address ?? '',
        phone: enteroSi(c.phone, 0),
        email: c.email ?? '',
        siren: c.siren,
        zipcode: enteroSi(c.zip, 0),
        fk_departement: enteroSi(c.fkDepartement, 0),
        iva: enteroSi(c.tvaAssuj, 0),
        depto: ciudad?.depto ?? '',
        code: ciudad?.code ?? '',
        code_depto: ciudad?.codeDepto ?? '',
        ciudad: ciudad?.ciudad ?? '',
        idCiudad: ciudad?.id ?? 0,
        ciuu: c.ape ?? '',
        agrupacion: agrupacion === undefined || agrupacion === null ? null : agrupacion,
        clasificacion: clasificaciones.get(clasificacion) ?? '',
        tipoContribuyente: clasificacion,
        aplicaRetefuente: aplicarRetenciones && !!c.retefuente && !excluida?.fuente,
        aplicaReteica: aplicarRetenciones && !!c.reteica && !excluida?.ica && icaPorCiudad,
        aplicaReteiva: aplicarRetenciones && !!c.reteiva && !excluida?.iva,
        fk_reteiva: enteroSi(c.fkReteiva, null),
        tipoDocumento: c.siret ?? '',
        aplicaPuntos: (c.aplicaPuntos ?? 0) !== 0,
        venderSinCupon: !!c.venderSinCupon,
        venderConFacturasVencidas: !!c.venderConFacturasVencidas,
        historicoPuntos: resumen?.historico ?? 0,
        puntosRedimibles: resumen?.redimibles ?? 0,
        proximosVencer: resumen?.proximosVencer ?? 0,
        fechaProximosVencer: resumen?.fechaVencimiento ?? finDeMes,
        tieneResumenPuntos: resumen !== undefined,
        descuentoGlobal: c.remiseClient ?? 0,
        listaPrecios: enteroSi(c.priceLevel, 0),
        medioPagoId: enteroSi(c.modeReglement, null),
        medioPago: c.modeReglement === null ? null : (medios.get(c.modeReglement) ?? null),
        terminoPagoId: enteroSi(c.condReglement, null),
        terminoPago: c.condReglement === null ? null : (terminos.get(c.condReglement) ?? null),
      };
    });
  }

  /** Vence los puntos caducados como mucho una vez por minuto; un error no corta la búsqueda. */
  private async vencerPuntos(): Promise<void> {
    const ahora = this.reloj.ahora().getTime();
    if (ahora - this.ultimaActualizacionPuntos < INTERVALO_PUNTOS_MS) return;
    this.ultimaActualizacionPuntos = ahora;
    try {
      await this.puntos.vencerTodos();
    } catch (error) {
      this.logger.warn({ err: error }, 'No se pudieron vencer los puntos de fidelización');
    }
  }

  /** `date('Y-m-t 23:59:59')` en hora local. */
  private finDeMes(): string {
    const hoy = this.reloj.ahora();
    const ultimoDia = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
    return `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-${dos(ultimoDia)} 23:59:59`;
  }
}
