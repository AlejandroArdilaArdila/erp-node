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
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  CategoriasApi,
  type ClaveTipoCategoria,
  type ElementoCategoria,
  urlFichaElemento,
} from './categorias-api';

const POR_PAGINA = 50;
/** Lo más que devuelve el servidor por petición (al exportar se pide por bloques). */
const MAXIMO_SERVIDOR = 200;

/** Fila de la grilla. */
interface FilaElemento {
  id: number;
  texto: string;
  detalle: string;
  estado: 'Activo' | 'Inactivo';
  original: ElementoCategoria;
}
const aFila = (e: ElementoCategoria): FilaElemento => ({
  id: e.id,
  texto: e.texto,
  detalle: e.detalle ?? '',
  estado: e.activo ? 'Activo' : 'Inactivo',
  original: e,
});

/**
 * Elementos de una categoría (reemplaza la lista de categories/viewcat.php): buscar, agregar varios
 * a la vez (con búsqueda de los que aún no están) y quitar los seleccionados. Agregar o quitar
 * exige categorie.creer y el permiso del módulo del elemento (`vincular`).
 *
 * Grilla `categoria-elementos` paginada en el servidor (hasta 200 por página). El servidor solo
 * busca por texto o detalle: la búsqueda es el campo "Buscar en la categoría" (no hay filtro por
 * columna ni orden; el servidor ordena por nombre). Clic o Enter en una fila la marca o desmarca
 * (si se puede quitar); doble clic o Ctrl+Enter abre la ficha en una ventana nueva. Exportar trae
 * todos los elementos con la búsqueda aplicada. Atajos: B buscar en la categoría, Q quitar los
 * marcados (además los de la grilla: G, E, V, R, L, C, T).
 */
