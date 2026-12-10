import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type GridComponent, GridModule, SortService } from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type Asignacion,
  BodegaApi,
  type FacturaPorUbicar,
  type LineaPorUbicar,
  type RackConPosiciones,
  type RecepcionFactura,
  RecepcionesBodegaApi,
  type VistaBodega,
} from './bodega-api';
import { type PosicionElegida, RacksPosiciones } from './racks-posiciones';

interface FilaLinea extends LineaPorUbicar {
  asignada: number;
  restante: number;
}

/**
 * Bodega (EWM) · Recepciones (reemplaza custom/integrosewm/src/bodega/listado_recepciones.php):
 * la mercancía de las facturas de compra validadas se ubica en posiciones de los racks. Se elige
 * la línea, la cantidad y la casilla (nivel, estiba); un segundo clic en la casilla la quita.
 * Guardar ubica lo marcado (aunque falten líneas) y no mueve el stock del almacén.
 *
 * Atajos: F factura, A almacén, P pasillo, C cantidad, G (o Ctrl+S) guardar, Q quitar lo marcado.
 */
@Component({
  selector: 'erp-recepciones-bodega',
  imports: [
    Atajo,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    RacksPosiciones,
  ],
  providers: [SortService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>move_to_inbox</mat-icon> Recepciones</h1>
      <mat-form-field class="factura" subscriptSizing="dynamic">
        <mat-label>Factura de compra</mat-label>
        <mat-select erpAtajo="F" [ngModel]="idFactura()" (ngModelChange)="elegirFactura($event)">
          @for (f of facturas(); track f.id) {
            <mat-option [value]="f.id">
              {{ f.ref }} · {{ f.proveedor }} ({{ f.unidades | number }} u.)
            </mat-option>
          }
        </mat-select>
        @if (facturas().length === 0 && !ocupado()) {
          <mat-hint>No hay mercancía por ubicar.</mat-hint>
        }
      </mat-form-field>
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Almacén</mat-label>
        <mat-select erpAtajo="A" [ngModel]="idAlmacen()" (ngModelChange)="elegirAlmacen($event)">
          @for (a of almacenes(); track a.id) {
            <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="pasillo" subscriptSizing="dynamic">
        <mat-label>Pasillo</mat-label>
        <mat-select erpAtajo="P" [ngModel]="idPasillo()" (ngModelChange)="elegirPasillo($event)">
          @for (p of pasillos(); track p.id) {
            <mat-option [value]="p.id">{{ p.codigo }}{{ p.tipo ? ' · ' + p.tipo : '' }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="cantidad" subscriptSizing="dynamic">
        <mat-label>Cantidad</mat-label>
        <input
          matInput
          erpAtajo="C"
          type="number"
          min="1"
          step="1"
          [ngModel]="cantidad()"
          (ngModelChange)="cantidad.set($event)"
        />
      </mat-form-field>
      <div class="tarjetas" aria-label="Resumen de la factura">
        <div class="tarjeta">
          <span>Por ubicar</span><strong>{{ totales().pendiente | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Marcado</span><strong>{{ totales().asignada | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="acciones">
      <button
        mat-flat-button
        type="button"
        erpAtajo="G"
        [disabled]="ocupado() || asignaciones().length === 0"
        (click)="guardar()"
      >
        <mat-icon>save</mat-icon> Guardar ubicaciones
      </button>
      <button
        mat-button
        type="button"
        erpAtajo="Q"
        [disabled]="ocupado() || asignaciones().length === 0"
        (click)="quitarTodo()"
      >
        <mat-icon>undo</mat-icon> Quitar lo marcado
      </button>
      <span class="ayuda">
        @if (linea(); as l) {
          Ubicando <strong>{{ l.ref }} {{ l.etiqueta }}</strong
          >{{ l.lote ? ' (lote ' + l.lote + ')' : '' }}: faltan {{ l.restante | number }}. Clic en
          una casilla para ponerlo; otro clic la quita.
        } @else {
          Elija la factura y la línea que va a ubicar.
        }
      </span>
    </div>
    <div class="cuerpo">
      <div class="contenedor-grilla" [class.cargando]="ocupado()">
        <ejs-grid
          #grilla
          [dataSource]="filas()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          gridLines="Both"
          [enableHover]="true"
          (rowSelected)="idLinea.set($any($event).data?.id ?? null)"
        >
          <e-columns>
            <e-column field="ref" headerText="Ref." width="110" />
            <e-column field="etiqueta" headerText="Producto" width="220" />
            <e-column field="lote" headerText="Lote" width="110" />
            <e-column
              field="cantidad"
              headerText="Recibida"
              width="95"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="almacenada"
              headerText="Ubicada"
              width="95"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="pendiente"
              headerText="Por ubicar"
              width="95"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="asignada"
              headerText="Marcada"
              width="95"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="restante"
              headerText="Falta"
              width="95"
              textAlign="Right"
              format="N0"
            />
          </e-columns>
        </ejs-grid>
      </div>
      <section class="posiciones" aria-label="Posiciones del pasillo">
        @if (idPasillo()) {
          <erp-racks-posiciones
            [racks]="racks()"
            [marcas]="asignaciones()"
            (elegir)="marcar($event)"
          />
        } @else {
          <p class="vacio">
            <mat-icon>info</mat-icon>
            @if (pasillos().length === 0) {
              Este almacén no tiene pasillos: créelos en «Diseño de la bodega».
            } @else {
              Elija el pasillo donde va a ubicar.
            }
          </p>
        }
      </section>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 30rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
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
    .factura {
      width: 24rem;
    }
    .corto {
      width: 14rem;
    }
    .pasillo {
      width: 10rem;
    }
    .cantidad {
      width: 7rem;
    }
    .tarjetas {
      display: flex;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.1rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .ayuda {
      margin-left: auto;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-rows: minmax(10rem, 2fr) minmax(12rem, 3fr);
      gap: 0.75rem;
    }
    .contenedor-grilla {
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .posiciones {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class RecepcionesBodega implements OnInit {
  private readonly api = inject(RecepcionesBodegaApi);
  private readonly bodega = inject(BodegaApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly facturas = signal<FacturaPorUbicar[]>([]);
  protected readonly idFactura = signal<number | null>(null);
  protected readonly recepcion = signal<RecepcionFactura | null>(null);
  protected readonly diseno = signal<VistaBodega | null>(null);
  protected readonly idAlmacen = signal<number | null>(null);
  protected readonly idPasillo = signal<number | null>(null);
  protected readonly racks = signal<RackConPosiciones[]>([]);
  protected readonly idLinea = signal<number | null>(null);
  protected readonly cantidad = signal<number | null>(null);
  protected readonly asignaciones = signal<Asignacion[]>([]);

  protected readonly almacenes = computed(() => {
    const d = this.diseno();
    if (!d) return [];
    const conPasillos = new Set(d.pasillos.map((p) => p.idAlmacen));
    return d.almacenes.filter((a) => conPasillos.has(a.id));
  });

  protected readonly pasillos = computed(() =>
    (this.diseno()?.pasillos ?? [])
      .filter((p) => p.idAlmacen === this.idAlmacen())
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  );

  protected readonly filas = computed<FilaLinea[]>(() => {
    const marcadas = new Map<number, number>();
    for (const a of this.asignaciones()) {
      marcadas.set(a.idLinea, (marcadas.get(a.idLinea) ?? 0) + a.cantidad);
    }
    return (this.recepcion()?.lineas ?? []).map((l) => {
      const asignada = marcadas.get(l.id) ?? 0;
      return { ...l, asignada, restante: Math.max(0, l.pendiente - asignada) };
    });
  });

  protected readonly linea = computed(
    () => this.filas().find((f) => f.id === this.idLinea()) ?? null,
  );

  protected readonly totales = computed(() => ({
    pendiente: this.filas().reduce((s, f) => s + f.pendiente, 0),
    asignada: this.filas().reduce((s, f) => s + f.asignada, 0),
  }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargarInicio();
  }

  private async cargarInicio(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const [facturas, diseno] = await Promise.all([this.api.facturas(), this.bodega.vista(null)]);
      this.facturas.set(facturas);
      this.diseno.set(diseno);
      const almacen = this.almacenes()[0]?.id ?? null;
      this.idAlmacen.set(almacen);
      const pasillo = this.pasillos()[0]?.id ?? null;
      if (pasillo) await this.elegirPasillo(pasillo);
      if (facturas[0]) await this.elegirFactura(facturas[0].id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async elegirFactura(id: number): Promise<void> {
    if (this.asignaciones().length && !(await this.descartar())) return;
    this.idFactura.set(id);
    this.asignaciones.set([]);
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.recepcion(id);
      this.recepcion.set(r);
      const primera = r.lineas.find((l) => !l.completa) ?? r.lineas[0];
      this.elegirLinea(primera?.id ?? null);
    } catch (e) {
      this.recepcion.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private elegirLinea(id: number | null): void {
    this.idLinea.set(id);
    const i = this.filas().findIndex((f) => f.id === id);
    if (i >= 0) setTimeout(() => this.grilla()?.selectRow(i));
  }

  protected elegirAlmacen(id: number): void {
    this.idAlmacen.set(id);
    const pasillo = this.pasillos()[0]?.id ?? null;
    if (pasillo) void this.elegirPasillo(pasillo);
    else {
      this.idPasillo.set(null);
      this.racks.set([]);
    }
  }

  protected async elegirPasillo(id: number): Promise<void> {
    this.idPasillo.set(id);
    try {
      this.racks.set(await this.api.posiciones(id));
    } catch (e) {
      this.racks.set([]);
      this.error.set(mensajeDeError(e));
    }
  }

  protected marcar(p: PosicionElegida): void {
    const l = this.linea();
    if (!l) {
      this.aviso.open('Elija primero la línea de la factura.', 'Cerrar', { duration: 4000 });
      return;
    }
    const igual = (a: Asignacion) =>
      a.idLinea === l.id && a.idRack === p.rack.id && a.nivel === p.nivel && a.estiba === p.estiba;
    const actual = this.asignaciones().find(igual);
    if (actual) {
      this.asignaciones.update((xs) => xs.filter((a) => !igual(a)));
      return;
    }
    if (l.restante <= 0) {
      this.aviso.open('Ya marcó todo lo de esta línea.', 'Cerrar', { duration: 4000 });
      return;
    }
    const pedida = Math.trunc(Number(this.cantidad()) || 0);
    const cantidad = pedida > 0 ? Math.min(pedida, l.restante) : l.restante;
    this.asignaciones.update((xs) => [
      ...xs,
      { idLinea: l.id, idRack: p.rack.id, nivel: p.nivel, estiba: p.estiba, cantidad },
    ]);
    // Al terminar la línea, pasa a la siguiente que falte.
    if (cantidad === l.restante) {
      const siguiente = this.filas().find((f) => f.restante > 0 && f.id !== l.id);
      if (siguiente) this.elegirLinea(siguiente.id);
    }
  }

  protected async quitarTodo(): Promise<void> {
    if (await this.descartar()) this.asignaciones.set([]);
  }

  private descartar(): Promise<boolean> {
    return confirmar(this.dialogo, {
      titulo: 'Quitar lo marcado',
      mensaje: 'Las posiciones marcadas sin guardar se perderán.',
      aceptar: 'Quitar',
    });
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.asignaciones().length) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const id = this.idFactura();
    if (!id || this.asignaciones().length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.recibir(id, this.asignaciones());
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      this.asignaciones.set([]);
      const [facturas, recepcion] = await Promise.all([
        this.api.facturas(),
        this.api.recepcion(id),
      ]);
      this.facturas.set(facturas);
      this.recepcion.set(recepcion);
      const pasillo = this.idPasillo();
      if (pasillo) this.racks.set(await this.api.posiciones(pasillo));
      const siguiente = recepcion.lineas.find((l) => !l.completa);
      this.elegirLinea(siguiente?.id ?? null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
