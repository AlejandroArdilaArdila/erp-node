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
import {
  FilterService,
  type GridComponent,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { BodegaApi, ConteoBodegaApi, type PosicionConteo, type VistaBodega } from './bodega-api';

interface FilaConteo extends PosicionConteo {
  posicion: string;
  contado: number | null;
  diferencia: number | null;
}

/**
 * Bodega (EWM) · Inventario de bodega: se cuenta lo que hay en cada posición del almacén y se ajusta
 * lo ubicado a lo contado (queda un movimiento «Ajuste por conteo»). Las posiciones sin contar no
 * cambian. Solo cambia la ubicación, no el stock del almacén. Reemplaza src/inventario/ de
 * integrosewm, que nunca quedó terminado.
 *
 * Atajos: A almacén, P pasillo, C contado (Enter lo anota y pasa a la siguiente fila),
 * G (o Ctrl+S) guardar, Q quitar lo contado.
 */
@Component({
  selector: 'erp-inventario-bodega',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>checklist</mat-icon> Inventario de bodega</h1>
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
        <mat-select erpAtajo="P" [ngModel]="idPasillo()" (ngModelChange)="idPasillo.set($event)">
          <mat-option [value]="0">Todos</mat-option>
          @for (p of pasillos(); track p.id) {
            <mat-option [value]="p.id">{{ p.codigo }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="cantidad" subscriptSizing="dynamic">
        <mat-label>Contado</mat-label>
        <input
          matInput
          erpAtajo="C"
          type="number"
          min="0"
          step="1"
          [disabled]="!elegida()"
          [ngModel]="cantidad()"
          (ngModelChange)="cantidad.set($event)"
          (keydown.enter)="anotar()"
        />
      </mat-form-field>
      <div class="tarjetas" aria-label="Resumen del conteo">
        <div class="tarjeta">
          <span>Posiciones</span><strong>{{ filas().length | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Contadas</span><strong>{{ totales().contadas | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Sobran</span><strong>{{ totales().sobran | number }}</strong>
        </div>
        <div class="tarjeta" [class.alerta]="totales().faltan > 0">
          <span>Faltan</span><strong>{{ totales().faltan | number }}</strong>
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
        [disabled]="ocupado() || ajustes().length === 0"
        (click)="guardar()"
      >
        <mat-icon>save</mat-icon> Guardar conteo
      </button>
      <button
        mat-button
        type="button"
        erpAtajo="Q"
        [disabled]="ocupado() || contados().size === 0"
        (click)="quitarTodo()"
      >
        <mat-icon>undo</mat-icon> Quitar lo contado
      </button>
      <span class="ayuda">
        @if (elegida(); as f) {
          <strong>{{ f.ref }} {{ f.etiqueta }}</strong> en {{ f.posicion }}: el sistema dice
          {{ f.cantidad | number }}. Escriba lo contado y pulse Enter.
        } @else {
          Elija una fila de la grilla. Las posiciones que no cuente no cambian.
        }
      </span>
    </div>
    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="bodega-inventario"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{
          type: 'FilterBar',
          showFilterBarOperator: false,
          showFilterBarStatus: false,
        }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        (rowSelected)="elegir($any($event).data)"
        (dataBound)="alRedibujar()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="true"
            [ocupado]="ocupado()"
            (recargar)="recargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="posicion" headerText="Posición" width="210" />
          <e-column field="ref" headerText="Ref." width="110" />
          <e-column field="etiqueta" headerText="Producto" width="240" />
          <e-column field="lote" headerText="Lote" width="100" />
          <e-column
            field="cantidad"
            headerText="Sistema"
            width="90"
            textAlign="Right"
            format="N0"
          />
          <e-column
            field="contado"
            headerText="Contado"
            width="90"
            textAlign="Right"
            format="N0"
          />
          <e-column
            field="diferencia"
            headerText="Diferencia"
            width="100"
            textAlign="Right"
            format="+#,##0;-#,##0;0"
          />
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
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
    .corto {
      width: 14rem;
    }
    .pasillo {
      width: 9rem;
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
      min-width: 5.5rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.alerta strong {
      color: var(--mat-sys-error);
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
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
  `,
})
export class InventarioBodega implements OnInit {
  private readonly api = inject(ConteoBodegaApi);
  private readonly bodega = inject(BodegaApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly diseno = signal<VistaBodega | null>(null);
  protected readonly idAlmacen = signal<number | null>(null);
  protected readonly idPasillo = signal(0);
  protected readonly datos = signal<PosicionConteo[]>([]);
  protected readonly contados = signal<Map<number, number>>(new Map());
  protected readonly idElegida = signal<number | null>(null);
  protected readonly cantidad = signal<number | null>(null);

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

  protected readonly filas = computed<FilaConteo[]>(() => {
    const pasillo = this.idPasillo();
    const contados = this.contados();
    return this.datos()
      .filter((d) => pasillo === 0 || d.idPasillo === pasillo)
      .map((d) => {
        const contado = contados.get(d.id) ?? null;
        return {
          ...d,
          posicion: `Pasillo ${d.pasillo} · ${d.lado} · N${d.nivel} E${d.estiba}`,
          contado,
          diferencia: contado === null ? null : contado - d.cantidad,
        };
      });
  });

  protected readonly elegida = computed(
    () => this.filas().find((f) => f.id === this.idElegida()) ?? null,
  );

  protected readonly ajustes = computed(() =>
    this.datos()
      .filter((d) => this.contados().has(d.id) && this.contados().get(d.id) !== d.cantidad)
      .map((d) => ({ idUbicacion: d.id, sistema: d.cantidad, contado: this.contados().get(d.id)! })),
  );

  protected readonly totales = computed(() => {
    let sobran = 0;
    let faltan = 0;
    for (const a of this.ajustes()) {
      if (a.contado > a.sistema) sobran += a.contado - a.sistema;
      else faltan += a.sistema - a.contado;
    }
    return { contadas: this.contados().size, sobran, faltan };
  });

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
      this.diseno.set(await this.bodega.vista(null));
      const almacen = this.almacenes()[0]?.id ?? null;
      if (almacen) await this.elegirAlmacen(almacen);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async elegirAlmacen(id: number): Promise<void> {
    if (this.contados().size && !(await this.descartar())) return;
    this.idAlmacen.set(id);
    this.idPasillo.set(0);
    this.contados.set(new Map());
    await this.recargar();
  }

  protected async recargar(): Promise<void> {
    const id = this.idAlmacen();
    if (!id) return;
    this.error.set(null);
    try {
      this.datos.set(await this.api.posiciones(id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegir(fila: FilaConteo | undefined): void {
    this.idElegida.set(fila?.id ?? null);
    this.cantidad.set(fila ? (fila.contado ?? fila.cantidad) : null);
  }

  /** Anota lo contado de la fila elegida y pasa a la siguiente. */
  protected anotar(): void {
    const f = this.elegida();
    if (!f) return;
    const valor = Number(this.cantidad());
    if (!Number.isInteger(valor) || valor < 0) {
      this.aviso.open('Escriba un número entero, cero o mayor.', 'Cerrar', { duration: 4000 });
      return;
    }
    // La grilla se redibuja con lo anotado: al terminar se elige la fila siguiente (o la misma).
    const vista = (this.grilla()?.getCurrentViewRecords() ?? []) as FilaConteo[];
    const i = vista.findIndex((r) => r.id === f.id);
    this.siguiente = vista[i + 1]?.id ?? f.id;
    this.contados.update((m) => new Map(m).set(f.id, valor));
  }

  private siguiente: number | null = null;

  protected alRedibujar(): void {
    const id = this.siguiente;
    const grilla = this.grilla();
    if (id === null || !grilla) return;
    this.siguiente = null;
    const i = (grilla.getCurrentViewRecords() as FilaConteo[]).findIndex((r) => r.id === id);
    if (i >= 0) grilla.selectRow(i);
  }

  protected async quitarTodo(): Promise<void> {
    if (await this.descartar()) this.contados.set(new Map());
  }

  private descartar(): Promise<boolean> {
    return confirmar(this.dialogo, {
      titulo: 'Quitar lo contado',
      mensaje: 'Lo contado sin guardar se perderá.',
      aceptar: 'Quitar',
    });
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.ajustes().length) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const ajustes = this.ajustes();
    if (ajustes.length === 0) return;
    const t = this.totales();
    const ok = await confirmar(this.dialogo, {
      titulo: 'Guardar conteo',
      mensaje: `Se ajustarán ${ajustes.length} posiciones (sobran ${t.sobran}, faltan ${t.faltan}). El stock del almacén no cambia.`,
      aceptar: 'Guardar',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.ajustar(ajustes);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      this.contados.set(new Map());
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
