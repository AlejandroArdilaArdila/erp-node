import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { TransaccionesLegado } from '@erp/database';
import { DocumentosService } from '@erp/domain/documentos';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { type FacturaXmlDian, leerFacturaDian, type LineaXmlDian } from './factura-xml-dian.js';
import { carpetaFacturaProveedor } from './carpeta-factura-proveedor.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  type HomologacionXml,
  ImportacionXmlCompraRepositorio,
  type ProductoEmparejado,
  type ProveedorXml,
} from './importacion-xml-compra.repositorio.js';
import { XmlInvalido } from './xml-ubl.js';

export interface LineaXmlPropuesta extends LineaXmlDian {
  producto: ProductoEmparejado | null;
}

/** Lo que se muestra antes de crear la factura. */
export interface LecturaXmlCompra {
  factura: Omit<FacturaXmlDian, 'lineas' | 'xml'>;
  lineas: LineaXmlPropuesta[];
  proveedor: ProveedorXml | null;
  /** Facturas que ya tienen ese número del proveedor o ese CUFE. */
  duplicadas: Array<{ id: number; ref: string }>;
  /** Por qué no se puede crear (proveedor que falta, duplicada, moneda…); vacío: se puede. */
  bloqueos: string[];
  /** Diferencias para revisar (no impiden crear). */
  avisos: string[];
}

const MAXIMO_BYTES = 10 * 1024 * 1024;

