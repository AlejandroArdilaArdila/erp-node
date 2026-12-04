import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { ApiKeyService, type UsuarioAutenticado } from '@erp/domain/auth';
import { CategoriasWebService } from '@erp/domain/categorias';
import { ConstantesService } from '@erp/domain/configuracion';
import { ClienteTerceroService, ListadoTercerosService } from '@erp/domain/terceros';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type DefinicionParametroPos,
  GRUPOS_POS,
  NIVELES_PRECIO,
  PARAMETROS_POS,
  TIPOS_FACTURA_POS,
  type TipoParametroPos,
} from './configuracion-pos-parametros.js';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';

/** Un parámetro tal como lo muestra la pantalla. */
export interface ParametroPosWeb {
  clave: string;
  tipo: TipoParametroPos;
  grupo: string;
  etiqueta: string;
  ayuda: string | null;
  /** Valor actual (o el que pos.php asume si no existe). La API key nunca se devuelve: ''. */
  valor: string;
  /** Opciones de las listas; `valor` vacío = sin elegir. */
  opciones?: Array<{ valor: string; texto: string; constante?: string }>;
  conFidelizacion?: boolean;
}

export interface FormularioConfiguracionPos {
  grupos: string[];
  parametros: ParametroPosWeb[];
  /** Usuario que recibe los eventos en tiempo real (dueño de INTEGROSPOS_WSS_API_KEY). */
  receptor: { configurada: boolean; login: string | null; nombre: string | null };
  /** Nombre del cliente predeterminado. */
  cliente: { id: number; nombre: string } | null;
}

export interface ResultadoConfiguracionPos {
  cambios: number;
  avisos: string[];
}

/** Sin elegir en las listas: lo que envía el formulario de pos.php (selectarray → -1; términos → 0). */
const VACIO: Partial<Record<TipoParametroPos, string>> = {
  opciones: '-1',
  categoria: '-1',
  tipoFactura: '-1',
  nivelPrecio: '-1',
  condicionPago: '0',
};

const ENTIDAD = 1;
const CLAVE_WSS = 'INTEGROSPOS_WSS_API_KEY';
const SINO = (v: string) => (v === '' || v === '0' ? 'No' : 'Sí');
/**
 * integrosConfigTabsValor para secretos: "(oculto, huella …)". Corrige integros: la huella es del
 * valor descifrado (integros la sacaba del texto cifrado, que cambia en cada guardado).
 */
const huella = (claro: string) =>
  `(oculto, huella ${createHash('md5').update(claro).digest('hex').slice(0, 6)})`;
/** GETPOST 'nohtml' (dol_string_nohtmltag): sin etiquetas. */
const sinHtml = (v: string) => v.replace(/<[^>]*>/g, '').trim();

/**
 * Configuración del POS (custom/integrospos/admin/pos.php, guardar + interruptores de
 * backend/setPosConfig.php), solo administradores como en integros. Guarda las constantes como
 * dolibarr_set_const, registra la auditoría global (config_pos) y avisa a las cajas
 * (ConfiguracionPOSCambiada, como el trigger POS_SETUP_MODIFY).
 *
 * Corrige integrospos:
 *  - Cada guardado reescribía todas las constantes, incluida la API key cifrada con un IV nuevo, y
 *    la auditoría registraba siempre un "cambio" de la API key: ahora solo se escribe lo que cambió
 *    y la huella de la API key se calcula sobre el valor descifrado.
 *  - Los interruptores sí/no fuera de la lista de setPosConfig.php (CORREGIR_PRECIO_POS,
 *    CIERRE_CAJA_ERP, FACTURA_*, APLICAR_RETENCIONES…) se guardaban sin avisar a las cajas.
 *  - Un número inválido se guardaba vacío (GETPOST 'int' → '' borra la constante): ahora es error.
 *  - Una API key que no es de un usuario activo se guardaba con solo una advertencia y las cajas
 *    dejaban de recibir avisos: ahora se rechaza.
 *  - El tipo de factura predeterminado podía quedar en un tipo deshabilitado.
 *  - IMPRIMIR_DESCUENTO_SEPARADO y APLICAR_RETENCIONES se auditaban como 1/0 y no como Sí/No.
 */
