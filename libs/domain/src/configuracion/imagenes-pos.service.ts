import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { phpEntero, phpVacio } from '@erp/shared';
import { ConstantesService } from './constantes.service.js';
import { DocumentosDolibarr, normalizarRutaFlysystem } from './imagenes-pos.archivos.js';

/** Tipo de imagen → constante de llx_const (mismo mapeo que ImagenesService de apipos). */
const CONSTANTE_POR_TIPO: Record<number, string> = {
  1: 'MAIN_INFO_POS_IMAGE_LOGO', // logo de la empresa
  2: 'MAIN_INFO_POS_IMAGE_HOME', // fondo del login
  3: 'MAIN_INFO_POS_IMAGE_OTHER', // encabezado de la tirilla impresa
};

const CARPETA = 'integrospos/images/';

/** Imagen a servir: ruta absoluta en disco y nombre para Content-Disposition. */
export interface ImagenPos {
  ruta: string;
  nombre: string;
}

const error = (status: HttpStatus, message: string) => new HttpException({ message }, status);

/**
 * `$tipo = $request->query('tipo'); $tipo = $tipo !== null ? (int) $tipo : null;`
 * El valor ya pasó por TrimStrings y ConvertEmptyStringsToNull (`entradaLaravel`).
 * `(int)` de un array es 1 si tiene elementos y 0 si está vacío.
 */
export function tipoImagenDeQuery(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  if (Array.isArray(valor)) return valor.length > 0 ? 1 : 0;
  if (typeof valor === 'object') return Object.keys(valor).length > 0 ? 1 : 0;
  return phpEntero(valor);
}

@Injectable()
export class ImagenesPosService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosDolibarr,
  ) {}

  /**
   * Réplica de `ImagenesService::resolverRutaImagen()` de apipos: busca en
   * llx_const el archivo configurado para el tipo y lo ubica en
   * `<DOL_DOCUMENTS_ROOT>/integrospos/images/`.
   *
   * Diferencias con apipos (todas en casos que no deberían darse con datos
   * normales; apipos responde 500 y erp-node 404 "Archivo no encontrado"):
   * - el nombre configurado sale de la carpeta documents o tiene caracteres de
   *   control (Flysystem lanza PathTraversalDetected / CorruptedPathDetected);
   * - el nombre apunta a una carpeta (`exists()` es true y `response()->file()` falla);
   * - DOL_DOCUMENTS_ROOT vacío.
   */
  async resolver(tipo: number | null): Promise<ImagenPos> {
    if (tipo === null) {
      throw error(HttpStatus.BAD_REQUEST, 'Parámetro "tipo" no especificado.');
    }
    const constante = CONSTANTE_POR_TIPO[tipo];
    if (constante === undefined) {
      throw error(HttpStatus.BAD_REQUEST, 'Tipo no válido.');
    }

    const archivo = (await this.constantes.valores([constante])).get(constante);
    if (phpVacio(archivo)) {
      throw error(HttpStatus.NOT_FOUND, `Archivo no configurado para el tipo: ${tipo}`);
    }

    const relativa = `${CARPETA}${archivo}`;
    const noEncontrado = () => error(HttpStatus.NOT_FOUND, `Archivo no encontrado: ${relativa}`);

    const normalizada = normalizarRutaFlysystem(relativa);
    const ruta = normalizada === null ? null : this.documentos.rutaAbsoluta(normalizada);
    if (ruta === null || (await this.documentos.tipo(ruta)) !== 'archivo') {
      throw noEncontrado();
    }
    // basename() de PHP sobre la ruta servida.
    return { ruta, nombre: ruta.slice(ruta.lastIndexOf('/') + 1) };
  }
}