@Component({
  selector: 'erp-elementos-categoria',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error() ?? c.error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (vincular()) {
      <section class="agregar" aria-label="Agregar elementos">
        <mat-form-field class="buscador">
          <mat-label>Agregar {{ titulo().toLowerCase() }}</mat-label>
          <mat-icon matIconPrefix>add</mat-icon>
          <input
            matInput
            [ngModel]="textoCandidato()"
            (ngModelChange)="buscarCandidatos($event)"
            [matAutocomplete]="auto"
            placeholder="Escriba para buscar…"
            autocomplete="off"
          />
          <mat-autocomplete
            #auto="matAutocomplete"
            [displayWith]="sinTexto"
            (optionSelected)="elegir($event)"
          >
            @for (c of candidatos(); track c.id) {
              <mat-option [value]="c" [disabled]="porAgregarIds().has(c.id)">
                <span class="opcion">
                  <span>{{ c.texto }}</span>
                  @if (c.detalle) {
                    <small>{{ c.detalle }}</small>
                  }
                  @if (!c.activo) {
                    <small class="inactivo">inactivo</small>
                  }
                </span>
              </mat-option>
            } @empty {
              @if (textoCandidato().trim()) {
                <mat-option disabled>Sin resultados que se puedan agregar</mat-option>
              }
            }
          </mat-autocomplete>
        </mat-form-field>
        @if (porAgregar().length > 0) {
          <mat-chip-set aria-label="Por agregar">
            @for (c of porAgregar(); track c.id) {
              <mat-chip (removed)="descartar(c.id)">
                {{ c.texto }}
                <button matChipRemove [attr.aria-label]="'Descartar ' + c.texto">
                  <mat-icon>cancel</mat-icon>
                </button>
              </mat-chip>
            }
          </mat-chip-set>
          <button mat-flat-button (click)="agregar()" [disabled]="ocupado()">
            <mat-icon>playlist_add</mat-icon> Agregar ({{ porAgregar().length }})
          </button>
        }
      </section>
    }

    <div class="barra">
      <mat-form-field class="filtro" subscriptSizing="dynamic">
        <mat-icon matIconPrefix>search</mat-icon>
        <mat-label>Buscar en la categoría</mat-label>
        <input matInput erpAtajo="B" [ngModel]="buscar()" (ngModelChange)="filtrar($event)" />
      </mat-form-field>
      <span class="total">{{ total() }} {{ total() === 1 ? 'elemento' : 'elementos' }}</span>
      <span class="espacio"></span>
      @if (vincular() && seleccion().size > 0) {
        <button
          mat-stroked-button
          class="peligro"
          erpAtajo="Q"
          (click)="quitar()"
          [disabled]="ocupado()"
        >
          <mat-icon>playlist_remove</mat-icon> Quitar ({{ seleccion().size }})
        </button>
      }
    </div>

    <ejs-grid
      #grilla
      erpVistaGrilla="categoria-elementos"
      #vista="vistaGrilla"
      [dataSource]="c.datos()"
      locale="es"
      [allowPaging]="true"
      [pageSettings]="{ pageSize: porPagina, pageSizes: [25, 50, 100, 200] }"
      [allowSorting]="false"
      [allowFiltering]="false"
      [allowResizing]="true"
      [allowReordering]="true"
      [showColumnChooser]="true"
      gridLines="Both"
      [enableHover]="true"
      (dataStateChange)="c.cargar($event)"
      [urlFila]="urlFila"
      (clicFila)="alClicFila($event)"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="buscar() ? 1 : 0"
          [ocupado]="exportando()"
          ayudaExcel="Exportar a Excel (todos los elementos, con la búsqueda aplicada)"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (recargar)="c.cargar()"
          (quitarFiltros)="filtrar('')"
        />
      </ng-template>
      <ng-template #emptyRecordTemplate>
        <span class="vacio">
          <mat-icon>inventory_2</mat-icon>
          {{ buscar() ? 'Nada coincide con la búsqueda.' : 'La categoría no tiene elementos.' }}
        </span>
      </ng-template>
      <e-columns>
        @if (vincular()) {
          <e-column headerText="Marcar" width="56" textAlign="Center">
            <ng-template #headerTemplate>
              <mat-checkbox
                [checked]="todosMarcados()"
                [indeterminate]="seleccion().size > 0 && !todosMarcados()"
                (change)="marcarTodos($event.checked)"
                aria-label="Seleccionar la página"
              />
            </ng-template>
            <ng-template #template let-e>
              <mat-checkbox
                [checked]="seleccion().has(e.id)"
                (change)="marcar(e.id, $event.checked)"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Seleccionar ' + e.texto"
              />
            </ng-template>
          </e-column>
        }
        <e-column field="texto" [headerText]="titulo()" width="280" />
        <e-column field="detalle" headerText="Detalle" width="240">
          <ng-template #template let-e>
            <span class="tenue">{{ e.detalle }}</span>
          </ng-template>
        </e-column>
        <e-column field="estado" headerText="Estado" width="110">
          <ng-template #template let-e>
            <span class="insignia" [class.activo]="e.original.activo">{{ e.estado }}</span>
          </ng-template>
        </e-column>
        <e-column headerText="Abrir" width="80" textAlign="Center">
          <ng-template #template let-e>
            @if (url(e.id); as u) {
              <a
                mat-icon-button
                [href]="u"
                target="_blank"
                rel="noopener"
                matTooltip="Abrir la ficha en una ventana nueva"
                [attr.aria-label]="'Abrir ' + e.texto"
              >
                <mat-icon>open_in_new</mat-icon>
              </a>
            }
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .agregar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      margin-bottom: 0.5rem;
    }
    .buscador {
      flex: 1 1 20rem;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
    .opcion .inactivo {
      color: #9a5b00;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      margin-bottom: 0.75rem;
    }
    .filtro {
      flex: 0 1 22rem;
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .espacio {
      flex: 1;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .vacio {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    ejs-grid ::ng-deep .e-row:has(.mat-mdc-checkbox-checked) .e-rowcell {
      background: var(--mat-sys-secondary-container);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .insignia {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .insignia.activo {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
  `,
})
export class ElementosCategoria {
  private readonly api = inject(CategoriasApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly idCategoria = input.required<number>();
  readonly tipo = input.required<ClaveTipoCategoria>();
  /** Nombre del tipo ("Productos y servicios"). */
  readonly titulo = input.required<string>();
  readonly vincular = input(false);
  /** Se agregaron o quitaron elementos (para refrescar los totales). */
  readonly cambiado = output<void>();

  protected readonly porPagina = POR_PAGINA;
  /** Al elegir una opción el campo queda vacío (lo elegido pasa a la lista). */
  protected readonly sinTexto = () => '';
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Página actual de la grilla (la pide al servidor con la búsqueda). */
  protected readonly c = new CargadorGrilla<ElementoCategoria, FilaElemento>(
    (q) => this.pedir(q),
    aFila,
    [],
  );
  protected readonly elementos = computed(() => this.c.datos().result.map((f) => f.original));
  protected readonly total = computed(() => this.c.datos().count);
  protected readonly exportando = signal(false);
  protected readonly buscar = signal('');
  protected readonly cargando = this.c.cargando;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly seleccion = signal<ReadonlySet<number>>(new Set());
  protected readonly textoCandidato = signal('');
  protected readonly candidatos = signal<ElementoCategoria[]>([]);
  protected readonly porAgregar = signal<ElementoCategoria[]>([]);
  protected readonly porAgregarIds = computed(() => new Set(this.porAgregar().map((c) => c.id)));
  protected readonly todosMarcados = computed(
    () => this.elementos().length > 0 && this.elementos().every((e) => this.seleccion().has(e.id)),
  );

  /** Solo se pinta la respuesta de la última petición de candidatos. */
  private peticionCandidatos = 0;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private esperaCandidatos: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.idCategoria();
      untracked(() => {
        this.seleccion.set(new Set());
        this.porAgregar.set([]);
        this.irAPrimeraPagina();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.espera);
      clearTimeout(this.esperaCandidatos);
    });
  }

  protected url(id: number): string | null {
    return urlFichaElemento(this.tipo(), id);
  }

  /** Doble clic o Ctrl+Enter: la ficha del elemento en una ventana nueva (si la web la tiene). */
  protected readonly urlFila = (f: FilaElemento): string | null => this.url(f.id);

  /** Clic o Enter en la fila: la marca o desmarca para quitarla. */
  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaElemento | undefined;
    if (f && this.vincular()) this.marcar(f.id, !this.seleccion().has(f.id));
  }

  protected filtrar(texto: string): void {
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => this.irAPrimeraPagina(), 300);
  }

  private irAPrimeraPagina(): void {
    this.c.volverAPrimeraPagina(this.grilla());
  }

  /** Página de la grilla → API (búsqueda por texto o detalle, sin filtros por columna). */
  private async pedir(q: ConsultaServidor): Promise<{ filas: ElementoCategoria[]; total: number }> {
    const r = await this.api.elementos(this.idCategoria(), {
      buscar: this.buscar().trim(),
      desde: q.desde,
      cantidad: Math.min(q.cantidad, MAXIMO_SERVIDOR),
    });
    // La selección se conserva solo para lo que sigue en pantalla.
    const visibles = new Set(r.elementos.map((e) => e.id));
    this.seleccion.update((s) => new Set([...s].filter((x) => visibles.has(x))));
    return { filas: r.elementos, total: r.total };
  }

  private async cargar(): Promise<void> {
    await this.c.cargar();
  }

  /** Todos los elementos con la búsqueda aplicada, por bloques de 200 (lo que da el servidor). */
  protected async exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    this.exportando.set(true);
    this.error.set(null);
    try {
      const filas: ElementoCategoria[] = [];
      for (let desde = 0; ; desde += MAXIMO_SERVIDOR) {
        const r = await this.api.elementos(this.idCategoria(), {
          buscar: this.buscar().trim(),
          desde,
          cantidad: MAXIMO_SERVIDOR,
        });
        filas.push(...r.elementos);
        if (filas.length >= r.total || r.elementos.length === 0 || filas.length >= 50_000) break;
      }
      await vista.exportar(
        formato,
        filas.map((e) => ({ texto: e.texto, detalle: e.detalle ?? '', estado: aFila(e).estado })),
        'categoria-elementos',
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.exportando.set(false);
    }
  }

  protected marcar(id: number, si: boolean): void {
    this.seleccion.update((s) => {
      const n = new Set(s);
      if (si) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  protected marcarTodos(si: boolean): void {
    this.seleccion.set(si ? new Set(this.elementos().map((e) => e.id)) : new Set());
  }

  protected buscarCandidatos(texto: string | ElementoCategoria): void {
    // Al elegir una opción, el campo recibe el objeto: se ignora (lo maneja `elegir`).
    if (typeof texto !== 'string') return;
    this.textoCandidato.set(texto);
    clearTimeout(this.esperaCandidatos);
    this.esperaCandidatos = setTimeout(() => void this.pedirCandidatos(texto), 250);
  }

  private async pedirCandidatos(texto: string): Promise<void> {
    const numero = ++this.peticionCandidatos;
    if (!texto.trim()) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.candidatos(this.idCategoria(), texto.trim());
      if (numero === this.peticionCandidatos) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticionCandidatos) this.error.set(mensajeDeError(e));
    }
  }

  protected elegir(e: MatAutocompleteSelectedEvent): void {
    const c = e.option.value as ElementoCategoria;
    if (!this.porAgregarIds().has(c.id)) this.porAgregar.update((l) => [...l, c]);
    this.textoCandidato.set('');
    this.candidatos.set([]);
  }

  protected descartar(id: number): void {
    this.porAgregar.update((l) => l.filter((c) => c.id !== id));
  }

  protected async agregar(): Promise<void> {
    const ids = this.porAgregar().map((c) => c.id);
    await this.ejecutar(async () => {
      const r = await this.api.agregar(this.idCategoria(), ids);
      this.porAgregar.set([]);
      this.aviso.open(
        r.agregados === 1 ? 'Se agregó 1 elemento.' : `Se agregaron ${r.agregados} elementos.`,
        'Cerrar',
        { duration: 3000 },
      );
      await this.cargar();
      this.cambiado.emit();
    });
  }

  protected async quitar(): Promise<void> {
    const ids = [...this.seleccion()];
    const nombres = this.elementos()
      .filter((e) => this.seleccion().has(e.id))
      .map((e) => e.texto);
    const ok = await confirmar(this.dialogo, {
      titulo: `Quitar ${ids.length} de la categoría`,
      mensaje: 'Los elementos no se borran: solo dejan de estar en esta categoría.',
      detalles:
        nombres.length > 10 ? [...nombres.slice(0, 10), `y ${nombres.length - 10} más`] : nombres,
      aceptar: 'Quitar',
      icono: 'playlist_remove',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const r = await this.api.quitar(this.idCategoria(), ids);
      this.seleccion.set(new Set());
      this.aviso.open(
        r.quitados === 1 ? 'Se quitó 1 elemento.' : `Se quitaron ${r.quitados} elementos.`,
        'Cerrar',
        { duration: 3000 },
      );
      await this.cargar();
      this.cambiado.emit();
    });
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
