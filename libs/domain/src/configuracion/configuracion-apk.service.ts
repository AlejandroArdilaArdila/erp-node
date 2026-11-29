import { Injectable } from '@nestjs/common';
import { phpEntero, phpJsonEncode } from '@erp/shared';
import { ConfiguracionApkRepositorio } from './configuracion-apk.repositorio.js';
import { ConstantesService } from './constantes.service.js';

const PEDIDO_COLUMNAS_DEFECTO = [
  {
    key: 'descripcion',
    label: 'Descripción',
    size: 'auto',
    visible: true,
    orden: 1,
    letraEncabezado: 14,
    letraCuerpo: 12,
  },
  {
    key: 'precio',
    label: 'Precio',
    size: '100',
    visible: true,
    orden: 2,
    letraEncabezado: 14,
    letraCuerpo: 12,
  },
  {
    key: 'cantidad',
    label: 'Cant.',
    size: '80',
    visible: true,
    orden: 3,
    letraEncabezado: 14,
    letraCuerpo: 12,
  },
  {
    key: 'subtotal',
    label: 'Subtotal',
    size: '100',
    visible: true,
    orden: 4,
    letraEncabezado: 14,
    letraCuerpo: 12,
  },
  {
    key: 'ref',
    label: 'Ref',
    size: '80',
    visible: true,
    orden: 5,
    letraEncabezado: 14,
    letraCuerpo: 12,
  },
];

/**
 * Parámetros de integrosapk/admin/setup.php sin prefijo APK_, con su valor por
 * defecto (ConfiguracionUsuarioService::SETUP_DEFECTOS de apipos).
 */
const SETUP_DEFECTOS: Record<string, string> = {
  TIPO_DOCUMENTO_GENERAR: '',
  APK_FACTURA_PREDETERMINADA: '',
  FACTURA_ELECTRONICA: '0',
  FACTURA_POS: '0',
  FACTURA_BORRADOR: '0',
  MODULO_VISITA: '0',
  MODULO_NEGOCIACION: '0',
  MODULO_DASHBOARD: '0',
  MODULO_INFORME: '0',
  GEOLOCALIZACION: '0',
  ENVIAR_PEDIDO_EMAIL: '0',
  ENVIAR_PEDIDO_WHATSAPP: '0',
  IMPRIMIR_PEDIDO: '0',
  APK_CLIENTES_POR_ASESOR: '0',
  NIVEL_PRECIO_PIN: '',
  TIPO_APLICACION_PROMOCIONES: '1',
  APK_CATEGORIA_METODOS_PAGO: '',
  HORARIO_GEOLOCALIZACION: '',
  HORARIO_ACCESO: '',
  PEDIDO_COLUMNAS: '',
  PEDIDO_MOSTRAR_CATEGORIAS: '1',
  PEDIDO_MOSTRAR_PROD_CLIENTE: '1',
  PEDIDO_MOSTRAR_SELECCION: '1',
  PEDIDO_MOSTRAR_CARTERA: '1',
  APK_EMAIL_ASUNTO: '',
  APK_EMAIL_PDF: '0',
  APK_EMAIL_TEMPLATE: '',
  APK_WA_PDF: '0',
  APK_WA_TEMPLATE: '',
};

/** Setup, métodos de pago y almacenes de la APK (ConfiguracionUsuarioService de apipos). */
@Injectable()
export class ConfiguracionApkService {
  constructor(
    private readonly repositorio: ConfiguracionApkRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /**
   * setupModulo de apipos: los parámetros de SETUP_DEFECTOS (con su valor por
   * defecto si están vacíos), cualquier otra constante APK_* y el nombre de la
   * empresa (MAIN_INFO_SOCIETE_NOM y `empresa`). La entidad 1 manda sobre la 0.
   */
  async setup(): Promise<Record<string, string>> {
    const nombres = [
      ...new Set([
        ...Object.keys(SETUP_DEFECTOS),
        ...(await this.repositorio.nombresConstantes('APK_')),
        'MAIN_INFO_SOCIETE_NOM',
      ]),
    ];
    const setup: Record<string, string> = { ...SETUP_DEFECTOS };
    for (const [nombre, valor] of await this.constantes.valores(nombres)) {
      const texto = valor ?? '';
      if (texto === '' && nombre in SETUP_DEFECTOS) continue;
      setup[nombre] = texto;
    }
    if (setup.PEDIDO_COLUMNAS === '')
      setup.PEDIDO_COLUMNAS = phpJsonEncode(PEDIDO_COLUMNAS_DEFECTO);
    setup.MAIN_INFO_SOCIETE_NOM ??= '';
    setup.empresa = setup.MAIN_INFO_SOCIETE_NOM;
    return setup;
  }

  /** Cuentas bancarias de APK_CATEGORIA_METODOS_PAGO y sus subcategorías, "LIQ" primero. */
  async metodosPago(setup: Record<string, string>) {
    const idCategoria = phpEntero(setup.APK_CATEGORIA_METODOS_PAGO ?? 0);
    if (idCategoria <= 0) return [];
    // Categoria::idsConDescendientes de apipos (BFS por fk_parent).
    const ids = [idCategoria];
    let pendientes = [idCategoria];
    while (pendientes.length > 0) {
      const hijas = await this.repositorio.hijasDe(pendientes);
      pendientes = [];
      for (const id of hijas) {
        if (!ids.includes(id)) {
          ids.push(id);
          pendientes.push(id);
        }
      }
    }
    return (await this.repositorio.cuentasDeCategorias(ids)).map((m) => ({
      id: phpEntero(m.rowid),
      code: m.ref,
      metodo: m.label,
      dian: m.medio_pago_dian ?? null,
    }));
  }

  async almacenes() {
    return (await this.repositorio.almacenesActivos()).map((a) => ({
      idAlmacen: phpEntero(a.rowid),
      descripcion: a.ref,
    }));
  }
}