const esquemaCrear = z
  .object({
    /** Por línea del XML (índice): producto elegido o null (línea libre con la descripción). */
    lineas: z
      .array(
        z
          .object({
            indice: z.number().int().min(0),
            idProducto: z.number().int().positive().nullable(),
            /** Línea libre: 0 producto, 1 servicio. */
            tipo: z.union([z.literal(0), z.literal(1)]).default(0),
            incluir: z.boolean().default(true),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict();

/**
 * Factura de proveedor desde el XML de la DIAN (integros: Cargar facturas, cargar_facturas.php y
 * setProdFactures). Primero `leer`: el archivo (XML o ZIP) se lee y se muestra con el proveedor
 * buscado por NIT, las facturas duplicadas y el producto de cada línea; luego `crear` vuelve a leer
 * el mismo archivo (no se confía en lo que manda el navegador), crea el borrador con la cabecera
 * del XML y agrega las líneas con los mismos cálculos de «Agregar línea» de la ficha, y guarda el
 * CUFE y el QR. Si una línea falla se borra el borrador: no queda una factura a medias.
 *
 * Corrige integros: exige permiso de crear facturas de proveedor (integros no revisaba ninguno);
 * duplicada también por CUFE; el NIT se compara exacto; no crea terceros con un INSERT incompleto
 * (el proveedor debe existir); valores con decimal exacto y SQL con parámetros.
 *
 * Homologación: cuando se elige para un código del proveedor un producto distinto del que se
 * encontró (o no se encontró ninguno), se guarda en `llx_productos_homologados` con el NIT, para
 * que el próximo cargue lo encuentre solo; la que tenía ese código con otro producto se borra.
 * Corrige integros: la fecha de la homologación en hora local (integros usaba CURRENT_TIMESTAMP,
 * UTC en el servidor) y, si no se puede guardar, la factura queda creada con un aviso en vez de
 * perderse el cargue.
 *
 * El archivo que se subió (XML o ZIP de la DIAN) queda adjunto en los documentos de la factura
 * (integros solo lo dejaba en una carpeta temporal); si no se puede adjuntar, la factura queda y se
 * avisa.
 *
 * Producto nuevo: la web lo crea antes con la ficha de producto (`POST /api/web/productos`, mismas
 * reglas y permiso `produit.creer`) y llega aquí como el producto elegido.
 *
 * Sin portar (siguen en integros): repartir impuestos de cabecera
 * (ICL, IBUA…) y el flete por línea, descuento de pie de factura, facturas en otra moneda, compras
 * por almacén y centros de costos.
 */
@Injectable()
export class ImportacionXmlCompraService {
  private readonly log = new Logger(ImportacionXmlCompraService.name);

  constructor(
    private readonly repositorio: ImportacionXmlCompraRepositorio,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly documentos: DocumentosService,
  ) {}

  private archivo(
    a: { originalname: string; buffer: Buffer; size: number } | undefined,
  ): FacturaXmlDian {
    if (!a || a.size === 0) throw new BadRequestException({ error: 'Falta el archivo.' });
    if (a.size > MAXIMO_BYTES) {
      throw new BadRequestException({ error: 'El archivo supera 10 MB.' });
    }
    try {
      return leerFacturaDian(a.buffer, Buffer.from(a.originalname, 'latin1').toString('utf8'));
    } catch (e) {
      if (e instanceof XmlInvalido) throw new BadRequestException({ error: e.message });
      if (e instanceof RangeError) {
        throw new BadRequestException({ error: 'El ZIP descomprimido es demasiado grande.' });
      }
      throw e;
    }
  }

  async leer(
    actor: UsuarioAutenticado,
    a: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermisoCompras,
  ): Promise<LecturaXmlCompra> {
    this.exigir(actor, tiene);
    return this.propuesta(actor, this.archivo(a));
  }

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!this.edicion.puedeCrear(actor, tiene)) {
      throw new ForbiddenException({
        error: 'No tiene permiso para crear o editar facturas de proveedor.',
      });
    }
  }

  private async propuesta(actor: UsuarioAutenticado, f: FacturaXmlDian): Promise<LecturaXmlCompra> {
    const { lineas, xml: _xml, ...factura } = f;
    const proveedores = await this.repositorio.proveedoresPorNit(f.nit, f.dv, actor.entity);
    const proveedor = proveedores[0] ?? null;
    const bloqueos: string[] = [];
    const avisos: string[] = [];
    if (!proveedor) {
      bloqueos.push(`No hay un tercero con el NIT ${f.nit} (${f.proveedor}): créelo primero.`);
    } else {
      if (!proveedor.esProveedor)
        bloqueos.push(`${proveedor.nombre} no está marcado como proveedor.`);
      if (!proveedor.activo) bloqueos.push(`${proveedor.nombre} está inactivo.`);
      if (proveedores.length > 1) {
        avisos.push(
          `Hay ${proveedores.length} terceros con el NIT ${f.nit}: se usa ${proveedor.nombre}.`,
        );
      }
    }
    if (f.moneda !== 'COP') {
      bloqueos.push(
        `La factura está en ${f.moneda}: las facturas en otra moneda se cargan en integros.`,
      );
    }
    const duplicadas = proveedor
      ? await this.repositorio.duplicadas(proveedor.id, f.numero, f.cufe)
      : [];
    if (duplicadas.length) {
      bloqueos.push(`La factura ya está registrada: ${duplicadas.map((d) => d.ref).join(', ')}.`);
    }
    const productos = proveedor
      ? await this.repositorio.emparejar(
          lineas.map((l) => l.codigo),
          proveedor.id,
          f.nit,
          actor.entity,
        )
      : new Map<string, ProductoEmparejado>();
    const t = f.totales;
    const D = (v: string) => Decimal.desdeTexto(v);
    if (D(t.otrosImpuestos).mayorQue(Decimal.CERO)) {
      avisos.push(
        `El XML trae impuestos distintos del IVA ($ ${t.otrosImpuestos}): agréguelos en la ficha de la factura.`,
      );
    }
    if (D(t.retenciones).mayorQue(Decimal.CERO)) {
      avisos.push(
        `El XML trae retenciones ($ ${t.retenciones}): la factura las calcula con la configuración del proveedor; compárelas.`,
      );
    }
    if (D(t.descuentoCabecera).mayorQue(Decimal.CERO) || D(t.cargos).mayorQue(Decimal.CERO)) {
      avisos.push('El XML trae descuentos o cargos de cabecera (fletes): agréguelos en la ficha.');
    }
    return {
      factura,
      lineas: lineas.map((l) => ({ ...l, producto: productos.get(l.codigo) ?? null })),
      proveedor,
      duplicadas,
      bloqueos,
      avisos,
    };
  }

  async crear(
    actor: UsuarioAutenticado,
    a: { originalname: string; buffer: Buffer; size: number } | undefined,
    elecciones: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string; lineas: number; avisos: string[] }> {
    this.exigir(actor, tiene);
    let cuerpo: unknown = elecciones;
    if (typeof elecciones === 'string') {
      try {
        cuerpo = JSON.parse(elecciones);
      } catch {
        throw new BadRequestException({ error: 'Datos no válidos' });
      }
    }
    const r = esquemaCrear.safeParse(cuerpo);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos' });
    }
    const f = this.archivo(a);
    const p = await this.propuesta(actor, f);
    if (p.bloqueos.length || !p.proveedor) {
      throw new ConflictException({ error: p.bloqueos.join(' ') || 'Falta el proveedor.' });
    }
    const eleccion = new Map(r.data.lineas.map((l) => [l.indice, l]));
    const lineas = p.lineas.filter((l) => eleccion.get(l.indice)?.incluir !== false);
    if (lineas.length === 0) throw new BadRequestException({ error: 'Elija al menos una línea.' });

    const nueva = await this.edicion.nueva(actor, p.proveedor.id, tiene);
    const creada = await this.edicion.crear(
      actor,
      {
        idProveedor: p.proveedor.id,
        refProveedor: f.numero,
        fecha: f.fecha,
        vencimiento: f.vencimiento,
        condicionPago: nueva.cabecera.condicionPago,
        modoPago: nueva.cabecera.modoPago,
        cuenta: nueva.cabecera.cuenta,
        notaPrivada: f.cufe
          ? `Cargada desde el XML de la DIAN. CUFE ${f.cufe}`
          : 'Cargada desde el XML de la DIAN.',
      },
      tiene,
    );
    try {
      for (const l of lineas) {
        const e = eleccion.get(l.indice);
        const idProducto = e ? e.idProducto : (l.producto?.id ?? null);
        await this.edicion
          .agregarLinea(
            actor,
            creada.id,
            {
              idProducto,
              tipo: e?.tipo ?? 0,
              cantidad: l.cantidad,
              precio: l.precio,
              descuento: l.descuento,
              iva: l.iva,
              descripcion: idProducto === null ? `${l.codigo} ${l.descripcion}`.trim() : '',
            },
            tiene,
          )
          .catch((x: unknown) => {
            // El mensaje dice qué línea del XML falló (las reglas son las de «Agregar línea»).
            if (x instanceof HttpException) {
              const r = x.getResponse() as { error?: string } | string;
              const texto = typeof r === 'string' ? r : (r.error ?? x.message);
              throw new HttpException(
                { error: `Línea ${l.indice + 1} (${l.codigo || l.descripcion}): ${texto}` },
                x.getStatus(),
              );
            }
            throw x;
          });
      }
      await this.repositorio.guardarCufe(creada.id, f.cufe, f.qr);
    } catch (error) {
      this.log.warn(`Cargue XML ${f.numero}: se borra el borrador ${creada.ref}`);
      await this.edicion.borrar(actor, creada.id, tiene).catch((e: unknown) => {
        this.log.error(`No se pudo borrar el borrador ${creada.ref}`, e as Error);
      });
      throw error;
    }
    const avisos = [...p.avisos];
    await this.adjuntar(actor, creada, a, avisos);
    const homologaciones = this.homologaciones(lineas, eleccion);
    if (homologaciones.length) {
      const ahora = formatearFechaHora(this.reloj.ahora());
      try {
        await this.transacciones.ejecutar(async (tx) => {
          for (const h of homologaciones) {
            await this.repositorio.guardarHomologacion(tx, h, f.nit, ahora);
          }
        });
      } catch (e) {
        // La factura ya está bien creada: no se borra por esto.
        // Solo el código del error: el mensaje de la consulta lleva sus parámetros.
        const codigo = (e as { cause?: { code?: string }; code?: string }).cause?.code;
        this.log.error(
          `Cargue XML ${f.numero}: no se guardó la homologación (${codigo ?? 'error'})`,
        );
        avisos.push(
          'La factura quedó creada, pero no se pudo guardar la homologación de los productos: en el próximo cargue habrá que elegirlos de nuevo.',
        );
      }
    }
    return { id: creada.id, ref: creada.ref, lineas: lineas.length, avisos };
  }

  /** El archivo de la DIAN en los documentos del borrador (al validar se mueve con la carpeta). */
  private async adjuntar(
    actor: UsuarioAutenticado,
    creada: { id: number; ref: string },
    a: { originalname: string; buffer: Buffer; size: number } | undefined,
    avisos: string[],
  ): Promise<void> {
    try {
      await this.documentos.subir(
        carpetaFacturaProveedor(creada.id, creada.ref),
        a,
        actor.id,
        actor.entity,
      );
    } catch (e) {
      const r = e instanceof HttpException ? (e.getResponse() as { error?: string }) : null;
      this.log.warn(`Cargue XML ${creada.ref}: no se adjuntó el archivo (${r?.error ?? 'error'})`);
      avisos.push(
        `La factura quedó creada, pero no se pudo adjuntar el archivo${r?.error ? ` (${r.error})` : ''}: adjúntelo desde el ERP clásico si lo necesita.`,
      );
    }
  }

  /**
   * Líneas con código en las que se eligió un producto distinto del encontrado (o no se encontró
   * ninguno). Un código repetido en el XML cuenta una vez (la primera elección).
   */
  private homologaciones(
    lineas: LineaXmlPropuesta[],
    eleccion: Map<number, { idProducto: number | null }>,
  ): HomologacionXml[] {
    const r = new Map<string, HomologacionXml>();
    for (const l of lineas) {
      const e = eleccion.get(l.indice);
      const codigo = l.codigo.trim();
      if (!e || e.idProducto === null || codigo === '' || r.has(codigo)) continue;
      if (l.producto?.id === e.idProducto) continue;
      r.set(codigo, {
        codigo,
        descripcion: l.descripcion.trim(),
        idProducto: e.idProducto,
        idAnterior: l.producto?.fuente === 'homologacion' ? l.producto.id : null,
      });
    }
    return [...r.values()];
  }
}
