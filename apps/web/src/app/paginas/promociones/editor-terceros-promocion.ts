import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type CategoriaPromocion,
  CLIENTES_PROMOCION,
  type CualTerceros,
  type FichaPromocion,
  PromocionesApi,
  PROVEEDORES_PROMOCION,
  type TerceroPromocion,
} from './promociones-api';

/** Espera tras escribir antes de buscar. */
const ESPERA_BUSQUEDA_MS = 300;

/**
 * Pasos 2 y 3 del asistente de integros (Clientes / Proveedores de la promoción), según lo elegido en
 * los parámetros: elegidos → buscador con casillas (cada casilla se guarda al marcarla) y "todos los
 * de la búsqueda"; categorías → lista de categorías con casillas; todos o fidelización → nada que
 * elegir. Quitar un proveedor retira los productos que solo él surte (la API lo informa).
 */
@Component({
  selector: 'erp-editor-terceros-promocion',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @switch (modo()) {
      @case (3) {
        <p class="ayuda">
          {{
            cual() === 'clientes'
              ? 'La promoción solo aplica a los clientes marcados.'
              : 'Solo entran productos de los proveedores marcados. Quitar un proveedor retira de la promoción los productos que solo él surte.'
          }}
        </p>
        <div class="barra">
          <mat-form-field class="buscar" subscriptSizing="dynamic">
            <mat-label>Buscar por nombre, documento o código</mat-label>
            <mat-icon matPrefix>search</mat-icon>
            <input matInput [value]="busqueda()" (input)="escribir($any($event.target).value)" />
          </mat-form-field>
          <mat-checkbox [checked]="soloElegidos()" (change)="soloElegidos.set($event.checked)">
            Solo los elegidos
          </mat-checkbox>
          <span class="espacio"></span>
          <button mat-stroked-button (click)="todos('agregar')" [disabled]="ocupado() || !total()">
            <mat-icon>done_all</mat-icon> Agregar los {{ total() }} de la búsqueda
          </button>
          <button
            mat-button
            (click)="todos('quitar')"
            [disabled]="ocupado() || !elegidosVisibles()"
          >
            <mat-icon>remove_done</mat-icon> Quitar los de la búsqueda
          </button>
        </div>
        <p class="conteo">
          {{ total() }} {{ total() === 1 ? 'coincide' : 'coinciden' }}
          @if (total() > terceros().length) {
            · se muestran {{ terceros().length }}: afine la búsqueda
          }
        </p>
        <ul class="lista">
          @for (t of terceros(); track t.id) {
            <li>
              <mat-checkbox
                [checked]="t.elegido"
                [disabled]="ocupado()"
                (change)="marcar(t, $event.checked)"
              >
                <strong>{{ t.nombre }}</strong>
                <span class="tenue"
                  >{{ t.documento ? ' · ' + t.documento : ''
                  }}{{ t.ciudad ? ' · ' + t.ciudad : '' }}</span
                >
              </mat-checkbox>
            </li>
          } @empty {
            <li class="vacio">Ninguno coincide.</li>
          }
        </ul>
      }
      @case (2) {
        <p class="ayuda">La promoción aplica a los {{ cual() }} de las categorías marcadas.</p>
        <ul class="lista">
          @for (c of categorias(); track c.id) {
            <li>
              <mat-checkbox
                [checked]="c.elegida"
                [disabled]="ocupado()"
                (change)="marcarCategoria(c, $event.checked)"
                >{{ c.nombre }}</mat-checkbox
              >
            </li>
          } @empty {
            <li class="vacio">
              No hay categorías de {{ cual() }}: créelas en Productos e inventario › Categorías.
            </li>
          }
        </ul>
      }
      @default {
        <p class="ayuda">
          <mat-icon>info</mat-icon>
          {{ textoModo() }}. Para elegir {{ cual() }} o categorías, cámbielo en Parámetros.
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error,
    .ayuda {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .buscar {
      flex: 1;
      min-width: 16rem;
    }
    .espacio {
      flex: 1;
    }
    .conteo {
      margin: 0.5rem 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .lista {
      margin: 0;
      padding: 0;
      list-style: none;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .lista li {
      padding: 0.15rem 0.25rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .tenue,
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      padding: 0.75rem 0.25rem;
    }
  `,
})
export class EditorTercerosPromocion {
  private readonly api = inject(PromocionesApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly promocion = input.required<FichaPromocion>();
  readonly cual = input.required<CualTerceros>();
  /** Algo cambió (para refrescar la ficha). */
  readonly cambiada = output<void>();

  protected readonly busqueda = signal('');
  protected readonly soloElegidos = signal(false);
  protected readonly terceros = signal<TerceroPromocion[]>([]);
  protected readonly total = signal(0);
  protected readonly categorias = signal<CategoriaPromocion[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  /** "Aplicar a" (clientes) o "Proveedores" (proveedores) del paso 1. */
  protected readonly modo = computed(() =>
    this.cual() === 'clientes' ? this.promocion().clientes : this.promocion().proveedores,
  );
  protected readonly textoModo = computed(() =>
    this.cual() === 'clientes'
      ? (CLIENTES_PROMOCION[this.modo()] ?? 'Sin definir')
      : (PROVEEDORES_PROMOCION[this.modo()] ?? 'Sin definir'),
  );
  protected readonly elegidosVisibles = computed(() => this.terceros().some((t) => t.elegido));
  private espera: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const id = this.promocion().id;
      const modo = this.modo();
      const cual = this.cual();
      const q = this.busqueda();
      const solo = this.soloElegidos();
      untracked(() => {
        if (modo === 3) void this.buscar(id, cual, q, solo);
        else if (modo === 2) void this.cargarCategorias(id, cual);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.espera) clearTimeout(this.espera);
    });
  }

  protected escribir(v: string): void {
    if (this.espera) clearTimeout(this.espera);
    this.espera = setTimeout(() => this.busqueda.set(v.trim()), ESPERA_BUSQUEDA_MS);
  }

  private async buscar(id: number, cual: CualTerceros, q: string, solo: boolean): Promise<void> {
    await this.trabajar(async () => {
      const r = await this.api.buscarTerceros(id, cual, q, solo);
      this.terceros.set(r.terceros);
      this.total.set(r.total);
    });
  }

  private async cargarCategorias(id: number, cual: CualTerceros): Promise<void> {
    await this.trabajar(async () =>
      this.categorias.set(await this.api.categoriasPromocion(id, cual)),
    );
  }

  protected async marcar(t: TerceroPromocion, si: boolean): Promise<void> {
    await this.cambiar({ accion: si ? 'agregar' : 'quitar', ids: [t.id] });
  }

  protected async todos(accion: 'agregar' | 'quitar'): Promise<void> {
    const q = this.busqueda();
    const ok = await confirmar(this.dialogo, {
      titulo: accion === 'agregar' ? `Agregar ${this.cual()}` : `Quitar ${this.cual()}`,
      mensaje:
        accion === 'agregar'
          ? `¿Agregar los ${this.total()} ${this.cual()} ${q ? `que coinciden con "${q}"` : 'que hay'}?`
          : `¿Quitar de la promoción los ${this.cual()} ${q ? `que coinciden con "${q}"` : 'elegidos (todos)'}?` +
            (this.cual() === 'proveedores'
              ? ' Se retirarán los productos que solo ellos surten.'
              : ''),
      aceptar: accion === 'agregar' ? 'Agregar' : 'Quitar',
      peligro: accion === 'quitar',
    });
    if (ok) await this.cambiar({ accion, busqueda: q });
  }

  private async cambiar(cambio: {
    accion: 'agregar' | 'quitar';
    ids?: number[];
    busqueda?: string;
  }): Promise<void> {
    const p = this.promocion();
    await this.trabajar(async () => {
      const r = await this.api.cambiarTerceros(p.id, this.cual(), cambio);
      if (r.productosRetirados > 0) {
        this.aviso.open(
          `Se retiraron ${r.productosRetirados} producto(s) que solo surtía ese proveedor.`,
          'Cerrar',
          { duration: 6000 },
        );
      }
      await this.buscar(p.id, this.cual(), this.busqueda(), this.soloElegidos());
      if (r.cambios > 0) this.cambiada.emit();
    });
  }

  protected async marcarCategoria(c: CategoriaPromocion, si: boolean): Promise<void> {
    const p = this.promocion();
    await this.trabajar(async () => {
      const r = await this.api.cambiarCategorias(p.id, this.cual(), {
        accion: si ? 'agregar' : 'quitar',
        ids: [c.id],
      });
      this.categorias.set(await this.api.categoriasPromocion(p.id, this.cual()));
      if (r.cambios > 0) this.cambiada.emit();
    });
  }

  private async trabajar(fn: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      // Lo que se ve debe seguir siendo lo guardado (una casilla que no se guardó vuelve atrás).
      const p = this.promocion();
      if (this.modo() === 3) {
        const r = await this.api
          .buscarTerceros(p.id, this.cual(), this.busqueda(), this.soloElegidos())
          .catch(() => null);
        if (r) this.terceros.set(r.terceros);
      }
    } finally {
      this.ocupado.set(false);
    }
  }
}
