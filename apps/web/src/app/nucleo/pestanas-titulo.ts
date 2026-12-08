import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from './atajos/atajo';

/** Pestaña extra junto al título (p. ej. la nota crédito de una factura). */
export interface PestanaTitulo {
  id: string;
  texto: string;
  /** Muestra una × para cerrarla. */
  cerrable?: boolean;
  /** Ícono de Material antes del texto. */
  icono?: string;
  /** Texto completo (tooltip y lector de pantalla), p. ej. «Nota crédito NC0012». */
  ayuda?: string;
  /**
   * `trabajo` (por defecto): documento que se está creando, fondo ámbar. `documento`: uno ya
   * creado que se consulta, fondo neutro.
   */
  tono?: 'trabajo' | 'documento';
}

/**
 * Título de una ficha con pestañas a su derecha: el título es la pestaña principal (`null`) y las
 * demás van al lado («MBOY100644 · Cliente | Nota crédito ×»). Lo usan el panel lateral y las
 * ventanas solas cuando la ficha abre un documento de trabajo que necesita todo el espacio
 * (`tono: 'trabajo'`, ámbar) o muestra documentos ya creados (`tono: 'documento'`).
 * F vuelve a la pestaña principal.
 */
@Component({
  selector: 'erp-pestanas-titulo',
  imports: [Atajo, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pestanas" role="tablist" [attr.aria-label]="titulo()">
      <h2 class="pestana principal" [class.activa]="activa() === null">
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="activa() === null"
          erpAtajo="F"
          [erpAtajoEtiqueta]="'Ver ' + titulo()"
          (click)="elegir.emit(null)"
        >
          {{ titulo() }}
        </button>
      </h2>
      @for (p of pestanas(); track p.id) {
        <div
          class="pestana extra"
          [class.documento]="p.tono === 'documento'"
          [class.activa]="activa() === p.id"
        >
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activa() === p.id"
            [attr.aria-label]="p.ayuda ?? p.texto"
            [matTooltip]="p.ayuda ?? ''"
            (click)="elegir.emit(p.id)"
          >
            @if (p.icono) {
              <mat-icon class="icono">{{ p.icono }}</mat-icon>
            }
            {{ p.texto }}
          </button>
          @if (p.cerrable) {
            <button
              type="button"
              class="cerrar"
              [matTooltip]="'Cerrar ' + p.texto"
              [attr.aria-label]="'Cerrar ' + p.texto"
              (click)="cerrarPestana.emit(p.id)"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    /* Con muchas pestañas (recibos, notas) se desplazan a lo ancho; el título se acorta. */
    .pestanas {
      display: flex;
      align-items: stretch;
      gap: 2px;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: thin;
    }
    .pestana {
      display: flex;
      align-items: center;
      min-width: 0;
      margin: 0;
      border-bottom: 3px solid transparent;
      color: var(--mat-sys-on-surface-variant);
    }
    .pestana.activa {
      border-bottom-color: var(--mat-sys-primary);
      color: var(--mat-sys-on-surface);
    }
    .pestana button {
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      cursor: pointer;
      padding: 0.15rem 0.6rem;
    }
    .pestana button:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -2px;
    }
    .principal {
      flex: 0 1 auto;
      min-width: 8rem;
      font-size: 1.15rem;
      font-weight: 600;
    }
    .principal button {
      padding-left: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 100%;
    }
    .extra {
      flex: none;
      font-weight: 600;
      background: var(--erp-nota-fondo);
      color: var(--erp-nota);
      border-top: 1px solid var(--erp-nota-borde);
      border-inline: 1px solid var(--erp-nota-borde);
    }
    .extra.activa {
      border-bottom-color: var(--erp-nota);
    }
    .extra.documento {
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
      border-color: var(--mat-sys-outline-variant);
      font-weight: 500;
    }
    .extra.documento.activa {
      color: var(--mat-sys-on-surface);
      border-bottom-color: var(--mat-sys-primary);
    }
    .extra button {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      white-space: nowrap;
    }
    .icono {
      font-size: 1.05rem;
      width: 1.05rem;
      height: 1.05rem;
    }
    .cerrar {
      display: flex;
      align-items: center;
      padding: 0 0.35rem !important;
    }
    .cerrar mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
  `,
})
export class PestanasTitulo {
  readonly titulo = input.required<string>();
  readonly pestanas = input<PestanaTitulo[]>([]);
  /** Pestaña activa: `null` es la del título. */
  readonly activa = input<string | null>(null);
  readonly elegir = output<string | null>();
  readonly cerrarPestana = output<string>();
}
