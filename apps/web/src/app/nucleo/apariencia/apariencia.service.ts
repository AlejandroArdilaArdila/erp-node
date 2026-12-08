import { HttpClient } from '@angular/common/http';
import { computed, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  coloresDominantes,
  esquemaMaterial,
  hexARgb,
  completarPaleta,
  type PaletaInterfaz,
  ROLES_SYNCFUSION,
  rgbAHex,
  tripleta,
  umbralesMargen,
  variablesIndicadores,
  variablesZonas,
} from './color';
import { ponerSeparadoresBusqueda } from '../grilla/filtros';

export interface Apariencia {
  paleta: PaletaInterfaz | null;
  hayLogo: boolean;
  hayLogoCuadrado: boolean;
  /** Separadores del "contiene" de las grillas (SEPARADOR_BUSQUEDA y _O de la empresa). */
  separadoresBusqueda?: { y: string; o: string };
}

export const URL_LOGO = '/api/web/apariencia/logo';
/** Logotipo cuadrado de la empresa ("Logotipo (cuadriculado)" en Dolibarr). */
export const URL_LOGO_CUADRADO = '/api/web/apariencia/logo-cuadrado';

/**
 * Paleta de colores de la interfaz: se lee al arrancar (también en la pantalla de ingreso) y se
 * aplica a toda la aplicación como variables CSS: los roles de Angular Material (--mat-sys-*) y los
 * de las grillas de Syncfusion (--color-sf-*). Sin paleta guardada queda la de fábrica, con
 * Syncfusion alineado a ella (su tema trae otro color de fábrica).
 */
@Injectable({ providedIn: 'root' })
export class AparienciaService {
  private readonly http = inject(HttpClient);
  private readonly doc = inject(DOCUMENT);

  readonly guardada = signal<Apariencia | null>(null);
  /** Paleta que se está viendo (la guardada o la vista previa de Apariencia). */
  private readonly vista = signal<PaletaInterfaz | null>(null);
  /** Umbrales de la salud del margen (Cambios de precio…), de la paleta a la vista. */
  readonly umbralesMargen = computed(() => umbralesMargen(this.vista()));

  /** ¿El listado muestra sus indicadores (KPI)? Encendidos salvo que el administrador los apague. */
  kpiActivo(listado: string): boolean {
    return !(this.vista()?.kpisApagados ?? []).includes(listado);
  }
  private aplicadas: string[] = [];

  async cargar(): Promise<void> {
    try {
      const a = await firstValueFrom(this.http.get<Apariencia>('/api/web/apariencia'));
      this.guardada.set(normalizar(a));
      this.aplicar(a.paleta);
      if (a.separadoresBusqueda) ponerSeparadoresBusqueda(a.separadoresBusqueda);
      if (a.hayLogoCuadrado) this.ponerFavicon(`${URL_LOGO_CUADRADO}?tamano=mini`);
    } catch {
      // Sin respuesta: se queda la paleta de fábrica.
      this.aplicar(null);
    }
  }

  async guardar(paleta: PaletaInterfaz): Promise<void> {
    const a = await firstValueFrom(this.http.put<Apariencia>('/api/web/apariencia', paleta));
    this.guardada.set(normalizar(a));
    this.aplicar(a.paleta);
  }

  async restablecer(): Promise<void> {
    const a = await firstValueFrom(this.http.delete<Apariencia>('/api/web/apariencia'));
    this.guardada.set(normalizar(a));
    this.aplicar(a.paleta);
  }

  /** Favicon de la empresa (como Dolibarr, la miniatura del logotipo cuadrado). */
  private ponerFavicon(url: string): void {
    const enlace =
      this.doc.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? this.doc.createElement('link');
    enlace.rel = 'icon';
    enlace.type = 'image/png';
    enlace.href = url;
    if (!enlace.parentNode) this.doc.head.appendChild(enlace);
  }

  /** Aplica una paleta (vista previa o la guardada); null = la de fábrica. */
  aplicar(paleta: PaletaInterfaz | null): void {
    this.vista.set(paleta ? completarPaleta(paleta) : null);
    const estilo = this.doc.documentElement.style;
    for (const v of this.aplicadas) estilo.removeProperty(v);
    this.aplicadas = [];
    const poner = (variable: string, valor: string) => {
      estilo.setProperty(variable, valor);
      this.aplicadas.push(variable);
    };
    if (paleta) {
      const e = esquemaMaterial(paleta);
      for (const [rol, hex] of Object.entries(e)) poner(`--mat-sys-${rol}`, hex);
      for (const [sf, rol] of Object.entries(ROLES_SYNCFUSION)) {
        const hex = e[rol];
        if (hex) poner(`--color-sf-${sf}`, tripleta(hex));
      }
      // Menú, barra, selección de las grillas, insignia, botón principal y negativos.
      for (const [variable, valor] of Object.entries(variablesZonas(completarPaleta(paleta)))) {
        poner(variable, valor);
      }
    } else {
      // Fábrica: Syncfusion toma los colores que resuelve el tema de Material.
      for (const [sf, rol] of Object.entries(ROLES_SYNCFUSION)) {
        const hex = this.colorResuelto(`--mat-sys-${rol}`);
        if (hex) poner(`--color-sf-${sf}`, tripleta(hex));
      }
    }
    // Semáforo, salud del margen, enlaces y tipos de documento: siempre (elegidos o de fábrica).
    for (const [variable, valor] of Object.entries(variablesIndicadores(this.vista()))) {
      poner(variable, valor);
    }
  }

  /** Valor final de una variable de color (resuelve light-dark(), var()…) como hex. */
  private colorResuelto(variable: string): string | null {
    const prueba = this.doc.createElement('span');
    prueba.style.color = `var(${variable})`;
    prueba.style.display = 'none';
    this.doc.body.appendChild(prueba);
    const valor = getComputedStyle(prueba).color;
    prueba.remove();
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(valor);
    return m ? rgbAHex([Number(m[1]), Number(m[2]), Number(m[3])]) : null;
  }

  /** Colores dominantes del logo de la empresa (se lee en un canvas reducido). */
  async coloresDelLogo(): Promise<string[]> {
    const img = new Image();
    img.decoding = 'async';
    img.src = `${URL_LOGO}?t=${Date.now()}`;
    await img.decode();
    const lado = 160;
    const escala = Math.min(
      1,
      lado / Math.max(img.naturalWidth || lado, img.naturalHeight || lado),
    );
    const ancho = Math.max(1, Math.round((img.naturalWidth || lado) * escala));
    const alto = Math.max(1, Math.round((img.naturalHeight || lado) * escala));
    const canvas = this.doc.createElement('canvas');
    canvas.width = ancho;
    canvas.height = alto;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, ancho, alto);
    return coloresDominantes(ctx.getImageData(0, 0, ancho, alto).data);
  }
}

/** Una API anterior (o un valor viejo) puede no traer las zonas: se completan con null. */
function normalizar(a: Apariencia): Apariencia {
  return { ...a, paleta: a.paleta ? completarPaleta(a.paleta) : null };
}

/** Para mostrar: el color tal cual o null si no es un hex válido. */
export function hexValido(valor: string | null | undefined): string | null {
  if (!valor) return null;
  try {
    return rgbAHex(hexARgb(valor));
  } catch {
    return null;
  }
}
