import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { SesionService } from '../../nucleo/sesion.service';
import { INFORMES_CARTERA } from './definiciones-cartera';
import { INFORMES_COMPRAS } from './definiciones-compras';
import { INFORMES_INVENTARIO } from './definiciones-inventario';
import { INFORMES_RENTABILIDAD } from './definiciones-rentabilidad';
import { INFORMES_VENTAS } from './definiciones-ventas';
import { InformeComponente } from './informe';
import type { DefInforme } from './informes-def';

const TODOS: DefInforme[] = [
  ...INFORMES_VENTAS,
  ...INFORMES_INVENTARIO,
  ...INFORMES_COMPRAS,
  ...INFORMES_RENTABILIDAD,
  ...INFORMES_CARTERA,
];
const GRUPOS: DefInforme['grupo'][] = ['Ventas', 'Inventario', 'Compras', 'Rentabilidad', 'Cartera'];

/**
 * Informes (/m/informes): la lista de los informes que el usuario puede ver, por área, a la
 * izquierda y el elegido (`?informe=<clave>`) a la derecha. Sin informe elegido, la lista con la
 * descripción de cada uno.
 */
@Component({
  selector: 'erp-informes',
  imports: [InformeComponente, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (grupos().length === 0) {
      <p class="tenue">No tiene permiso para ver ningún informe.</p>
    } @else {
      <nav class="lista" aria-label="Informes">
        @for (g of grupos(); track g.grupo) {
          <h3>{{ g.grupo }}</h3>
          @for (d of g.informes; track d.clave) {
            <button
              type="button"
              [class.activo]="d.clave === actual()?.clave"
              [attr.aria-current]="d.clave === actual()?.clave ? 'page' : null"
              (click)="abrir(d)"
              [title]="d.descripcion"
            >
              <mat-icon>{{ d.icono }}</mat-icon>
              <span>{{ d.titulo }}</span>
            </button>
          }
        }
      </nav>
      <section class="contenido">
        @if (actual(); as d) {
          <erp-informe [def]="d" />
        } @else {
          <div class="portada">
            <h2>Informes</h2>
            @for (g of grupos(); track g.grupo) {
              <h3>{{ g.grupo }}</h3>
              <div class="tarjetas">
                @for (d of g.informes; track d.clave) {
                  <button type="button" class="tarjeta" (click)="abrir(d)">
                    <mat-icon>{{ d.icono }}</mat-icon>
                    <strong>{{ d.titulo }}</strong>
                    <span>{{ d.descripcion }}</span>
                  </button>
                }
              </div>
            }
          </div>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      gap: 1rem;
      height: 100%;
      min-height: 0;
    }
    .lista {
      flex: none;
      width: 16rem;
      overflow-y: auto;
      border-right: 1px solid var(--mat-sys-outline-variant);
      padding-right: 0.5rem;
    }
    h3 {
      margin: 0.9rem 0 0.3rem;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--mat-sys-on-surface-variant);
    }
    .lista h3:first-child {
      margin-top: 0;
    }
    .lista button {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.4rem 0.5rem;
      border: 0;
      border-radius: 0;
      background: none;
      color: inherit;
      font: inherit;
      font-size: 0.875rem;
      text-align: left;
      cursor: pointer;
    }
    .lista button:hover,
    .lista button:focus-visible {
      background: var(--mat-sys-surface-container-high);
    }
    .lista button.activo {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
      font-weight: 600;
    }
    .lista mat-icon {
      flex: none;
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
    }
    .contenido {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    erp-informe {
      flex: 1;
      min-height: 0;
    }
    .portada {
      overflow-y: auto;
    }
    .portada h2 {
      margin: 0 0 0.5rem;
      font-size: 1.2rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
      gap: 0.6rem;
    }
    .tarjeta {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.2rem 0.6rem;
      align-items: start;
      padding: 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0;
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .tarjeta:hover,
    .tarjeta:focus-visible {
      background: var(--mat-sys-surface-container-high);
    }
    .tarjeta mat-icon {
      grid-row: span 2;
      color: var(--mat-sys-primary);
    }
    .tarjeta span {
      font-size: 0.82rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class InformesPagina {
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly clave = toSignal(this.ruta.queryParamMap.pipe(map((q) => q.get('informe'))), {
    initialValue: null,
  });

  /** Los informes que puede ver, por área. */
  protected readonly grupos = computed(() =>
    GRUPOS.map((grupo) => ({
      grupo,
      informes: TODOS.filter((d) => d.grupo === grupo && this.sesion.tiene(d.permiso)),
    })).filter((g) => g.informes.length > 0),
  );

  protected readonly actual = computed(() => {
    const c = this.clave();
    return this.grupos()
      .flatMap((g) => g.informes)
      .find((d) => d.clave === c) ?? null;
  });

  protected abrir(d: DefInforme): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { informe: d.clave } });
  }
}
