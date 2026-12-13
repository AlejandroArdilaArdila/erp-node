import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { z } from 'zod';
import { columnaProtegida, tablaProtegida } from './datos-protegidos.js';
import {
  type CampoDiccionario,
  DiccionarioDatosRepositorio,
  type TablaDiccionario,
} from './diccionario-datos.repositorio.js';

/** Formatos de columna que acepta el diccionario (los mismos de Dolibarr). */
export const FORMATOS_DICCIONARIO = [
  '',
  'entero',
  'decimales',
  'moneda',
  'moneda_2dec',
  'texto',
  'fecha',
  'fecha_hora',
  'fecha_hora_seg',
  'hora',
  'hora_seg',
] as const;

const error = (status: HttpStatus, mensaje: string) =>
  new HttpException({ error: mensaje }, status);

const recortado = (max: number) => z.string().trim().max(max).default('');

const esquemaCampo = z.object({
  nombre: z.string().regex(/^[A-Za-z0-9_]+$/),
  alias: recortado(255),
  descripcion: recortado(65_000),
  visible: z.boolean().default(true),
  orden: z.number().int().min(0).max(100_000).default(0),
  formato: z.enum(FORMATOS_DICCIONARIO).default(''),
  fija: z.enum(['', 'izquierda', 'derecha']).default(''),
  ancho: z.number().int().min(0).max(100).default(0),
});

const esquemaGuardar = z.object({
  alias: recortado(255),
  descripcion: recortado(65_000),
  palabrasClaveIa: recortado(65_000),
  visible: z.boolean().default(true),
  campos: z.array(esquemaCampo).max(2000).default([]),
});

export interface DetalleDiccionario {
  tabla: TablaDiccionario;
  campos: CampoDiccionario[];
}

/**
 * Diccionario de datos del Generador de informes (reemplaza la ventana «Diccionario» de
 * consulta_dinamica.php): nombre, descripción y visibilidad de cada tabla y columna.
 */
@Injectable()
export class DiccionarioDatosService {
  constructor(
    private readonly repositorio: DiccionarioDatosRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  async tablas(): Promise<TablaDiccionario[]> {
    return (await this.repositorio.tablas()).filter((t) => !tablaProtegida(t.nombre));
  }

  async detalle(nombre: string): Promise<DetalleDiccionario> {
    const tabla = await this.tablaValida(nombre);
    const campos = (await this.repositorio.campos(nombre, tabla.id)).filter(
      (c) => !columnaProtegida(c.nombre),
    );
    return { tabla, campos };
  }

  /**
   * Guarda la tabla y sus campos en una transacción. Un campo sin nada propio (sin nombre,
   * descripción, formato, columna fija ni ancho, y visible) sale del diccionario.
   *
   * Corrige Dolibarr: allí cualquier usuario del generador cambia el diccionario de todos; aquí
   * solo un administrador o quien pueda actualizar todas las consultas. Y un campo marcado como
   * oculto se conserva aunque no tenga otros datos (allí se borraba y volvía a verse).
   */
  async guardar(
    actor: UsuarioAutenticado,
    nombre: string,
    cuerpo: unknown,
    puedeEditar: boolean,
  ): Promise<DetalleDiccionario> {
    if (!actor.admin && !puedeEditar) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador (o quien pueda actualizar todas las consultas) puede cambiar el diccionario.',
      );
    }
    await this.tablaValida(nombre);
    const r = esquemaGuardar.safeParse(cuerpo ?? {});
    if (!r.success) throw error(HttpStatus.BAD_REQUEST, 'Datos del diccionario inválidos.');
    const d = r.data;
    const fisicas = new Set((await this.repositorio.campos(nombre, null)).map((c) => c.nombre));
    for (const c of d.campos) {
      if (!fisicas.has(c.nombre) || columnaProtegida(c.nombre)) {
        throw error(HttpStatus.BAD_REQUEST, `La columna ${c.nombre} no existe en ${nombre}.`);
      }
    }
    await this.transacciones.ejecutar(async (tx) => {
      const idTabla = await this.repositorio.guardarTabla(
        tx,
        nombre,
        {
          alias: d.alias || nombre,
          descripcion: d.descripcion,
          palabrasClaveIa: d.palabrasClaveIa,
          visible: d.visible,
        },
        actor.id,
      );
      for (const c of d.campos) {
        const propio =
          (c.alias !== '' && c.alias !== c.nombre) ||
          c.descripcion !== '' ||
          c.formato !== '' ||
          c.fija !== '' ||
          c.ancho > 0 ||
          !c.visible;
        if (propio) {
          await this.repositorio.guardarCampo(
            tx,
            idTabla,
            { ...c, alias: c.alias || c.nombre },
            actor.id,
          );
        } else {
          await this.repositorio.quitarCampo(tx, idTabla, c.nombre);
        }
      }
    });
    return this.detalle(nombre);
  }

  private async tablaValida(nombre: string): Promise<TablaDiccionario> {
    if (!/^[A-Za-z0-9_]+$/.test(nombre) || tablaProtegida(nombre)) {
      throw error(HttpStatus.NOT_FOUND, 'Tabla no encontrada.');
    }
    const tabla = await this.repositorio.tabla(nombre);
    if (!tabla) throw error(HttpStatus.NOT_FOUND, 'Tabla no encontrada.');
    return tabla;
  }
}
