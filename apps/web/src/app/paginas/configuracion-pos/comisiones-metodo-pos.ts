import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';

interface Comision {
  id: number;
  idMetodo: number;
  codeMetodo: string;
  metodo: string;
  idServicio: number;
  servicio: string;
  porcentaje: string;
  montoFijo: string;
  agregarAutomatico: boolean;
  pedirPin: boolean;
  activo: boolean;
}
type SiNo = 'Sí' | 'No';
/**
 * Fila de la grilla: textos para filtrar, ordenar y exportar. Porcentaje y monto fijo van como
 * número solo para ordenar y filtrar; se muestran desde el texto exacto de la comisión original.
 */
interface FilaComision {
  id: number;
  metodo: string;
  servicio: string;
  porcentaje: number;
  montoFijo: number;
  automatica: SiNo;
  pin: SiNo;
  estado: SiNo;
  original: Comision;
}
interface Pantalla {
  comisiones: Comision[];
  metodos: Array<{ id: number; code: string; metodo: string }>;
  servicios: Array<{ id: number; label: string }>;
  mensaje?: string;
}
type CampoSiNo = 'activo' | 'agregarAutomatico' | 'pedirPin';

const BASE = '/api/web/configuracion-pos/comisiones-metodo';
const VENTA_EJEMPLO = 100000;

/**
 * Comisión por método de pago (reemplaza integrospos/admin/comisionMetodo.php): cuando el cliente paga
 * con el método elegido, el POS agrega a la venta el servicio con total × porcentaje + monto fijo.
 * Formulario a la izquierda y lista a la derecha; los cambios llegan a las cajas al instante.
 *
 * Grilla `pos-comisiones-metodo` (barra, filtros por columna, vista y exportar). Clic o Enter en
 * una fila la edita en el formulario. Atajos: N método de pago, A agregar / guardar, X cancelar la
 * edición (además los de la grilla: F, G, E, V, R, L, C, T).
 */
