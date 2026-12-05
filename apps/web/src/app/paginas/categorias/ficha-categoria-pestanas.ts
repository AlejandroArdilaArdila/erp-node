import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import type { ClaveTipoCategoria, FichaCategoria } from './categorias-api';
import { ElementosCategoria } from './elementos-categoria';
import { FichaCategoriaComponente } from './ficha-categoria';

/** Nombre de los elementos de cada tipo (encabezado de la pestaña Elementos). */
export const TITULO_ELEMENTOS: Record<ClaveTipoCategoria, string> = {
  producto: 'Productos y servicios',
  proveedor: 'Proveedores',
  cliente: 'Clientes',
  contacto: 'Contactos',
  cuenta: 'Cuentas bancarias',
  usuario: 'Usuarios',
  bodega: 'Bodegas',
};

/**
 * Ficha de categoría con sus pestañas: Categoría (datos) y Elementos (lo que tiene, como
 * viewcat.php). Elementos se muestra con el permiso de ver el módulo de esos elementos.
 */
@Component({
  selector: 'erp-ficha-categoria-pestanas',
  imports: [
    MatIconModule,
    MatTabsModule,
    ResumenFicha,
    FichaCategoriaComponente,
    ElementosCategoria,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @let n = idNumero();
    @if (n === null) {
      <erp-ficha-categoria
        [id]="'nuevo'"
        [tipo]="tipo()"
        [idPadre]="idPadre()"
        (creado)="creado.emit($event)"
      />
    } @else {
      @if (categoria(); as c) {
        <erp-resumen-ficha
          [titulo]="c.nombre"
          [detalle]="c.ruta.length > 0 ? rutaTexto(c) : 'Categoría raíz'"
          [icono]="c.subcategorias > 0 ? 'folder' : 'label'"
          [color]="c.color ? '#' + c.color : null"
        >
          <span class="chip">{{ c.total }} {{ c.total === 1 ? 'elemento' : 'elementos' }}</span>
          @if (c.subcategorias > 0) {
            <span class="chip">{{ c.subcategorias }} subcategorías</span>
          }
          @if (!c.visible) {
            <span class="chip"><mat-icon>visibility_off</mat-icon> Oculta</span>
          }
        </erp-resumen-ficha>
      }
      <mat-tab-group
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
      >
        <mat-tab label="Categoría">
          <erp-ficha-categoria
            [id]="n"
            (cargado)="categoria.set($event)"
            (cambiado)="cambiado.emit($event)"
            (eliminado)="eliminado.emit($event)"
          />
        </mat-tab>
        @if (categoria(); as c) {
          @if (c.verElementos) {
            <mat-tab [label]="'Elementos (' + c.total + ')'">
              <ng-template matTabContent>
                <erp-elementos-categoria
                  [idCategoria]="n"
                  [tipo]="c.tipo"
                  [titulo]="titulos[c.tipo]"
                  [vincular]="c.vincular"
                  (cambiado)="elementosCambiados()"
                />
              </ng-template>
            </mat-tab>
          }
        }
      </mat-tab-group>
    }
  `,
  styles: `
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
  `,
})
export class FichaCategoriaPestanas {
  /** Número de la categoría o 'nuevo' (con `tipo` y el padre propuesto). */
  readonly id = input.required<number | 'nuevo'>();
  readonly tipo = input<ClaveTipoCategoria | null>(null);
  readonly idPadre = input<number | null>(null);
  readonly cambiado = output<FichaCategoria>();
  readonly creado = output<FichaCategoria>();
  readonly eliminado = output<number>();
  /** Se agregaron o quitaron elementos (cambian los totales del árbol). */
  readonly elementos = output<void>();

  protected readonly titulos = TITULO_ELEMENTOS;
  protected readonly pestana = signal(0);
  protected readonly categoria = signal<FichaCategoria | null>(null);
  private readonly ficha = viewChild(FichaCategoriaComponente);

  protected rutaTexto(c: FichaCategoria): string {
    return c.ruta.map((r) => r.nombre).join(' › ');
  }

  protected readonly idNumero = computed(() => {
    const id = this.id();
    return id === 'nuevo' ? null : id;
  });

  protected elementosCambiados(): void {
    this.ficha()?.recargar();
    this.elementos.emit();
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.ficha()?.sucio() ?? false;
  }
}
