import { Injectable } from '@nestjs/common';
import { formatearFecha, Reloj } from '@erp/shared';
import { CarruselArchivos } from './carrusel.archivos.js';
import { CarruselRepositorio } from './carrusel.repositorio.js';

/** Respuesta de GET /api.php/integrospos/carrusel/activas (contrato apipos). */
export interface CarruselLegado {
  total: number;
  imagenes: Array<{
    rowid: number;
    label: string | null;
    date_start: string;
    date_end: string;
    imagen_base64: string;
  }>;
}

/** Tipo MIME por extensión, como apipos: sensible a mayúsculas ('.PNG' → jpeg). */
function tipoMime(archivo: string): string {
  if (archivo.endsWith('.webp')) return 'image/webp';
  if (archivo.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

@Injectable()
export class CarruselService {
  constructor(
    private readonly imagenes: CarruselRepositorio,
    private readonly archivos: CarruselArchivos,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Réplica de CarruselService::obtenerActivas (apipos): imágenes vigentes hoy,
   * activas, en base64. Las filas cuyo archivo no existe se omiten.
   *
   * Corrige apipos (B2, ADR 0008): "hoy" es la fecha local. apipos usaba UTC y
   * desde las 7:00 p. m. de Colombia ocultaba las imágenes que terminan hoy y
   * mostraba las que empiezan mañana.
   */
  /** Carpeta de las imágenes en el disco de Dolibarr (htdocs/custom/integrospos/frontend/img/…). */
  carpeta(): string {
    return this.archivos.carpeta();
  }

  async activas(): Promise<CarruselLegado> {
    const vigentes = await this.imagenes.vigentes(formatearFecha(this.reloj.ahora()));

    const imagenes: CarruselLegado['imagenes'] = [];
    for (const imagen of vigentes) {
      const contenido = await this.archivos.leer(imagen.archivo);
      if (contenido === null) continue;
      imagenes.push({
        rowid: imagen.id,
        label: imagen.label,
        date_start: imagen.desde,
        date_end: imagen.hasta,
        imagen_base64: `data:${tipoMime(imagen.archivo)};base64,${contenido.toString('base64')}`,
      });
    }
    return { total: imagenes.length, imagenes };
  }
}
