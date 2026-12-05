import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { cifrarDolibarr, constanteSensibleDolibarr, descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { ConstantesRepositorio } from './constantes.repositorio.js';

/** Entidad global (0) y entidad del cliente (1), en ese orden. */
const ENTIDADES = [0, 1];

@Injectable()
export class ConstantesService {
  constructor(
    private readonly constantes: ConstantesRepositorio,
    private readonly config: AppConfig,
  ) {}

  /**
   * dolibarr_set_const: guarda (o borra, con '') la constante en la entidad, cifrando las
   * sensibles (_KEY, _PASS, _SECRET…) igual que Dolibarr. Va dentro de la transacción del llamador.
   */
  async guardar(
    tx: LegacyEjecutor,
    nombre: string,
    valor: string,
    entidad: number,
    nota = '',
  ): Promise<void> {
    const guardado =
      valor !== '' && constanteSensibleDolibarr(nombre)
        ? cifrarDolibarr(valor, this.config.dolibarrInstanceKey)
        : valor;
    await this.constantes.guardar(tx, { nombre: nombre.trim(), valor: guardado, entidad, nota });
  }

  /** Valor descifrado (getDolGlobalString): las sensibles se guardan con dolcrypt. */
  descifrar(valor: string): string {
    return descifrarDolibarr(valor, this.config.dolibarrInstanceKey) ?? '';
  }

  /**
   * Valores de las constantes pedidas (llx_const). Si una constante existe en
   * la entidad 0 (global) y en la 1, gana la 1, igual que `Conf::setValues()`
   * de Dolibarr y `Configuracion::valores()` de apipos. Las que no existen
   * no aparecen en el mapa.
   */
  async valores(nombres: string[]): Promise<Map<string, string>> {
    const filas = await this.constantes.porNombres(nombres, ENTIDADES);
    // Ordenadas por entidad: la última asignación (entidad 1) sobreescribe a la 0.
    return new Map(filas.map((f) => [f.nombre, f.valor]));
  }

  /** Constantes de esa entidad exacta (sin caer a la 0), ordenadas por nombre en la base. */
  async deEntidad(
    nombres: string[],
    entidad: number,
  ): Promise<Array<{ nombre: string; valor: string }>> {
    const filas = await this.constantes.deEntidadPorNombre(nombres, entidad);
    return filas.map((f) => ({ nombre: f.nombre, valor: f.valor }));
  }

  /** Valor de la constante en esa entidad exacta (sin caer a la entidad 0), o undefined. */
  async valorDeEntidad(nombre: string, entidad: number): Promise<string | undefined> {
    const [fila] = await this.constantes.porNombres([nombre], [entidad]);
    return fila?.valor;
  }

  /**
   * Traducciones cambiadas desde la configuración para el idioma, como Translate de Dolibarr:
   * con MAIN_ENABLE_OVERWRITE_TRANSLATION, la tabla llx_overwrite_trans (la primera fila de una
   * clave gana; "\\n" pasa a salto de línea) y, encima, MAIN_OVERWRITE_TRANS_<idioma>
   * ("clave:valor,clave2:valor2", obsoleta: se aplica al final y gana la última).
   */
  async traduccionesPropias(idioma: string): Promise<Map<string, string>> {
    const nombre = `MAIN_OVERWRITE_TRANS_${idioma}`;
    const v = await this.valores([nombre, 'MAIN_ENABLE_OVERWRITE_TRANSLATION']);
    const out = new Map<string, string>();
    const activa = v.get('MAIN_ENABLE_OVERWRITE_TRANSLATION') ?? '';
    if (activa !== '' && activa !== '0') {
      for (const f of await this.constantes.traduccionesPropias(idioma)) {
        if (!out.get(f.clave))
          out.set(f.clave, f.valor.replaceAll('\\n', '\n').replaceAll('\\\\s', '\\s'));
      }
    }
    for (const par of (v.get(nombre) ?? '').split(',')) {
      const [clave = '', valor] = par.split(':');
      if (valor !== undefined && valor !== '' && valor !== '0') out.set(clave, valor);
    }
    return out;
  }
}
