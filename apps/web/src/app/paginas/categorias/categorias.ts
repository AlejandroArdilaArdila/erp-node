import { ClicDoble } from '../../nucleo/clic-doble';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { conHijos, renglones } from './arbol';
import {
  type Categoria,
  CategoriasApi,
  type ClaveTipoCategoria,
  type FichaCategoria,
  type TipoCategoria,
} from './categorias-api';
import { FichaCategoriaPestanas } from './ficha-categoria-pestanas';

/**
 * Categorías (reemplaza categories/index.php y categorie_list.php): un árbol por tipo (productos,
 * clientes, proveedores, contactos, cuentas bancarias, usuarios, bodegas: los de módulos
 * encendidos) con búsqueda, total de elementos y la ficha en el panel lateral. La URL guarda el
 * tipo (?tipo=) y la ficha abierta (?ficha=), para compartirla o volver con Atrás.
 */
@Component({
  selector: 'erp-categorias',
  imports: [
    ClicDoble,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
    PanelLateral,
    FichaCategoriaPestanas,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>category</mat-icon> Categorías</h1>
      <span class="espacio"></span>
      @if (puedeCrear() && tipoActual()) {
        <button mat-flat-button (click)="nueva(null)">
          <mat-icon>add</mat-icon> Nueva categoría
        </button>
      }
    </header>

    @if (tipos().length > 1) {
      <mat-button-toggle-group
        class="tipos"
        [value]="tipoActual()"
        (change)="elegirTipo($event.value)"
        aria-label="Tipo de categoría"
      >
        @for (t of tipos(); track t.clave) {
          <mat-button-toggle [value]="t.clave">
            <mat-icon>{{ t.icono }}</mat-icon> {{ t.titulo }}
            <span class="cuenta">{{ t.total }}</span>
          </mat-button-toggle>
        }
      </mat-button-toggle-group>
    }

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <section class="arbol" aria-label="Árbol de categorías">
      <div class="barra">
        <mat-form-field class="buscar" subscriptSizing="dynamic">
          <mat-icon matIconPrefix>search</mat-icon>
          <mat-label>Buscar por nombre o código</mat-label>
          <input matInput [ngModel]="busqueda()" (ngModelChange)="busqueda.set($event)" />
          @if (busqueda()) {
            <button
              matIconSuffix
              mat-icon-button
              aria-label="Limpiar búsqueda"
              (click)="busqueda.set('')"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
        </mat-form-field>
        <span class="total">{{ categorias().length }} categorías</span>
        <span class="espacio"></span>
        <button mat-button (click)="expandirTodo()" [disabled]="!!busqueda()">
          <mat-icon>unfold_more</mat-icon> Expandir todo
        </button>
        <button mat-button (click)="contraerTodo()" [disabled]="!!busqueda()">
          <mat-icon>unfold_less</mat-icon> Contraer todo
        </button>
      </div>
      @if (cargando()) {
        <mat-progress-bar mode="indeterminate" />
      }

      <ul class="lista" role="tree" [attr.aria-busy]="cargando()">
        @for (r of filas(); track r.nodo.id) {
          <li
            role="treeitem"
            [attr.aria-level]="r.nivel + 1"
            [attr.aria-expanded]="r.hijos > 0 ? r.abierto : null"
            [attr.aria-selected]="ficha() === r.nodo.id"
            [class.seleccionada]="ficha() === r.nodo.id"
            [class.atenuada]="!r.coincide"
            [style.padding-left.rem]="r.nivel * 1.5"
          >
            @if (r.hijos > 0) {
              <button
                mat-icon-button
                class="plegar"
                (click)="alternar(r.nodo.id)"
                [disabled]="!!busqueda()"
                [attr.aria-label]="(r.abierto ? 'Contraer ' : 'Expandir ') + r.nodo.nombre"
              >
                <mat-icon>{{ r.abierto ? 'expand_more' : 'chevron_right' }}</mat-icon>
              </button>
            } @else {
              <span class="plegar"></span>
            }
            <button
              class="nodo"
              [urlDobleClic]="'/v/categorias/' + r.nodo.id"
              (clicSimple)="abrir(r.nodo.id)"
            >
              <span
                class="color"
                [style.background]="r.nodo.color ? '#' + r.nodo.color : null"
                [class.sin-color]="!r.nodo.color"
              ></span>
              @if (r.nodo.codigo) {
                <span class="codigo">{{ r.nodo.codigo }}</span>
              }
              <span class="nombre">{{ r.nodo.nombre }}</span>
              @if (r.hijos > 0) {
                <span class="subs" matTooltip="Subcategorías">
                  <mat-icon>folder</mat-icon>{{ r.hijos }}
                </span>
              }
              @if (!r.nodo.visible) {
                <mat-icon class="oculta" matTooltip="Oculta">visibility_off</mat-icon>
              }
              <span class="cuenta" matTooltip="Elementos en esta categoría">{{
                r.nodo.total
              }}</span>
            </button>
            @if (puedeCrear()) {
              <button
                mat-icon-button
                class="agregar-hija"
                (click)="nueva(r.nodo.id)"
                matTooltip="Nueva subcategoría"
                [attr.aria-label]="'Nueva subcategoría de ' + r.nodo.nombre"
              >
                <mat-icon>add</mat-icon>
              </button>
            }
          </li>
        } @empty {
          @if (!cargando()) {
            <li class="vacio">
              <mat-icon>category</mat-icon>
              {{
                busqueda()
                  ? 'Ninguna categoría coincide con la búsqueda.'
                  : 'No hay categorías de este tipo.'
              }}
            </li>
          }
        }
      </ul>
    </section>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="tituloFicha()"
        [subtitulo]="'Categoría · ' + (tipoInfo()?.titulo ?? '')"
        [urlVentana]="f === 'nuevo' ? null : '/v/categorias/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-categoria-pestanas
          [id]="f"
          [tipo]="tipoActual()"
          [idPadre]="padreNueva()"
          (cambiado)="refrescar()"
          (creado)="creada($event)"
          (eliminado)="eliminada()"
          (elementos)="refrescar()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .espacio {
      flex: 1;
    }
    .tipos {
      flex-wrap: wrap;
      align-self: flex-start;
    }
    .tipos mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      vertical-align: -3px;
    }
    .cuenta {
      display: inline-block;
      min-width: 1.5rem;
      margin-left: 0.35rem;
      padding: 0 0.4rem;
      font-size: 0.75rem;
      font-weight: 600;
      text-align: center;
      font-variant-numeric: tabular-nums;
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .arbol {
      flex: 1;
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      padding: 0.5rem 0.75rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .buscar {
      flex: 0 1 24rem;
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .lista {
      list-style: none;
      margin: 0;
      padding: 0.25rem 0;
    }
    .lista li {
      display: flex;
      align-items: center;
      min-height: 2.5rem;
      border-bottom: 1px solid var(--mat-sys-surface-container-high);
    }
    .lista li:hover {
      background: var(--mat-sys-surface-container-low);
    }
    .lista li.seleccionada {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .lista li.atenuada .nombre {
      color: var(--mat-sys-on-surface-variant);
    }
    .plegar {
      flex: none;
      width: 40px;
    }
    .nodo {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      min-width: 0;
      padding: 0.4rem 0.5rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .nodo:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -2px;
    }
    .color {
      flex: none;
      width: 0.9rem;
      height: 0.9rem;
      border-radius: 50%;
      border: 1px solid rgb(0 0 0 / 0.15);
    }
    .color.sin-color {
      background: var(--mat-sys-surface-container-highest);
    }
    .codigo {
      flex: none;
      padding: 0 0.35rem;
      font-family: var(--erp-fuente-mono, ui-monospace, monospace);
      font-size: 0.78rem;
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .nombre {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .subs {
      display: inline-flex;
      align-items: center;
      gap: 0.15rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .subs mat-icon,
    .oculta {
      font-size: 16px;
      width: 16px;
      height: 16px;
    }
    .oculta {
      color: #9a5b00;
    }
    .nodo .cuenta {
      margin-left: auto;
    }
    .agregar-hija {
      flex: none;
      opacity: 0;
    }
    .lista li:hover .agregar-hija,
    .agregar-hija:focus-visible {
      opacity: 1;
    }
    .vacio {
      gap: 0.5rem;
      padding: 1rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CategoriasPagina {
  private readonly api = inject(CategoriasApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly fichaComp = viewChild(FichaCategoriaPestanas);

  protected readonly puedeCrear = computed(() => this.sesion.tiene('categorie.creer'));
  protected readonly tipos = signal<TipoCategoria[]>([]);
  protected readonly categorias = signal<Categoria[]>([]);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly busqueda = signal('');
  protected readonly abiertos = signal<ReadonlySet<number>>(new Set());

  private readonly parametros = toSignal(this.ruta.queryParamMap, {
    initialValue: this.ruta.snapshot.queryParamMap,
  });
  /** Tipo pedido en la URL, o el primero disponible. */
  protected readonly tipoActual = computed((): ClaveTipoCategoria | null => {
    const pedido = this.parametros().get('tipo');
    const tipos = this.tipos();
    return (tipos.find((t) => t.clave === pedido) ?? tipos[0])?.clave ?? null;
  });
  protected readonly tipoInfo = computed(() =>
    this.tipos().find((t) => t.clave === this.tipoActual()),
  );
  /** Ficha abierta: id, 'nuevo' o null (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return v && Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly padreNueva = computed(() => {
    const n = Number(this.parametros().get('padre'));
    return Number.isInteger(n) && n > 0 ? n : null;
  });
  private readonly nombreAbierto = signal<string | null>(null);
  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nueva categoría';
    return this.categorias().find((c) => c.id === f)?.nombre ?? this.nombreAbierto() ?? 'Categoría';
  });

  protected readonly filas = computed(() =>
    renglones(this.categorias(), this.abiertos(), this.busqueda()),
  );

  /** Solo se pinta la respuesta de la última petición. */
  private peticion = 0;

  constructor() {
    void this.cargarTipos();
    // Cambia el tipo: se carga su árbol con las raíces abiertas.
    effect(() => {
      const tipo = this.tipoActual();
      if (tipo) untracked(() => void this.cargarArbol(tipo, true));
    });
  }

  private async cargarTipos(): Promise<void> {
    try {
      this.tipos.set(await this.api.tipos());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargarArbol(tipo: ClaveTipoCategoria, inicial: boolean): Promise<void> {
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const lista = await this.api.arbol(tipo);
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.categorias.set(lista);
      if (inicial) {
        this.abiertos.set(new Set(lista.filter((c) => c.idPadre === null).map((c) => c.id)));
      }
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  protected async elegirTipo(tipo: ClaveTipoCategoria): Promise<void> {
    if (!(await this.puedeDejarFicha())) return;
    this.busqueda.set('');
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { tipo, ficha: null, padre: null },
    });
  }

  protected alternar(id: number): void {
    this.abiertos.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected contraerTodo(): void {
    this.abiertos.set(new Set());
  }

  protected expandirTodo(): void {
    this.abiertos.set(conHijos(this.categorias()));
  }

  protected abrir(id: number): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: id, padre: null },
      queryParamsHandling: 'merge',
    });
  }

  protected nueva(idPadre: number | null): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: 'nuevo', padre: idPadre, tipo: this.tipoActual() },
      queryParamsHandling: 'merge',
    });
  }

  private async puedeDejarFicha(): Promise<boolean> {
    if (!this.fichaComp()?.sucio()) return true;
    return confirmar(this.dialogo, {
      titulo: 'Cambios sin guardar',
      mensaje: 'Si cierra la ficha se perderán los cambios.',
      aceptar: 'Cerrar sin guardar',
      cancelar: 'Seguir editando',
    });
  }

  protected async cerrar(): Promise<void> {
    if (!(await this.puedeDejarFicha())) return;
    this.nombreAbierto.set(null);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: null, padre: null },
      queryParamsHandling: 'merge',
    });
  }

  /** Se guardó o cambiaron sus elementos: árbol y totales al día, sin plegar lo abierto. */
  protected refrescar(): void {
    const tipo = this.tipoActual();
    if (tipo) void this.cargarArbol(tipo, false);
    void this.cargarTipos();
  }

  protected creada(c: FichaCategoria): void {
    this.nombreAbierto.set(c.nombre);
    // Que se vea: su padre queda abierto.
    if (c.idPadre !== null) {
      const padre = c.idPadre;
      this.abiertos.update((s) => new Set([...s, ...c.ruta.map((r) => r.id), padre]));
    }
    this.refrescar();
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: c.id, padre: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected eliminada(): void {
    this.nombreAbierto.set(null);
    this.refrescar();
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: null },
      queryParamsHandling: 'merge',
    });
  }
}