@Component({
  selector: 'erp-comisiones-metodo-pos',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    <p class="ayuda">
      <mat-icon>info</mat-icon>
      <span>
        Cuando el cliente paga con el método elegido, el POS agrega a la venta el
        <strong>servicio</strong> con el valor de la comisión:
        <code>total de la venta × porcentaje + monto fijo</code>. Con
        <strong>Agregar automáticamente</strong> se agrega sin preguntar; si no, el cajero decide.
        Con <strong>Pedir PIN</strong> el POS pide el PIN antes de aplicarla. Solo aparecen los
        métodos de pago con la etiqueta <strong>POS</strong>.
      </span>
    </p>
    @if (cargado() && metodos().length === 0) {
      <p class="error" role="alert">
        <mat-icon>warning</mat-icon> No hay métodos de pago con la etiqueta POS. Asigne la categoría
        POS a las cuentas bancarias que se usan como método de pago en el POS.
      </p>
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="columnas">
      <form class="tarjeta formulario" (ngSubmit)="guardar()">
        <h3>{{ editando() ? 'Editar comisión' : 'Agregar comisión' }}</h3>
        <mat-form-field>
          <mat-label>Método de pago</mat-label>
          <mat-select name="metodo" erpAtajo="N" [(ngModel)]="fkAccount" required>
            @for (m of metodos(); track m.id) {
              <mat-option [value]="m.id"
                >{{ m.metodo
                }}{{ m.code && m.code !== m.metodo ? ' (' + m.code + ')' : '' }}</mat-option
              >
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Servicio que se agrega a la venta</mat-label>
          <mat-select name="servicio" [(ngModel)]="fkProduct" required>
            @for (s of servicios(); track s.id) {
              <mat-option [value]="s.id">{{ s.label }}</mat-option>
            }
          </mat-select>
          @if (cargado() && servicios().length === 0) {
            <mat-hint>No hay servicios a la venta.</mat-hint>
          }
        </mat-form-field>
        <div class="fila">
          <mat-form-field>
            <mat-label>Porcentaje</mat-label>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="porcentaje"
              [ngModel]="porcentaje()"
              (ngModelChange)="porcentaje.set($event)"
            />
            <span matTextSuffix>&nbsp;%</span>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Monto fijo</mat-label>
            <span matTextPrefix>$&nbsp;</span>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="montoFijo"
              [ngModel]="montoFijo()"
              (ngModelChange)="montoFijo.set($event)"
            />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-checkbox name="auto" [(ngModel)]="agregarAutomatico"
            >Agregar automáticamente</mat-checkbox
          >
          <mat-checkbox
            name="pin"
            [(ngModel)]="pedirPin"
            matTooltip="El POS pide el PIN de un supervisor antes de aplicar la comisión"
            >Pedir PIN</mat-checkbox
          >
        </div>
        @if (ejemplo(); as ej) {
          <p class="ejemplo">
            Venta de {{ pesos(ventaEjemplo) }} → comisión
            <strong class="moneda-inline">{{ pesos(ej) }}</strong>
          </p>
        }
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Agregar' }}
          </button>
        </div>
      </form>

      <div class="tarjeta lista">
        <h3>Comisiones configuradas</h3>
        <ejs-grid
          erpVistaGrilla="pos-comisiones-metodo"
          #vista="vistaGrilla"
          [dataSource]="filas()"
          locale="es"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="alClicFila($event)"
          (rowDataBound)="marcarFila($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              [ocupado]="ocupado()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <ng-template #emptyRecordTemplate>
            <span class="vacio">{{
              comisiones().length
                ? 'Ninguna comisión cumple los filtros.'
                : 'No hay comisiones configuradas.'
            }}</span>
          </ng-template>
          <e-columns>
            <e-column field="metodo" headerText="Método de pago" width="180">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="metodo" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="servicio" headerText="Servicio" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="servicio" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="porcentaje"
              headerText="Porcentaje"
              width="115"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ f.original.porcentaje }} %</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="porcentaje" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="montoFijo"
              headerText="Monto fijo"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ pesos(f.original.montoFijo) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="montoFijo" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="automatica" headerText="Automática" width="115">
              <ng-template #template let-f>
                <mat-slide-toggle
                  [checked]="f.original.agregarAutomatico"
                  (change)="cambiar(f.original, 'agregarAutomatico', $event)"
                  aria-label="Agregar automáticamente"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="automatica"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
            <e-column field="pin" headerText="Pedir PIN" width="115">
              <ng-template #template let-f>
                <mat-slide-toggle
                  [checked]="f.original.pedirPin"
                  (change)="cambiar(f.original, 'pedirPin', $event)"
                  aria-label="Pedir PIN"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="pin"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
            <e-column field="estado" headerText="Activa" width="115">
              <ng-template #template let-f>
                <mat-slide-toggle
                  [checked]="f.original.activo"
                  (change)="cambiar(f.original, 'activo', $event)"
                  aria-label="Activa"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estado"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
            <e-column headerText="" width="110" [allowFiltering]="false" [allowSorting]="false">
              <ng-template #template let-f>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Editar"
                  (click)="editar(f.original)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Eliminar"
                  (click)="eliminar(f.original)"
                >
                  <mat-icon>delete</mat-icon>
                </button>
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    </div>
  `,
  styles: `
    .ayuda,
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0 0 0.75rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(18rem, 26rem) 1fr;
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 960px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .formulario {
      display: flex;
      flex-direction: column;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 8rem;
    }
    .ejemplo {
      margin: 0.75rem 0;
      font-variant-numeric: tabular-nums;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .lista {
      min-width: 0;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    ejs-grid ::ng-deep .e-row.inactiva .e-rowcell {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ComisionesMetodoPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly pesos = formatoPesos;
  protected readonly ventaEjemplo = String(VENTA_EJEMPLO);

  protected readonly comisiones = signal<Comision[]>([]);
  protected readonly metodos = signal<Pantalla['metodos']>([]);
  protected readonly servicios = signal<Pantalla['servicios']>([]);
  protected readonly cargado = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** id de la comisión en edición; null = nueva. */
  protected readonly editando = signal<number | null>(null);

  protected fkAccount: number | null = null;
  protected fkProduct: number | null = null;
  protected readonly porcentaje = signal('0');
  protected readonly montoFijo = signal('0');
  protected agregarAutomatico = false;
  protected pedirPin = false;

  /** Comisión de una venta de ejemplo (solo informativa; el POS la calcula). */
  protected readonly ejemplo = computed(() => {
    const p = Number(this.porcentaje().replace(',', '.')) || 0;
    const m = Number(this.montoFijo().replace(',', '.')) || 0;
    if (p <= 0 && m <= 0) return null;
    return String(Math.round(((VENTA_EJEMPLO * p) / 100 + m) * 100) / 100);
  });

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesSiNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly filas = computed<FilaComision[]>(() => {
    const siNo = (b: boolean): SiNo => (b ? 'Sí' : 'No');
    return this.comisiones()
      .map((c) => ({
        id: c.id,
        metodo: c.metodo || `#${c.idMetodo}`,
        servicio: c.servicio,
        porcentaje: Number(c.porcentaje),
        montoFijo: Number(c.montoFijo),
        automatica: siNo(c.agregarAutomatico),
        pin: siNo(c.pedirPin),
        estado: siNo(c.activo),
        original: c,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });
  /** Las comisiones no tienen ventana propia: el doble clic también edita. */
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
    this.cargado.set(true);
  }

  protected async cargar(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaComision | undefined;
    if (f) this.editar(f.original);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaComision | undefined;
    if (f && !f.original.activo) a.row?.classList.add('inactiva');
  }

  /** Exporta los textos exactos (porcentaje y monto como los guarda la base). */
  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ original: o, ...f }) => ({
        ...f,
        porcentaje: o.porcentaje,
        montoFijo: o.montoFijo,
      })),
      'pos-comisiones-metodo',
    );
  }

  private poner(p: Pantalla): void {
    this.comisiones.set(p.comisiones);
    this.metodos.set(p.metodos);
    this.servicios.set(p.servicios);
    if (p.mensaje) this.aviso.open(p.mensaje, 'Cerrar', { duration: 4000 });
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.fkAccount = null;
    this.fkProduct = null;
    this.porcentaje.set('0');
    this.montoFijo.set('0');
    this.agregarAutomatico = false;
    this.pedirPin = false;
    this.error.set(null);
  }

  protected editar(c: Comision): void {
    this.editando.set(c.id);
    this.fkAccount = c.idMetodo;
    this.fkProduct = c.idServicio;
    this.porcentaje.set(c.porcentaje);
    this.montoFijo.set(c.montoFijo);
    this.agregarAutomatico = c.agregarAutomatico;
    this.pedirPin = c.pedirPin;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Pantalla>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = {
      fkAccount: this.fkAccount ?? 0,
      fkProduct: this.fkProduct ?? 0,
      porcentaje: this.porcentaje(),
      montoFijo: this.montoFijo(),
      agregarAutomatico: this.agregarAutomatico,
      pedirPin: this.pedirPin,
    };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Pantalla>(BASE, cuerpo)
          : this.http.put<Pantalla>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async cambiar(c: Comision, campo: CampoSiNo, e: MatSlideToggleChange): Promise<void> {
    const valor = e.checked;
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Pantalla>(`${BASE}/${c.id}/${campo}`, { valor })),
    );
    // Si falló, el interruptor vuelve al valor guardado.
    if (!ok) e.source.checked = !valor;
  }

  protected async eliminar(c: Comision): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar comisión',
      mensaje: `¿Eliminar la comisión de ${c.metodo || 'este método de pago'}? Las cajas dejarán de aplicarla.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.delete<Pantalla>(`${BASE}/${c.id}`)),
    );
    if (ok && this.editando() === c.id) this.limpiar();
  }
}
