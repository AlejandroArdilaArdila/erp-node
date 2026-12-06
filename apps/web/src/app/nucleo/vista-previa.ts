import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, type MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { PANEL_DIALOGO } from './panel-lateral';

/** Cómo se puede ver un archivo en el navegador (los mismos tipos que la API entrega en línea). */
export type TipoVistaPrevia = 'imagen' | 'pdf' | 'texto';

const TIPOS: Record<string, TipoVistaPrevia> = {
  png: 'imagen',
  jpg: 'imagen',
  jpeg: 'imagen',
  gif: 'imagen',
  webp: 'imagen',
  bmp: 'imagen',
  pdf: 'pdf',
  txt: 'texto',
  csv: 'texto',
  log: 'texto',
};

export function tipoVistaPrevia(nombre: string): TipoVistaPrevia | null {
  return TIPOS[nombre.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}

/** URL de la vista previa a partir de la de descarga (la API la entrega en línea con ?ver=1). */
export function urlVistaPrevia(urlDescarga: string): string {
  return `${urlDescarga}${urlDescarga.includes('?') ? '&' : '?'}ver=1`;
}

/** Hasta dónde se muestra un texto (lo demás, descargándolo). */
const MAX_TEXTO = 200_000;

export interface DatosVistaPrevia {
  documentos: Array<{ nombre: string; url: string }>;
  indice: number;
}

/**
 * Vista previa de los documentos de una ficha: imágenes, PDF (visor del navegador) y texto; los
 * demás tipos (Word, Excel…) solo se descargan. Flechas para pasar de un documento a otro.
 */
@Component({
  selector: 'erp-vista-previa',
  imports: [
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.arrowleft)': 'mover(-1)',
    '(document:keydown.arrowright)': 'mover(1)',
  },
  template: `
    <header>
      <button
        mat-icon-button
        (click)="mover(-1)"
        [disabled]="indice() === 0"
        aria-label="Anterior"
        matTooltip="Anterior"
      >
        <mat-icon>chevron_left</mat-icon>
      </button>
      <span class="nombre" [title]="actual().nombre">{{ actual().nombre }}</span>
      <span class="posicion">{{ indice() + 1 }} / {{ datos.documentos.length }}</span>
      <button
        mat-icon-button
        (click)="mover(1)"
        [disabled]="indice() === datos.documentos.length - 1"
        aria-label="Siguiente"
        matTooltip="Siguiente"
      >
        <mat-icon>chevron_right</mat-icon>
      </button>
      <a
        mat-icon-button
        [href]="actual().url"
        download
        aria-label="Descargar"
        matTooltip="Descargar"
      >
        <mat-icon>download</mat-icon>
      </a>
      <button mat-icon-button mat-dialog-close aria-label="Cerrar" matTooltip="Cerrar">
        <mat-icon>close</mat-icon>
      </button>
    </header>
    <div class="cuerpo">
      @switch (tipo()) {
        @case ('imagen') {
          <img [src]="enLinea()" [alt]="actual().nombre" />
        }
        @case ('pdf') {
          <iframe [src]="pdf()" [title]="actual().nombre"></iframe>
        }
        @case ('texto') {
          @if (texto(); as t) {
            <pre>{{ t }}</pre>
          } @else {
            <mat-progress-bar mode="indeterminate" />
          }
        }
        @default {
          <div class="sin-vista">
            <mat-icon>description</mat-icon>
            <p>Este tipo de archivo no tiene vista previa.</p>
            <a mat-flat-button [href]="actual().url" download
              ><mat-icon>download</mat-icon> Descargar</a
            >
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.25rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .nombre {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font: var(--mat-sys-title-small);
    }
    .posicion {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
      background: var(--mat-sys-surface-container-low);
    }
    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    iframe {
      width: 100%;
      height: 100%;
      border: 0;
    }
    pre {
      align-self: stretch;
      width: 100%;
      margin: 0;
      padding: 1rem;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 0.85rem;
      background: var(--mat-sys-surface);
    }
    .sin-vista {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .sin-vista > mat-icon {
      font-size: 3rem;
      width: 3rem;
      height: 3rem;
    }
  `,
})
export class VistaPrevia {
  protected readonly datos = inject<DatosVistaPrevia>(MAT_DIALOG_DATA);
  private readonly http = inject(HttpClient);
  private readonly sanitizador = inject(DomSanitizer);

  protected readonly indice = signal(this.datos.indice);
  protected readonly actual = computed(() => this.datos.documentos[this.indice()]!);
  protected readonly tipo = computed(() => tipoVistaPrevia(this.actual().nombre));
  protected readonly enLinea = computed(() => urlVistaPrevia(this.actual().url));
  /** La URL es de la propia API (ruta relativa armada por la aplicación, no por el usuario). */
  protected readonly pdf = computed<SafeResourceUrl>(() =>
    this.sanitizador.bypassSecurityTrustResourceUrl(this.enLinea()),
  );
  protected readonly texto = signal<string | null>(null);

  constructor() {
    effect(() => {
      if (this.tipo() !== 'texto') return;
      const url = this.enLinea();
      untracked(() => void this.cargarTexto(url));
    });
  }

  private async cargarTexto(url: string): Promise<void> {
    this.texto.set(null);
    try {
      const t = await firstValueFrom(this.http.get(url, { responseType: 'text' }));
      this.texto.set(
        t.length > MAX_TEXTO
          ? `${t.slice(0, MAX_TEXTO)}\n\n… (descárguelo para verlo completo)`
          : t,
      );
    } catch {
      this.texto.set('No se pudo leer el archivo.');
    }
  }

  protected mover(paso: number): void {
    const n = this.indice() + paso;
    if (n >= 0 && n < this.datos.documentos.length) this.indice.set(n);
  }
}

/** Abre la vista previa del documento `indice` de la lista. */
export function abrirVistaPrevia(dialogo: MatDialog, datos: DatosVistaPrevia): void {
  dialogo.open<VistaPrevia, DatosVistaPrevia>(VistaPrevia, {
    data: datos,
    maxWidth: '96vw',
    autoFocus: false,
    panelClass: [PANEL_DIALOGO, 'dialogo-vista-previa'],
  });
}
