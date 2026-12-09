import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import type { TipoDocumento } from './apariencia/color';
import { AdjuntosApi } from './pestanas-ficha';
import { abrirVistaPrevia, tipoVistaPrevia, urlVistaPrevia } from './vista-previa';

/**
 * Resumen de una ficha, fijo encima de sus pestañas: imagen (miniatura de la primera imagen de sus
 * documentos, p. ej. la foto del producto; si no hay, iniciales o un ícono), título, detalle y
 * chips (contenido proyectado). Clic en la miniatura: vista previa de sus imágenes.
 *
 *   <erp-resumen-ficha [titulo]="t.nombre" detalle="NIT …" iniciales="CF"
 *                      [documentos]="'/api/web/terceros/' + t.id">
 *     <span class="chip activo">Abierto</span>
 *   </erp-resumen-ficha>
 *
 * Con la clase `ficha-fija` en el contenedor (styles.scss) el resumen queda arriba y solo se
 * desplaza el contenido de la pestaña.
 */
@Component({
  selector: 'erp-resumen-ficha',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (miniatura(); as m) {
      <button class="imagen" (click)="ver()" [attr.aria-label]="'Ver imágenes de ' + titulo()">
        <img [src]="m" alt="" />
      </button>
    } @else {
      <span
        class="avatar"
        [class.inactivo]="inactivo()"
        [attr.data-tono]="tono()"
        [attr.data-doc]="tipoDocumento()"
        [class.con-tipo]="tipoDocumento() !== null"
        [style.background]="color()"
      >
        @if (icono(); as i) {
          <mat-icon>{{ i }}</mat-icon>
        } @else {
          {{ iniciales() }}
        }
      </span>
    }
    <div class="texto">
      <strong>{{ titulo() }}</strong>
      @if (detalle()) {
        <span class="detalle">{{ detalle() }}</span>
      }
      <span class="chips"><ng-content /></span>
    </div>
    <span class="espacio"></span>
    <ng-content select="[acciones]" />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex: none;
      padding-bottom: 0.75rem;
    }
    .imagen,
    .avatar {
      flex: none;
      width: 4rem;
      height: 4rem;
    }
    .imagen {
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      cursor: zoom-in;
    }
    .imagen img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .avatar {
      display: grid;
      place-items: center;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
      font: var(--mat-sys-title-medium);
    }
    .avatar[data-tono='terciario'] {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .avatar.inactivo {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    /* Documento: el color representativo de su tipo (Apariencia), también en borrador. */
    .avatar.con-tipo {
      background: var(--erp-doc-fondo);
      color: var(--erp-doc-texto);
      border-left: 4px solid var(--erp-doc);
    }
    .texto {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    strong {
      font: var(--mat-sys-title-medium);
      overflow-wrap: anywhere;
    }
    .detalle {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.2rem;
    }
    .chips:empty {
      display: none;
    }
    .espacio {
      flex: 1;
    }
    :host ::ng-deep .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    :host ::ng-deep .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    :host ::ng-deep .chip.activo {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    :host ::ng-deep .chip.primario,
    :host ::ng-deep .chip.cliente,
    :host ::ng-deep .chip.pos {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    :host ::ng-deep .chip.prospecto {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    :host ::ng-deep .chip.proveedor,
    :host ::ng-deep .chip.tienda {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    :host ::ng-deep .chip.aviso {
      color: #9a5b00;
      background: color-mix(in srgb, #e69500 16%, transparent);
    }
    :host ::ng-deep .chip.peligro {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    :host ::ng-deep .chip.admin {
      color: #6a4ce2;
      background: color-mix(in srgb, #6a4ce2 12%, transparent);
    }
  `,
})
export class ResumenFicha {
  private readonly api = inject(AdjuntosApi);
  private readonly dialogo = inject(MatDialog);

  readonly titulo = input.required<string>();
  readonly detalle = input<string | null>(null);
  readonly iniciales = input<string | null>(null);
  readonly icono = input<string | null>(null);
  readonly inactivo = input(false);
  /** Color del recuadro sin imagen (p. ej. el de una categoría). */
  readonly color = input<string | null>(null);
  readonly tono = input<'primario' | 'terciario'>('primario');
  /** Tipo de documento: el recuadro toma su color (nucleo/apariencia/color.ts, TipoDocumento). */
  readonly tipoDocumento = input<TipoDocumento | null>(null);
  /** URL de la ficha en la API: su primera imagen es la miniatura (null: sin imagen). */
  readonly documentos = input<string | null>(null);

  private readonly imagenes = signal<Array<{ nombre: string; url: string }>>([]);
  protected readonly miniatura = computed(() => {
    const p = this.imagenes()[0];
    return p ? urlVistaPrevia(p.url) : null;
  });

  constructor() {
    effect(() => {
      const base = this.documentos();
      untracked(() => void this.cargar(base));
    });
  }

  private async cargar(base: string | null): Promise<void> {
    this.imagenes.set([]);
    if (!base) return;
    try {
      const r = await this.api.documentos(base);
      this.imagenes.set(
        r.documentos
          .filter((d) => tipoVistaPrevia(d.nombre) === 'imagen')
          .map((d) => ({ nombre: d.nombre, url: this.api.urlDocumento(base, d.nombre) })),
      );
    } catch {
      // Sin permiso o sin carpeta: sin miniatura.
    }
  }

  protected ver(): void {
    abrirVistaPrevia(this.dialogo, { documentos: this.imagenes(), indice: 0 });
  }
}
