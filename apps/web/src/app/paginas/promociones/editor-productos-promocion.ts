import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CambioPaso5,
  type CampoProductoPromocion,
  type FichaPromocion,
  type ProductoBuscado,
  PromocionesApi,
  type ResultadoProductos,
} from './promociones-api';

type Linea = FichaPromocion['lineas'][number];
type LineaDescuento = FichaPromocion['lineasDescuento'][number];

/** Número de la base ("2.00000000") para un input: "2". */
const limpio = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? String(n).replace('.', ',') : String(v);
};

/**
 * Editor de los productos de una promoción que no está activa (pasos 4 y 5 del asistente de
 * integros): buscar y agregar, quitar, cantidades, descuento propio y regalos (paso 4) y los
 * productos con descuento de la "Compra X lleva Y con descuento" (paso 5). Cada cambio se guarda al
 * salir del campo; las reglas y los mensajes los pone la API.
 */
@Component({
  selector: 'erp-editor-productos-promocion',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = promocion();
    <div class="buscador">
      <mat-icon>search</mat-icon>
      <input
        type="search"
        [placeholder]="
          paso() === 5
            ? 'Buscar productos para darles descuento (referencia, código de barras o nombre)'
            : 'Buscar productos para agregar (referencia, código de barras o nombre)'
        "
        [value]="q()"
        (input)="buscar($any($event.target).value)"
        (keydown.escape)="buscar('')"
        aria-label="Buscar productos"
      />
      @if (q()) {
        <button mat-icon-button (click)="buscar('')" aria-label="Limpiar búsqueda">
          <mat-icon>close</mat-icon>
        </button>
      }
    </div>
    @if (buscando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (q().length >= 2 && !buscando()) {
      <div class="resultados">
        <div class="resultados-cabecera">
          <span
            >{{ resultados().length }} resultado(s){{
              resultados().length === 30 ? ' (los primeros 30)' : ''
            }}</span
          >
          @if (agregables().length > 1) {
            <button mat-button (click)="agregar(agregables())" [disabled]="ocupado()">
              <mat-icon>playlist_add</mat-icon> Agregar los {{ agregables().length }}
            </button>
          }
        </div>
        @for (r of resultados(); track r.idProducto) {
          <div class="resultado">
            <span class="nombre"
              ><strong>{{ r.ref }}</strong> {{ r.nombre }}</span
            >
            <span class="num">{{ pesos(r.precio) }}</span>
            @if (yaEsta(r)) {
              <span class="marca">Ya está</span>
            } @else if (enElOtro(r)) {
              <span
                class="marca aviso"
                [matTooltip]="
                  paso() === 5
                    ? 'Está en los productos que se compran (paso 4)'
                    : 'Está en los productos con descuento (paso 5)'
                "
              >
                {{ paso() === 5 ? 'En paso 4' : 'En paso 5' }}
              </span>
            } @else {
              <button mat-stroked-button (click)="agregar([r])" [disabled]="ocupado()">
                <mat-icon>add</mat-icon> Agregar
              </button>
            }
          </div>
        } @empty {
          <p class="vacio">
            Ningún producto coincide (con la regla de proveedores de la promoción).
          </p>
        }
      </div>
    }

    <div class="barra" [class.activa]="seleccion().size > 0">
      <span class="cuenta">
        @if (seleccion().size > 0) {
          {{ seleccion().size }} seleccionado(s)
        } @else {
          {{ filas().length }} producto(s)
        }
      </span>
      @if (paso() === 5 && seleccion().size > 0) {
        <label class="campo"
          >Descuento {{ unidad5() }}<input #d5 inputmode="decimal" placeholder="Sin cambio"
        /></label>
        <label class="campo"
          >Cant. mín.<input
            #mn5
            inputmode="decimal"
            placeholder="Sin cambio"
            title="0 = sin mínimo"
        /></label>
        <label class="campo"
          >Cant. máx.<input
            #mx5
            inputmode="decimal"
            placeholder="Sin cambio"
            title="0 = sin límite"
        /></label>
        <label class="campo"
          >Pack
          <select #pk5>
            <option value="">Sin cambio</option>
            <option value="1">Sí</option>
            <option value="0">No</option>
          </select>
        </label>
        <button
          mat-flat-button
          [disabled]="ocupado()"
          (click)="
            aplicarSeleccion(d5.value, mn5.value, mx5.value, pk5.value);
            d5.value = '';
            mn5.value = '';
            mx5.value = '';
            pk5.value = ''
          "
        >
          Aplicar
        </button>
        <button mat-button [disabled]="ocupado()" (click)="limpiarDescuento()">
          Limpiar descuento
        </button>
      }
      @if (seleccion().size > 0) {
        <span class="espacio"></span>
        <button mat-button (click)="seleccionarTodos(false)">Deseleccionar</button>
        <button mat-stroked-button class="peligro" [disabled]="ocupado()" (click)="quitar()">
          <mat-icon>remove_circle_outline</mat-icon> Quitar
        </button>
      }
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }

    <div class="desliza">
      <table class="tabla">
        <thead>
          <tr>
            <th class="marca-col">
              <mat-checkbox
                [checked]="todos()"
                [indeterminate]="seleccion().size > 0 && !todos()"
                [disabled]="filas().length === 0"
                (change)="seleccionarTodos($event.checked)"
                aria-label="Seleccionar todos"
              />
            </th>
            <th>Producto</th>
            <th class="num">Precio</th>
            @if (paso() === 4) {
              @if (p.tipo === 3) {
                <th class="num" title="Unidades que se deben comprar">Qty a comprar</th>
                <th class="num" title="Unidades que se regalan">Qty de regalo</th>
                <th class="num" title="Vacío o 0 = sin límite">Qty máx. a regalar</th>
                <th>Regalos</th>
              }
              @if (p.tipoDescuento === 4) {
                <th class="num">Descuento ($)</th>
              }
            } @else {
              <th class="num">Descuento {{ unidad5() }}</th>
              <th class="num" title="0 o vacío = sin mínimo">Cant. mín.</th>
              <th class="num" title="0 o vacío = sin límite">Cant. máx.</th>
              <th>Pack</th>
            }
          </tr>
        </thead>
        <tbody>
          @if (paso() === 4) {
            @for (l of p.lineas; track l.idProducto) {
              <tr [class.marcada]="seleccion().has(l.idProducto)">
                <td class="marca-col">
                  <mat-checkbox
                    [checked]="seleccion().has(l.idProducto)"
                    (change)="alternar(l.idProducto)"
                    [aria-label]="'Seleccionar ' + l.ref"
                  />
                </td>
                <td>
                  <strong>{{ l.ref }}</strong> {{ l.nombre }}
                </td>
                <td class="num">{{ pesos(l.precio) }}</td>
                @if (p.tipo === 3) {
                  <td class="num">
                    <input
                      class="celda"
                      inputmode="numeric"
                      [value]="limpio(l.cantidadCompra)"
                      (change)="campo(l, 'cantidadCompra', $any($event.target))"
                    />
                  </td>
                  <td class="num">
                    <input
                      class="celda"
                      inputmode="numeric"
                      [value]="limpio(l.cantidadRegalo)"
                      (change)="campo(l, 'cantidadRegalo', $any($event.target))"
                    />
                  </td>
                  <td class="num">
                    <input
                      class="celda"
                      inputmode="numeric"
                      placeholder="Sin límite"
                      [value]="limpio(l.cantidadMaximaRegalo)"
                      (change)="campo(l, 'cantidadMaximaRegalo', $any($event.target))"
                    />
                  </td>
                  <td class="regalos">
                    @for (r of l.regalos; track r.idProducto) {
                      <div class="regalo">
                        <input
                          class="celda corta"
                          inputmode="numeric"
                          [value]="r.cantidad"
                          (change)="
                            cantidadRegalo(l, r.idProducto, r.cantidad, $any($event.target))
                          "
                          [attr.aria-label]="'Cantidad de ' + r.ref"
                        />
                        <span
                          >× <strong>{{ r.ref }}</strong> {{ r.nombre }}</span
                        >
                        <button
                          mat-icon-button
                          class="mini"
                          (click)="quitarRegalo(l, r.idProducto)"
                          [disabled]="ocupado()"
                          aria-label="Quitar regalo"
                        >
                          <mat-icon>close</mat-icon>
                        </button>
                      </div>
                    } @empty {
                      <span class="negativo">Sin regalo</span>
                    }
                    @if (regaloDe() === l.idProducto) {
                      <div class="regalo-buscar">
                        <input
                          class="celda larga"
                          type="search"
                          placeholder="Buscar el regalo…"
                          (input)="buscarRegalo($any($event.target).value)"
                          (keydown.escape)="regaloDe.set(null)"
                          aria-label="Buscar regalo"
                        />
                        @for (r of regalos(); track r.idProducto) {
                          <button
                            class="opcion"
                            (click)="agregarRegalo(l, r)"
                            [disabled]="ocupado()"
                          >
                            <strong>{{ r.ref }}</strong> {{ r.nombre }}
                          </button>
                        }
                      </div>
                    } @else {
                      <button mat-button class="mini-texto" (click)="abrirRegalo(l.idProducto)">
                        <mat-icon>add</mat-icon> Regalo
                      </button>
                    }
                  </td>
                }
                @if (p.tipoDescuento === 4) {
                  <td class="num">
                    <input
                      class="celda"
                      inputmode="decimal"
                      placeholder="—"
                      [value]="limpio(l.descuento)"
                      (change)="campo(l, 'descuento', $any($event.target))"
                    />
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td [attr.colspan]="columnas()" class="vacio">
                  Sin productos. Búsquelos arriba para agregarlos.
                </td>
              </tr>
            }
          } @else {
            @for (l of p.lineasDescuento; track l.idProducto) {
              <tr [class.marcada]="seleccion().has(l.idProducto)">
                <td class="marca-col">
                  <mat-checkbox
                    [checked]="seleccion().has(l.idProducto)"
                    (change)="alternar(l.idProducto)"
                    [aria-label]="'Seleccionar ' + l.ref"
                  />
                </td>
                <td>
                  <strong>{{ l.ref }}</strong> {{ l.nombre }}
                </td>
                <td class="num">{{ pesos(l.precio) }}</td>
                <td class="num">
                  <input
                    class="celda"
                    inputmode="decimal"
                    placeholder="Sin descuento"
                    [class.falta]="!l.descuento"
                    [value]="limpio(l.descuento)"
                    (change)="descuento5(l, $any($event.target))"
                  />
                </td>
                <td class="num">
                  <input
                    class="celda"
                    inputmode="decimal"
                    placeholder="—"
                    [value]="limpio(l.cantidadMinima)"
                    (change)="
                      fila5(
                        l,
                        { cantidadMinima: $any($event.target).value || '0' },
                        $any($event.target),
                        limpio(l.cantidadMinima)
                      )
                    "
                  />
                </td>
                <td class="num">
                  <input
                    class="celda"
                    inputmode="decimal"
                    placeholder="—"
                    [value]="limpio(l.cantidadMaxima)"
                    (change)="
                      fila5(
                        l,
                        { cantidadMaxima: $any($event.target).value || '0' },
                        $any($event.target),
                        limpio(l.cantidadMaxima)
                      )
                    "
                  />
                </td>
                <td>
                  <mat-checkbox
                    [checked]="l.aplicaPack"
                    (change)="fila5(l, { aplicaPack: $event.checked })"
                    [aria-label]="'Aplica en pack ' + l.ref"
                  />
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="vacio">
                  Sin productos con descuento. Búsquelos arriba para agregarlos.
                </td>
              </tr>
            }
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .buscador {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0 0.25rem 0 0.75rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
    }
    .buscador:focus-within {
      border-color: var(--mat-sys-primary);
      box-shadow: inset 0 0 0 1px var(--mat-sys-primary);
    }
    .buscador mat-icon {
      color: var(--mat-sys-on-surface-variant);
    }
    .buscador input {
      flex: 1;
      min-width: 0;
      height: 2.75rem;
      border: 0;
      outline: 0;
      background: transparent;
      font: inherit;
      color: inherit;
    }
    .resultados {
      max-height: 18rem;
      overflow-y: auto;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
      background: var(--mat-sys-surface-container-lowest);
    }
    .resultados-cabecera {
      position: sticky;
      top: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.25rem 0.75rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    .resultado {
      display: grid;
      grid-template-columns: 1fr auto auto;
      align-items: center;
      gap: 0.75rem;
      padding: 0.3rem 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
      font-size: 0.875rem;
    }
    .marca {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
      padding: 0 0.5rem;
    }
    .marca.aviso {
      color: #7a4a00;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 0.5rem 0.75rem;
      min-height: 2.75rem;
      margin-top: 1rem;
      padding: 0.4rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border-left: 3px solid transparent;
    }
    .barra.activa {
      background: var(--mat-sys-secondary-container);
      border-left-color: var(--mat-sys-primary);
    }
    .cuenta {
      align-self: center;
      font-weight: 600;
      font-size: 0.875rem;
    }
    .espacio {
      flex: 1;
    }
    .campo {
      display: flex;
      flex-direction: column;
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .campo input,
    .campo select {
      width: 7.5rem;
      height: 2rem;
      padding: 0 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      font: inherit;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .desliza {
      overflow-x: auto;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: middle;
    }
    .tabla thead th {
      position: sticky;
      top: 0;
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
      white-space: nowrap;
    }
    .tabla tbody tr:hover {
      background: var(--mat-sys-surface-container-low);
    }
    .tabla tr.marcada {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .marca-col {
      width: 2.5rem;
      padding: 0 0.25rem !important;
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .celda {
      width: 6.5rem;
      height: 1.9rem;
      padding: 0 0.4rem;
      border: 1px solid transparent;
      border-bottom-color: var(--mat-sys-outline-variant);
      background: transparent;
      font: inherit;
      text-align: right;
      color: inherit;
    }
    .celda:hover {
      border-color: var(--mat-sys-outline-variant);
    }
    .celda:focus {
      outline: 0;
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-surface);
    }
    .celda.falta::placeholder {
      color: var(--mat-sys-error);
    }
    .celda.corta {
      width: 3rem;
    }
    .celda.larga {
      width: 100%;
      text-align: left;
    }
    .regalos {
      min-width: 16rem;
    }
    .regalo {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .mini {
      --mdc-icon-button-state-layer-size: 28px;
      width: 28px;
      height: 28px;
      padding: 2px;
    }
    .mini mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .mini-texto {
      font-size: 0.8rem;
    }
    .regalo-buscar {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      margin-top: 0.25rem;
    }
    .opcion {
      padding: 0.25rem 0.4rem;
      border: 0;
      background: var(--mat-sys-surface-container);
      text-align: left;
      font: inherit;
      font-size: 0.82rem;
      color: inherit;
      cursor: pointer;
    }
    .opcion:hover {
      background: var(--mat-sys-secondary-container);
    }
    .vacio {
      padding: 1rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class EditorProductosPromocionComponente {
  private readonly api = inject(PromocionesApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly promocion = input.required<FichaPromocion>();
  /** 4: productos que se compran / de la promoción; 5: productos con descuento (tipo 4). */
  readonly paso = input<4 | 5>(4);
  /** Algo cambió: la ficha se vuelve a pedir. */
  readonly cambiada = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly limpio = limpio;
  protected readonly q = signal('');
  protected readonly resultados = signal<ProductoBuscado[]>([]);
  protected readonly buscando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly seleccion = signal(new Set<number>());
  protected readonly regaloDe = signal<number | null>(null);
  protected readonly regalos = signal<ProductoBuscado[]>([]);
  private temporizador: ReturnType<typeof setTimeout> | undefined;
  private temporizadorRegalo: ReturnType<typeof setTimeout> | undefined;
  private turno = 0;

  protected readonly filas = computed<Array<Linea | LineaDescuento>>(() =>
    this.paso() === 5 ? this.promocion().lineasDescuento : this.promocion().lineas,
  );
  protected readonly todos = computed(
    () => this.filas().length > 0 && this.filas().every((f) => this.seleccion().has(f.idProducto)),
  );
  protected readonly agregables = computed(() =>
    this.resultados().filter((r) => !this.yaEsta(r) && !this.enElOtro(r)),
  );
  /** Paso 5: "($)" si la promoción es en monto, "(%)" si no. */
  protected readonly unidad5 = computed(() =>
    this.promocion().tipoDescuento === 3 ? '($)' : '(%)',
  );
  protected readonly columnas = computed(() => {
    const p = this.promocion();
    return 3 + (p.tipo === 3 ? 4 : 0) + (p.tipoDescuento === 4 ? 1 : 0);
  });

  protected yaEsta(r: ProductoBuscado): boolean {
    return this.paso() === 5 ? r.enPaso5 : r.enPaso4;
  }

  /** El producto está en el otro paso (un producto no puede estar en el 4 y el 5). */
  protected enElOtro(r: ProductoBuscado): boolean {
    return this.promocion().tipo === 4 && (this.paso() === 5 ? r.enPaso4 : r.enPaso5);
  }

  protected buscar(texto: string): void {
    this.q.set(texto);
    clearTimeout(this.temporizador);
    if (texto.trim().length < 2) {
      this.resultados.set([]);
      this.buscando.set(false);
      return;
    }
    this.buscando.set(true);
    this.temporizador = setTimeout(() => void this.pedir(texto.trim()), 300);
  }

  private async pedir(texto: string): Promise<void> {
    const turno = ++this.turno;
    try {
      const r = await this.api.buscarProductos(this.promocion().id, texto);
      if (turno === this.turno) this.resultados.set(r);
    } catch (e) {
      if (turno === this.turno) this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    } finally {
      if (turno === this.turno) this.buscando.set(false);
    }
  }

  protected alternar(id: number): void {
    this.seleccion.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected seleccionarTodos(si: boolean): void {
    this.seleccion.set(si ? new Set(this.filas().map((f) => f.idProducto)) : new Set());
  }

  protected async agregar(productos: ProductoBuscado[]): Promise<void> {
    const ids = productos.map((r) => r.idProducto);
    const hecho = await this.ejecutar(
      () =>
        this.paso() === 5
          ? this.api.paso5(this.promocion().id, { accion: 'seleccionar', ids })
          : this.api.agregarProductos(this.promocion().id, ids),
      (n) => `${n} producto(s) agregado(s).`,
    );
    if (hecho) {
      // Se marcan en los resultados para seguir agregando sin volver a buscar.
      const agregados = new Set(ids);
      this.resultados.update((l) =>
        l.map((r) =>
          agregados.has(r.idProducto)
            ? { ...r, [this.paso() === 5 ? 'enPaso5' : 'enPaso4']: true }
            : r,
        ),
      );
    }
  }

  protected async quitar(): Promise<void> {
    const ids = [...this.seleccion()];
    const ok = await confirmar(this.dialogo, {
      titulo: `Quitar ${ids.length} producto(s)`,
      mensaje:
        this.paso() === 5
          ? 'Se quitarán de los productos con descuento.'
          : 'Se quitarán de la promoción, con sus regalos.',
      aceptar: 'Quitar',
      icono: 'remove_circle_outline',
      peligro: true,
    });
    if (!ok) return;
    const hecho = await this.ejecutar(
      () =>
        this.paso() === 5
          ? this.api.paso5(this.promocion().id, { accion: 'quitar', ids })
          : this.api.quitarProductos(this.promocion().id, ids),
      (n) => `${n} producto(s) quitado(s).`,
    );
    if (hecho) this.seleccion.set(new Set());
  }

  protected campo(l: Linea, campo: CampoProductoPromocion, celda: HTMLInputElement): void {
    const antes = limpio(l[campo]);
    void this.ejecutar(
      () =>
        this.api.actualizarProducto(this.promocion().id, l.idProducto, campo, celda.value.trim()),
      null,
      () => (celda.value = antes),
    );
  }

  protected abrirRegalo(id: number): void {
    this.regalos.set([]);
    this.regaloDe.set(id);
  }

  protected buscarRegalo(texto: string): void {
    clearTimeout(this.temporizadorRegalo);
    if (texto.trim().length < 2) {
      this.regalos.set([]);
      return;
    }
    this.temporizadorRegalo = setTimeout(async () => {
      try {
        this.regalos.set(
          (await this.api.buscarProductos(this.promocion().id, texto.trim())).slice(0, 8),
        );
      } catch (e) {
        this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
      }
    }, 300);
  }

  protected async agregarRegalo(l: Linea, r: ProductoBuscado): Promise<void> {
    const hecho = await this.ejecutar(
      () =>
        this.api.regalo(this.promocion().id, l.idProducto, {
          accion: 'agregar',
          idRegalo: r.idProducto,
          cantidad: 1,
        }),
      () => `Regalo agregado: ${r.ref}.`,
    );
    if (hecho) this.regaloDe.set(null);
  }

  protected cantidadRegalo(
    l: Linea,
    idRegalo: number,
    antes: number,
    celda: HTMLInputElement,
  ): void {
    const cantidad = Math.max(1, Number.parseInt(celda.value, 10) || 1);
    celda.value = String(cantidad);
    void this.ejecutar(
      () =>
        this.api.regalo(this.promocion().id, l.idProducto, {
          accion: 'cantidad',
          idRegalo,
          cantidad,
        }),
      null,
      () => (celda.value = String(antes)),
    );
  }

  protected quitarRegalo(l: Linea, idRegalo: number): void {
    void this.ejecutar(
      () => this.api.regalo(this.promocion().id, l.idProducto, { accion: 'quitar', idRegalo }),
      () => 'Regalo quitado.',
    );
  }

  /** Paso 5, una fila: vacío quita el descuento; si no, se aplica. */
  protected descuento5(l: LineaDescuento, celda: HTMLInputElement): void {
    const v = celda.value.trim();
    const antes = limpio(l.descuento);
    void this.ejecutar(
      () =>
        this.api.paso5(
          this.promocion().id,
          v === ''
            ? { accion: 'limpiarDescuento', ids: [l.idProducto] }
            : { accion: 'aplicar', ids: [l.idProducto], descuento: v },
        ),
      null,
      () => (celda.value = antes),
    );
  }

  protected fila5(
    l: LineaDescuento,
    cambio: Partial<CambioPaso5>,
    celda?: HTMLInputElement,
    antes = '',
  ): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, { accion: 'aplicar', ids: [l.idProducto], ...cambio }),
      null,
      () => {
        if (celda) celda.value = antes;
      },
    );
  }

  protected aplicarSeleccion(
    descuento: string,
    minima: string,
    maxima: string,
    pack: string,
  ): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, {
          accion: 'aplicar',
          ids: [...this.seleccion()],
          descuento: descuento.trim() || null,
          cantidadMinima: minima.trim() || null,
          cantidadMaxima: maxima.trim() || null,
          aplicaPack: pack === '' ? null : pack === '1',
        }),
      (n) => `Se actualizaron ${n} producto(s).`,
    );
  }

  protected limpiarDescuento(): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, {
          accion: 'limpiarDescuento',
          ids: [...this.seleccion()],
        }),
      (n) => `Se quitó el descuento a ${n} producto(s).`,
    );
  }

  /**
   * Hace el cambio, avisa y pide recargar la ficha. Los avisos de la API (lo que no se hizo) se
   * muestran en un diálogo; un error, en el aviso de abajo (y `alFallar` devuelve la celda a su
   * valor).
   */
  private async ejecutar(
    fn: () => Promise<ResultadoProductos>,
    exito: ((n: number) => string) | null,
    alFallar?: () => void,
  ): Promise<boolean> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      if (r.avisos.length > 0) {
        void confirmar(this.dialogo, {
          titulo: r.cambios > 0 ? `Se cambiaron ${r.cambios} producto(s)` : 'No hubo cambios',
          mensaje: 'Algunos productos no se cambiaron:',
          detalles: r.avisos,
          icono: 'info',
          aceptar: 'Entendido',
          cancelar: null,
        });
      } else if (exito && r.cambios > 0) {
        this.aviso.open(exito(r.cambios), 'Cerrar', { duration: 2500 });
      } else if (!exito && r.cambios > 0) {
        this.aviso.open('Guardado.', undefined, { duration: 1200 });
      }
      this.cambiada.emit();
      return true;
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
      alFallar?.();
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }
}
