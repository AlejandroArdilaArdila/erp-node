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
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  CategoriasApi,
  type ClaveTipoCategoria,
  type ElementoCategoria,
  urlFichaElemento,
} from './categorias-api';

const POR_PAGINA = 50;

/**
 * Elementos de una categoría (reemplaza la lista de categories/viewcat.php): buscar, agregar varios
 * a la vez (con búsqueda de los que aún no están) y quitar los seleccionados. Agregar o quitar
 * exige categorie.creer y el permiso del módulo del elemento (`vincular`).
 */
@Component({
  selector: 'erp-elementos-categoria',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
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
        <input matInput [ngModel]="buscar()" (ngModelChange)="filtrar($event)" />
      </mat-form-field>
      <span class="total">{{ total() }} {{ total() === 1 ? 'elemento' : 'elementos' }}</span>
      <span class="espacio"></span>
      @if (vincular() && seleccion().size > 0) {
        <button mat-stroked-button class="peligro" (click)="quitar()" [disabled]="ocupado()">
          <mat-icon>playlist_remove</mat-icon> Quitar ({{ seleccion().size }})
        </button>
      }
    </div>

    @if (elementos().length === 0 && !cargando()) {
      <p class="vacio">
        <mat-icon>inventory_2</mat-icon>
        {{ buscar() ? 'Nada coincide con la búsqueda.' : 'La categoría no tiene elementos.' }}
      </p>
    } @else {
      <table class="tabla">
        <thead>
          <tr>
            @if (vincular()) {
              <th class="marca">
                <mat-checkbox
                  [checked]="todosMarcados()"
                  [indeterminate]="seleccion().size > 0 && !todosMarcados()"
                  (change)="marcarTodos($event.checked)"
                  aria-label="Seleccionar la página"
                />
              </th>
            }
            <th>{{ titulo() }}</th>
            <th>Detalle</th>
            <th class="estado">Estado</th>
            <th class="abrir"><span class="oculto">Abrir</span></th>
          </tr>
        </thead>
        <tbody>
          @for (e of elementos(); track e.id) {
            <tr [class.marcada]="seleccion().has(e.id)">
              @if (vincular()) {
                <td class="marca">
                  <mat-checkbox
                    [checked]="seleccion().has(e.id)"
                    (change)="marcar(e.id, $event.checked)"
                    [attr.aria-label]="'Seleccionar ' + e.texto"
                  />
                </td>
              }
              <td>{{ e.texto }}</td>
              <td class="tenue">{{ e.detalle ?? '' }}</td>
              <td class="estado">
                <span class="insignia" [class.activo]="e.activo">{{
                  e.activo ? 'Activo' : 'Inactivo'
                }}</span>
              </td>
              <td class="abrir">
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
              </td>
            </tr>
          }
        </tbody>
      </table>
      @if (total() > porPagina) {
        <div class="paginas">
          <span>{{ desde() + 1 }}–{{ hasta() }} de {{ total() }}</span>
          <button
            mat-icon-button
            (click)="irA(desde() - porPagina)"
            [disabled]="desde() === 0"
            aria-label="Página anterior"
          >
            <mat-icon>chevron_left</mat-icon>
          </button>
          <button
            mat-icon-button
            (click)="irA(desde() + porPagina)"
            [disabled]="hasta() >= total()"
            aria-label="Página siguiente"
          >
            <mat-icon>chevron_right</mat-icon>
          </button>
        </div>
      }
    }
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
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .tabla tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
    }
    .tabla tbody tr.marcada {
      background: var(--mat-sys-secondary-container);
    }
    .tabla .marca,
    .tabla .abrir {
      width: 1%;
      padding: 0 0.25rem;
      text-align: center;
    }
    .tabla .estado {
      width: 1%;
      white-space: nowrap;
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
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .oculto {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
    .paginas {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.25rem;
      margin-top: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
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
  protected readonly elementos = signal<ElementoCategoria[]>([]);
  protected readonly total = signal(0);
  protected readonly desde = signal(0);
  protected readonly buscar = signal('');
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly seleccion = signal<ReadonlySet<number>>(new Set());
  protected readonly textoCandidato = signal('');
  protected readonly candidatos = signal<ElementoCategoria[]>([]);
  protected readonly porAgregar = signal<ElementoCategoria[]>([]);
  protected readonly porAgregarIds = computed(() => new Set(this.porAgregar().map((c) => c.id)));
  protected readonly hasta = computed(() => Math.min(this.total(), this.desde() + POR_PAGINA));
  protected readonly todosMarcados = computed(
    () => this.elementos().length > 0 && this.elementos().every((e) => this.seleccion().has(e.id)),
  );

  /** Solo se pinta la respuesta de la última petición. */
  private peticion = 0;
  private peticionCandidatos = 0;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private esperaCandidatos: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      this.idCategoria();
      untracked(() => {
        this.desde.set(0);
        this.seleccion.set(new Set());
        this.porAgregar.set([]);
        void this.cargar();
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

  protected filtrar(texto: string): void {
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => {
      this.desde.set(0);
      void this.cargar();
    }, 300);
  }

  protected irA(desde: number): void {
    this.desde.set(Math.max(0, desde));
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.api.elementos(this.idCategoria(), {
        buscar: this.buscar().trim(),
        desde: this.desde(),
        cantidad: POR_PAGINA,
      });
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.elementos.set(r.elementos);
      this.total.set(r.total);
      // La selección se conserva solo para lo que sigue en pantalla.
      const visibles = new Set(r.elementos.map((e) => e.id));
      this.seleccion.update((s) => new Set([...s].filter((x) => visibles.has(x))));
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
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