@Injectable()
export class ConfiguracionPosWebService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly repositorio: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly apiKeys: ApiKeyService,
    private readonly categorias: CategoriasWebService,
    private readonly clientes: ClienteTerceroService,
    private readonly terceros: ListadoTercerosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador cambia la configuración del POS.',
      });
    }
  }

  /** Constantes que condicionan la pantalla (además de las de los parámetros). */
  private async valoresActuales(): Promise<Map<string, string>> {
    return this.constantes.valores([...PARAMETROS_POS.map((d) => d.clave), 'PRODUIT_MULTIPRICES']);
  }

  private visibles(v: Map<string, string>): DefinicionParametroPos[] {
    const multiprecios = (v.get('PRODUIT_MULTIPRICES') ?? '') === '1';
    return PARAMETROS_POS.filter((d) => !d.soloAviso && (!d.conMultiprecios || multiprecios));
  }

  private async categoriasConHijas(actor: UsuarioAutenticado) {
    const todas = await this.categorias.arbol(actor, 'producto');
    const padres = new Set(todas.map((c) => c.idPadre).filter((x) => x !== null));
    return todas
      .filter((c) => padres.has(c.id))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map((c) => ({ valor: String(c.id), texto: c.nombre }));
  }

  async formulario(actor: UsuarioAutenticado): Promise<FormularioConfiguracionPos> {
    this.exigirAdmin(actor);
    const v = await this.valoresActuales();
    const [categorias, catalogos, receptor] = await Promise.all([
      this.categoriasConHijas(actor),
      this.clientes.catalogos(),
      this.avisos.receptor(),
    ]);
    const opciones = (d: DefinicionParametroPos): ParametroPosWeb['opciones'] => {
      switch (d.tipo) {
        case 'opciones':
          return Object.entries(d.opciones ?? {}).map(([valor, texto]) => ({ valor, texto }));
        case 'categoria':
          return categorias;
        case 'condicionPago':
          return catalogos.condicionesPago.map((c) => ({ valor: String(c.id), texto: c.texto }));
        case 'nivelPrecio':
          return Object.entries(NIVELES_PRECIO).map(([valor, texto]) => ({ valor, texto }));
        case 'tipoFactura':
          return TIPOS_FACTURA_POS.map((x) => ({ ...x }));
        default:
          return undefined;
      }
    };
    const parametros = this.visibles(v).map((d) => {
      let valor = d.tipo === 'clave' ? '' : (v.get(d.clave) ?? d.porDefecto ?? '');
      // POS_PEDIDOS_ESPERA: pos.php asume 3 también si está vacía.
      if (d.clave === 'POS_PEDIDOS_ESPERA' && (valor === '' || valor === '0')) valor = '3';
      if (d.tipo === 'sino') valor = valor === '1' ? '1' : '0';
      if (VACIO[d.tipo] !== undefined && valor === VACIO[d.tipo]) valor = '';
      return {
        clave: d.clave,
        tipo: d.tipo,
        grupo: d.grupo,
        etiqueta: d.etiqueta,
        ayuda: d.ayuda ?? null,
        valor,
        ...(opciones(d) ? { opciones: opciones(d) } : {}),
        ...(d.conFidelizacion ? { conFidelizacion: true } : {}),
      };
    });
    const idCliente = Number(v.get('CLIENTE_PREDETERMINADO') ?? 0);
    return {
      grupos: [...GRUPOS_POS],
      parametros,
      receptor: {
        configurada: receptor.configurada,
        login: receptor.usuario?.login ?? null,
        nombre: receptor.usuario?.nombre ?? null,
      },
      cliente: idCliente > 0 ? await this.cliente(idCliente, actor.entity) : null,
    };
  }

  private async cliente(
    id: number,
    entidad: number,
  ): Promise<{ id: number; nombre: string } | null> {
    // Configuración del POS (solo administradores): todos los terceros de la empresa.
    const r = await this.terceros.consultar(
      { cantidad: 1, filtros: [{ campo: 'id', operador: 'igual', valores: [id] }] },
      { entidad, comercial: null },
    );
    const f = r.filas[0];
    return f ? { id: f.id, nombre: f.documento ? `${f.nombre} · ${f.documento}` : f.nombre } : null;
  }

  /** Clientes para el cliente predeterminado: por nombre, o por documento si son dígitos. */
  async buscarClientes(
    actor: UsuarioAutenticado,
    q: string,
  ): Promise<Array<{ id: number; nombre: string }>> {
    this.exigirAdmin(actor);
    const texto = q.trim().slice(0, 100);
    if (texto.length < 2) return [];
    const r = await this.terceros.consultar(
      {
        cantidad: 20,
        orden: { campo: 'nombre', descendente: false },
        filtros: [
          { campo: 'naturaleza', operador: 'igual', valores: ['cliente'] },
          /^\d+$/.test(texto)
            ? { campo: 'documento', operador: 'empiezaCon', valores: [texto] }
            : { campo: 'nombre', operador: 'contiene', valores: [texto] },
        ],
      },
      { entidad: actor.entity, comercial: null },
    );
    return r.filas.map((f) => ({
      id: f.id,
      nombre: f.documento ? `${f.nombre} · ${f.documento}` : f.nombre,
    }));
  }

  // ── Guardar ────────────────────────────────────────────────────────────────────────────────

  private async validar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    v: Map<string, string>,
  ): Promise<Map<string, string>> {
    const visibles = this.visibles(v);
    const r = z
      .object({ valores: z.record(z.string(), z.string().max(4000)) })
      .safeParse(entrada ?? {});
    if (!r.success) throw new BadRequestException({ error: 'Datos inválidos.' });
    const defs = new Map(visibles.map((d) => [d.clave, d]));
    const nuevos = new Map<string, string>();
    for (const [clave, crudo] of Object.entries(r.data.valores)) {
      const d = defs.get(clave);
      if (!d) throw new BadRequestException({ error: `Parámetro desconocido: ${clave}.` });
      nuevos.set(clave, crudo);
    }
    // Con lo que queda (lo nuevo sobre lo guardado) se validan las reglas que cruzan parámetros.
    const final = (k: string) => nuevos.get(k) ?? v.get(k) ?? '';
    const fidelizacion = final('FIDELIZACION') === '1';
    const categorias = new Set((await this.categoriasConHijas(actor)).map((c) => c.valor));
    const condiciones = new Set(
      (await this.clientes.catalogos()).condicionesPago.map((c) => String(c.id)),
    );
    const salida = new Map<string, string>();
    for (const [clave, crudo] of nuevos) {
      const d = defs.get(clave) as DefinicionParametroPos;
      // Sin fidelización pos.php no muestra ni guarda sus parámetros.
      if (d.conFidelizacion && !fidelizacion) continue;
      const error = (m: string) => new BadRequestException({ error: `${d.etiqueta}: ${m}` });
      let valor = crudo;
      switch (d.tipo) {
        case 'sino':
          if (valor !== '0' && valor !== '1') throw error('debe ser Sí o No.');
          break;
        case 'entero':
          valor = valor.trim();
          if (valor !== '' && !/^\d{1,9}$/.test(valor)) throw error('debe ser un número entero.');
          break;
        case 'texto':
          valor = sinHtml(valor);
          if (valor.length > 255) throw error('máximo 255 caracteres.');
          break;
        case 'textoLargo':
          if (valor.length > 2000) throw error('máximo 2000 caracteres.');
          break;
        case 'clave':
          valor = valor.trim();
          if (valor !== '' && !(await this.apiKeys.usuarioPorApiKey(valor))) {
            throw error('no corresponde a un usuario activo.');
          }
          break;
        case 'opciones':
          valor = valor === '' ? '-1' : valor;
          if (valor !== '-1' && !(valor in (d.opciones ?? {}))) throw error('opción inválida.');
          break;
        case 'categoria':
          valor = valor === '' ? '-1' : valor;
          if (valor !== '-1' && !categorias.has(valor)) throw error('categoría inválida.');
          break;
        case 'condicionPago':
          valor = valor === '' ? '0' : valor;
          if (valor !== '0' && !condiciones.has(valor)) throw error('condición inválida.');
          break;
        case 'nivelPrecio':
          valor = valor === '' ? '-1' : valor;
          if (valor !== '-1' && !(valor in NIVELES_PRECIO)) throw error('nivel inválido.');
          break;
        case 'tipoFactura': {
          valor = valor === '' ? '-1' : valor;
          const tipo = TIPOS_FACTURA_POS.find((x) => x.valor === valor);
          if (valor !== '-1' && !tipo) throw error('tipo inválido.');
          if (tipo && final(tipo.constante) !== '1') {
            throw error(`el tipo ${tipo.texto} no está habilitado en el POS.`);
          }
          break;
        }
        case 'cliente':
          valor = valor.trim();
          if (valor !== '' && !/^\d{1,10}$/.test(valor)) throw error('cliente inválido.');
          break;
      }
      salida.set(clave, valor);
    }
    return salida;
  }

  /** Valor como lo muestra la auditoría de integros. */
  private valorAuditoria(d: DefinicionParametroPos | undefined, guardado: string | undefined) {
    if (!d) return guardado ?? '';
    if (d.tipo === 'sino') return SINO(guardado ?? '');
    const v = guardado ?? '';
    if (d.tipo === 'clave' && v !== '') return huella(this.constantes.descifrar(v));
    return v;
  }

  /** Foto de la auditoría: constantes de la entidad por nombre y, al final, los sí/no que no existen. */
  private async foto(): Promise<Map<string, { etiqueta: string; valor: string }>> {
    const defs = new Map(PARAMETROS_POS.map((d) => [d.clave, d]));
    const filas = await this.constantes.deEntidad([...defs.keys()], ENTIDAD);
    const f = new Map<string, { etiqueta: string; valor: string }>();
    for (const r of filas) {
      const d = defs.get(r.nombre);
      f.set(`const_${r.nombre}`, {
        etiqueta: d?.auditoria ?? r.nombre,
        valor: this.valorAuditoria(d, r.valor).trim(),
      });
    }
    for (const d of PARAMETROS_POS) {
      if (d.tipo === 'sino' && !f.has(`const_${d.clave}`)) {
        f.set(`const_${d.clave}`, { etiqueta: d.auditoria, valor: 'No' });
      }
    }
    return f;
  }

  /** integrosAuditoriaDiff + vacio_igual_cero del módulo config_pos. */
  private diferencias(
    antes: Map<string, { etiqueta: string; valor: string }>,
    despues: Map<string, { etiqueta: string; valor: string }>,
  ): CambioConfiguracionPos[] {
    const cambios: CambioConfiguracionPos[] = [];
    for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
      const a = antes.get(campo)?.valor ?? '';
      const d = despues.get(campo)?.valor ?? '';
      if (a === d || ((a === '' || a === '0') && (d === '' || d === '0'))) continue;
      const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo;
      cambios.push({ campo, etiqueta, antes: a, despues: d });
    }
    return cambios;
  }

  async guardar(actor: UsuarioAutenticado, entrada: unknown): Promise<ResultadoConfiguracionPos> {
    this.exigirAdmin(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const r = await this.transacciones.ejecutarConBloqueo('erp_configuracion_pos', async (tx) => {
      const v = await this.valoresActuales();
      const nuevos = await this.validar(actor, entrada, v);
      const guardados = new Map(
        (await this.constantes.deEntidad([...nuevos.keys()], ENTIDAD)).map((x) => [
          x.nombre,
          x.valor,
        ]),
      );
      const antes = await this.foto();
      const escritos: string[] = [];
      for (const [clave, valor] of nuevos) {
        const actual = guardados.get(clave);
        const comparable = clave === CLAVE_WSS ? this.constantes.descifrar(actual ?? '') : actual;
        if (actual !== undefined && comparable === valor) continue;
        if (actual === undefined && valor === '') continue;
        await this.constantes.guardar(tx, clave, valor, ENTIDAD);
        escritos.push(clave);
      }
      if (escritos.length === 0) return { escritos, fidelizacion: v.get('FIDELIZACION') ?? '' };
      // La foto de después se lee dentro de la transacción (lo escrito aún no está confirmado).
      const despues = new Map(antes);
      const defs = new Map(PARAMETROS_POS.map((d) => [d.clave, d]));
      for (const clave of escritos) {
        const d = defs.get(clave);
        const valor = nuevos.get(clave) ?? '';
        if (valor === '' && d?.tipo !== 'sino') despues.delete(`const_${clave}`);
        else {
          despues.set(`const_${clave}`, {
            etiqueta: d?.auditoria ?? clave,
            valor: d?.tipo === 'clave' ? huella(valor) : this.valorAuditoria(d, valor).trim(),
          });
        }
      }
      const cambios = this.diferencias(antes, despues);
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          entidad: ENTIDAD,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return { escritos, fidelizacion: v.get('FIDELIZACION') ?? '' };
    });

    const avisos: string[] = [];
    if (r.escritos.length === 0) return { cambios: 0, avisos };
    // Después del commit (CLAUDE.md, concurrencia 1): cola del socket y aviso a las cajas.
    if (r.escritos.includes(CLAVE_WSS)) {
      const n = await this.avisos.reasignarCola();
      if (n >= 0)
        avisos.push(`${n} evento(s) encolado(s) reasignado(s) al nuevo usuario receptor.`);
    }
    const config = await this.configuracionParaCajas(r.fidelizacion === '1');
    this.avisos.avisar({
      evento: 'ConfiguracionPOSCambiada',
      tipo: 'update',
      entidad: 'config',
      datos: { type: 'update', mensaje: 'Configuración POS actualizada', config },
    });
    return { cambios: r.escritos.length, avisos };
  }

  /**
   * integrospos_build_pos_config_data con las claves de la página: todas (también
   * SEPARADOR_BUSQUEDA), las de fidelización si estaba activa al abrir y NIVEL_PRECIO_PIN con
   * multiprecios; sin la API key. Con los valores que pos.php asume si no existen.
   */
  private async configuracionParaCajas(conFidelizacion: boolean): Promise<Record<string, string>> {
    const v = await this.valoresActuales();
    const multiprecios = (v.get('PRODUIT_MULTIPRICES') ?? '') === '1';
    const config: Record<string, string> = {};
    for (const d of PARAMETROS_POS) {
      if (d.tipo === 'clave') continue;
      if (d.conFidelizacion && !conFidelizacion) continue;
      if (d.conMultiprecios && !multiprecios) continue;
      let valor = v.get(d.clave) ?? d.porDefecto ?? '';
      if (d.clave === 'POS_PEDIDOS_ESPERA' && (valor === '' || valor === '0')) valor = '3';
      config[d.clave] = valor;
    }
    return config;
  }

  // ── Interruptor y color de cada tipo de facturación (integrospos/admin/setupFacturacion.php) ──

  /** Interruptor y color del POS por tipo de facturación, con su pestaña de integrospos. */
  static readonly FACTURACION: Record<
    string,
    { color: string; pestana: number; etiqueta: string }
  > = {
    FACTURA_ELECTRONICA: {
      color: 'FACTURA_ELECTRONICA_COLOR',
      pestana: 1,
      etiqueta: 'Color de facturación electrónica',
    },
    FACTURA_POS: {
      color: 'FACTURA_POS_COLOR',
      pestana: 2,
      etiqueta: 'Color de documento equivalente POS',
    },
    FACTURA_BORRADOR: {
      color: 'FACTURA_BORRADOR_COLOR',
      pestana: 7,
      etiqueta: 'Color de borrador',
    },
  };

  /** Estado de los tres interruptores y sus colores (#RRGGBBAA; por defecto #000000ff). */
  async facturacion(
    actor: UsuarioAutenticado,
  ): Promise<Record<string, { activo: boolean; color: string }>> {
    this.exigirAdmin(actor);
    const f = ConfiguracionPosWebService.FACTURACION;
    const v = await this.constantes.valores(Object.entries(f).flatMap(([k, x]) => [k, x.color]));
    return Object.fromEntries(
      Object.entries(f).map(([k, x]) => [
        k,
        { activo: (v.get(k) ?? '') === '1', color: v.get(x.color) || '#000000ff' },
      ]),
    );
  }

  /**
   * saveFacturacionParam: FACTURA_* (1/0) y su color (#RRGGBBAA; #RRGGBB recibe ff; otro valor
   * queda #000000ff, como integrospos), auditoría config_pos de la pestaña y aviso a las cajas.
   * Corrige integrospos: enviaba a las cajas la configuración con claves 0, 1, 2… (array_keys de
   * una lista) en vez de los nombres de las constantes.
   */
  async guardarFacturacion(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    this.exigirAdmin(actor);
    const r = z
      .object({ constante: z.string(), activo: z.boolean(), color: z.string().max(20) })
      .safeParse(entrada ?? {});
    const def = r.success ? ConfiguracionPosWebService.FACTURACION[r.data.constante] : undefined;
    if (!r.success || !def) throw new BadRequestException({ error: 'Datos inválidos.' });
    const crudo = r.data.color;
    const color = /^#[0-9A-Fa-f]{8}$/.test(crudo)
      ? crudo
      : /^#[0-9A-Fa-f]{6}$/.test(crudo)
        ? `${crudo}ff`
        : '#000000ff';
    const nuevos = new Map([
      [r.data.constante, r.data.activo ? '1' : '0'],
      [def.color, color],
    ]);
    const etiquetaSiNo =
      PARAMETROS_POS.find((d) => d.clave === r.data.constante)?.auditoria ?? r.data.constante;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const escritos = await this.transacciones.ejecutarConBloqueo(
      'erp_configuracion_pos',
      async (tx) => {
        const actual = new Map(
          (await this.constantes.deEntidad([...nuevos.keys()], ENTIDAD)).map((x) => [
            x.nombre,
            x.valor,
          ]),
        );
        const cambios: CambioConfiguracionPos[] = [];
        const escritos: string[] = [];
        for (const [clave, valor] of nuevos) {
          const antes = actual.get(clave);
          if (antes === valor) continue;
          await this.constantes.guardar(tx, clave, valor, ENTIDAD);
          escritos.push(clave);
          const siNo = clave === r.data.constante;
          const a = siNo ? SINO(antes ?? '') : (antes ?? '');
          const d = siNo ? SINO(valor) : valor;
          if (a !== d) {
            cambios.push({
              campo: `const_${clave}`,
              etiqueta: siNo ? etiquetaSiNo : `${def.etiqueta} (${clave})`,
              antes: a,
              despues: d,
            });
          }
        }
        if (cambios.length > 0) {
          await this.repositorio.registrarAuditoria(tx, {
            entidad: ENTIDAD,
            idUsuario: actor.id,
            ahora,
            cambios,
            card: `/custom/integrospos/admin/setupFacturacion.php#${def.pestana}`,
          });
        }
        return escritos;
      },
    );
    if (escritos.length === 0) return { cambios: 0, avisos: [] };
    const v = await this.valoresActuales();
    const claves = [
      ...PARAMETROS_POS.filter((d) => d.tipo !== 'clave').map((d) => d.clave),
      ...Object.values(ConfiguracionPosWebService.FACTURACION).map((x) => x.color),
    ];
    const extra = await this.constantes.valores(
      Object.values(ConfiguracionPosWebService.FACTURACION).map((x) => x.color),
    );
    const config = Object.fromEntries(claves.map((k) => [k, v.get(k) ?? extra.get(k) ?? '']));
    this.avisos.avisar({
      evento: 'ConfiguracionPOSCambiada',
      tipo: 'update',
      entidad: 'config',
      datos: { type: 'update', mensaje: 'Configuración POS actualizada', config },
    });
    return { cambios: escritos.length, avisos: [] };
  }

  // ── Datáfono (integrospos/admin/setupDatafono.php) ────────────────────────────────────────

  /** Campos del datáfono: etiqueta en pantalla, tipo y etiqueta de la auditoría. */
  static readonly DATAFONO: ReadonlyArray<{
    clave: string;
    etiqueta: string;
    tipo: 'url' | 'texto' | 'clave' | 'entero';
    auditoria: string;
  }> = [
    {
      clave: 'INTEGROSPOS_DATAFONO_URL_TOKEN',
      etiqueta: 'URL del token',
      tipo: 'url',
      auditoria: 'Datáfono: URL token',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_URL_COMPRA',
      etiqueta: 'URL de compra',
      tipo: 'url',
      auditoria: 'Datáfono: URL compra',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_URL_CONSULTA',
      etiqueta: 'URL de consulta',
      tipo: 'url',
      auditoria: 'Datáfono: URL consulta',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_USERNAME',
      etiqueta: 'Usuario',
      tipo: 'texto',
      auditoria: 'Datáfono: usuario',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_PASSWORD',
      etiqueta: 'Contraseña',
      tipo: 'clave',
      auditoria: 'Datáfono: contraseña',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_CLIENT_ID',
      etiqueta: 'Client ID',
      tipo: 'texto',
      auditoria: 'Datáfono: client ID',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_GRANT_TYPE',
      etiqueta: 'Grant type',
      tipo: 'texto',
      auditoria: 'Datáfono: grant type',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_CLIENT_SECRET',
      etiqueta: 'Client secret',
      tipo: 'clave',
      auditoria: 'Datáfono: client secret',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_CODIGO_COMERCIO',
      etiqueta: 'Código de comercio',
      tipo: 'texto',
      auditoria: 'Datáfono: código de comercio',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_METODO_PAGO',
      etiqueta: 'Método de pago',
      tipo: 'texto',
      auditoria: 'Datáfono: método de pago',
    },
    {
      clave: 'INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION',
      etiqueta: 'Tiempo de validación (segundos)',
      tipo: 'entero',
      auditoria: 'Datáfono: tiempo de validación (s)',
    },
  ];

  /** Valores del datáfono; las claves nunca se devuelven, solo si están guardadas. */
  async datafono(actor: UsuarioAutenticado) {
    this.exigirAdmin(actor);
    const defs = ConfiguracionPosWebService.DATAFONO;
    const v = await this.constantes.valores(defs.map((d) => d.clave));
    return defs.map((d) => ({
      clave: d.clave,
      etiqueta: d.etiqueta,
      tipo: d.tipo,
      valor: d.tipo === 'clave' ? '' : (v.get(d.clave) ?? ''),
      guardada: d.tipo === 'clave' ? (v.get(d.clave) ?? '') !== '' : undefined,
    }));
  }

  /**
   * update de setupDatafono.php: guarda los campos (las claves vacías no se cambian), auditoría
   * config_pos (pestaña datafono) y aviso ConfiguracionDatafonoCambiada a las cajas (sin claves).
   * Corrige integrospos: no validaba las URL ni el tiempo (un texto quedaba guardado), mostraba los
   * últimos 6 caracteres del client secret y escribía todo aunque nada cambiara.
   */
  async guardarDatafono(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    this.exigirAdmin(actor);
    const defs = ConfiguracionPosWebService.DATAFONO;
    const r = z
      .object({ valores: z.record(z.string(), z.string().max(1000)) })
      .safeParse(entrada ?? {});
    if (!r.success) throw new BadRequestException({ error: 'Datos inválidos.' });
    const nuevos = new Map<string, string>();
    for (const [clave, crudo] of Object.entries(r.data.valores)) {
      const d = defs.find((x) => x.clave === clave);
      if (!d) throw new BadRequestException({ error: `Parámetro desconocido: ${clave}.` });
      const valor = crudo.trim();
      if (d.tipo === 'clave' && valor === '') continue;
      if (d.tipo === 'url' && valor !== '' && !/^https?:\/\/[^\s]+$/i.test(valor)) {
        throw new BadRequestException({ error: `${d.etiqueta}: debe ser una dirección http(s).` });
      }
      if (d.tipo === 'entero' && valor !== '' && !/^\d{1,6}$/.test(valor)) {
        throw new BadRequestException({ error: `${d.etiqueta}: debe ser un número entero.` });
      }
      nuevos.set(clave, valor);
    }
    const valorAuditoria = (clave: string, guardado: string) =>
      guardado !== '' &&
      /PASS|SECRET|TOKEN|APIKEY|API_KEY|_KEY$|CLAVE|CERTIFICADO|PRIVATE/i.test(clave)
        ? huella(this.constantes.descifrar(guardado))
        : guardado;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const escritos = await this.transacciones.ejecutarConBloqueo(
      'erp_configuracion_pos',
      async (tx) => {
        const actual = new Map(
          (await this.constantes.deEntidad([...nuevos.keys()], ENTIDAD)).map((x) => [
            x.nombre,
            x.valor,
          ]),
        );
        const cambios: CambioConfiguracionPos[] = [];
        const escritos: string[] = [];
        // La foto de integros recorre llx_const por nombre: los cambios salen en ese orden.
        for (const d of [...defs].sort((a, b) => (a.clave < b.clave ? -1 : 1))) {
          if (!nuevos.has(d.clave)) continue;
          const valor = nuevos.get(d.clave)!;
          const antes = actual.get(d.clave);
          const antesClaro =
            d.tipo === 'clave' ? this.constantes.descifrar(antes ?? '') : (antes ?? '');
          if (antesClaro === valor && (antes !== undefined || valor === '')) continue;
          await this.constantes.guardar(tx, d.clave, valor, ENTIDAD);
          escritos.push(d.clave);
          const a = antes === undefined ? '' : valorAuditoria(d.clave, antes);
          const b =
            valor === ''
              ? ''
              : /PASS|SECRET|TOKEN|APIKEY|API_KEY|_KEY$|CLAVE|CERTIFICADO|PRIVATE/i.test(d.clave)
                ? huella(valor)
                : valor;
          if (a !== b) {
            cambios.push({
              campo: `const_${d.clave}`,
              etiqueta: `${d.auditoria} (${d.clave})`,
              antes: a,
              despues: b,
            });
          }
        }
        if (cambios.length > 0) {
          await this.repositorio.registrarAuditoria(tx, {
            entidad: ENTIDAD,
            idUsuario: actor.id,
            ahora,
            cambios,
            card: '/custom/integrospos/admin/setupDatafono.php',
          });
        }
        return escritos;
      },
    );
    if (escritos.length === 0) return { cambios: 0, avisos: [] };
    const v = await this.constantes.valores(defs.map((d) => d.clave));
    const config = Object.fromEntries(
      defs.filter((d) => d.tipo !== 'clave').map((d) => [d.clave, v.get(d.clave) ?? '']),
    );
    this.avisos.avisar({
      evento: 'ConfiguracionDatafonoCambiada',
      tipo: 'update',
      entidad: 'datafono',
      datos: { type: 'update', mensaje: 'Configuración Datáfono actualizada', config },
    });
    return { cambios: escritos.length, avisos: [] };
  }
}
