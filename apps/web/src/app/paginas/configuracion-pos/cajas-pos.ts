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

interface Caja {
  rowid: number;
  code: string;
  name: string;
  activo: number;
  fkWarehouseSucursal: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoCodigoComercio: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
  almacenes: number[];
}
/** Fila de la grilla: textos para filtrar, ordenar y exportar; la caja original para las acciones. */
interface FilaCaja {
  rowid: number;
  code: string;
  name: string;
  sucursal: string;
  almacenes: string;
  resolucion: string;
  estado: 'Sí' | 'No';
  original: Caja;
}
interface Opcion {
  id: number;
  texto: string;
}
interface Pantalla {
  sucursales: boolean;
  conStock: boolean;
  seleccionarCaja: boolean;
  codigoSugerido: string | null;
  cajas: Caja[];
  catalogo: {
    almacenes: Array<{ id: number; nombre: string }>;
    sucursales: Array<{ id: number; nombre: string; hijos: Array<{ id: number; nombre: string }> }>;
    resolucionesFactura: Opcion[];
    resolucionesPos: Opcion[];
    resolucionesBorrador: Opcion[];
  };
}
interface Formulario {
  name: string;
  activo: boolean;
  fkWarehouseSucursal: number | null;
  almacenes: number[];
  datafonoCodigoTerminal: string;
  datafonoCodigoComercio: string;
  datafonoIdCajero: string;
  datafonoNumeroCaja: string;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
}

const BASE = '/api/web/configuracion-pos/cajas';
const vacio = (): Formulario => ({
  name: '',
  activo: true,
  fkWarehouseSucursal: null,
  almacenes: [],
  datafonoCodigoTerminal: '',
  datafonoCodigoComercio: '',
  datafonoIdCajero: '',
  datafonoNumeroCaja: '',
  resolucionFactura: null,
  resolucionPos: null,
  resolucionBorrador: null,
});

/**
 * Cajas (reemplaza integrospos/admin/cajas.php): registradoras independientes de las terminales, con
 * su sucursal y almacenes, datáfono y resoluciones. El código sale de la máscara de Parámetros.
 *
 * Grilla `pos-cajas` (barra, filtros por columna, vista y exportar). Clic o Enter en una fila la
 * edita en el formulario. Atajos: N nombre, A crear / guardar, X cancelar la edición (además los de
 * la grilla: F, G, E, V, R, L, C, T).
 */
@Component({
  selector: 'erp-cajas-pos',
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
    @if (p(); as p) {
      @if (!p.seleccionarCaja) {
        <p class="ayuda">
          <mat-icon>info</mat-icon> El POS usa estas cajas cuando "Seleccionar caja" está activo en
          Parámetros.
        </p>
      }
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="columnas">
      <form class="tarjeta formulario" (ngSubmit)="guardar()">
        <h3>
          {{ editando() ? 'Editar caja ' + codigoEditando() : 'Nueva caja' }}
          @if (!editando() && p()?.codigoSugerido; as c) {
            <span class="codigo">código {{ c }}</span>
          }
        </h3>
        <div class="fila">
          <mat-form-field class="largo">
            <mat-label>Nombre</mat-label>
            <input matInput erpAtajo="N" name="name" maxlength="60" required [(ngModel)]="f.name" />
          </mat-form-field>
          <mat-checkbox name="activo" [(ngModel)]="f.activo">Activa</mat-checkbox>
        </div>
        @if (p()?.sucursales) {
          <mat-form-field>
            <mat-label>Sucursal</mat-label>
            <mat-select
              name="sucursal"
              required
              [ngModel]="f.fkWarehouseSucursal"
              (ngModelChange)="cambiarSucursal($event)"
            >
              @for (s of p()!.catalogo.sucursales; track s.id) {
                <mat-option [value]="s.id">{{ s.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Almacenes habilitados</mat-label>
            <mat-select name="almacenes" multiple [(ngModel)]="f.almacenes">
              @for (a of hijos(); track a.id) {
                <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
              }
            </mat-select>
            @if (sucursalSinHijos()) {
              <mat-hint
                >La sucursal no tiene almacenes: al guardar se crea su almacén principal.</mat-hint
              >
            }
          </mat-form-field>
        } @else {
          <mat-form-field>
            <mat-label>Almacén</mat-label>
            <mat-select
              name="almacen"
              [required]="p()?.conStock ?? false"
              [ngModel]="f.almacenes[0] ?? null"
              (ngModelChange)="f.almacenes = $event ? [$event] : []"
            >
              <mat-option [value]="null">(ninguno)</mat-option>
              @for (a of p()?.catalogo?.almacenes ?? []; track a.id) {
                <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <h4>Datáfono</h4>
        <div class="fila">
          <mat-form-field>
            <mat-label>Código de terminal</mat-label>
            <input matInput name="dt" maxlength="30" [(ngModel)]="f.datafonoCodigoTerminal" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Código de comercio</mat-label>
            <input matInput name="dc" maxlength="30" [(ngModel)]="f.datafonoCodigoComercio" />
            <mat-hint>Vacío: el de la pestaña Datáfono</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Id cajero</mat-label>
            <input matInput name="di" maxlength="30" [(ngModel)]="f.datafonoIdCajero" />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Número de caja</mat-label>
            <input matInput name="dn" maxlength="10" [(ngModel)]="f.datafonoNumeroCaja" />
          </mat-form-field>
        </div>
        <h4>Resoluciones</h4>
        @for (r of resoluciones; track r.campo) {
          <mat-form-field>
            <mat-label>{{ r.titulo }}</mat-label>
            <mat-select [name]="r.campo" [(ngModel)]="f[r.campo]">
              <mat-option [value]="null">(ninguna)</mat-option>
              @for (o of p()?.catalogo?.[r.lista] ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear caja' }}
          </button>
        </div>
      </form>

      <div class="tarjeta lista">
        <h3>Cajas</h3>
        <!-- La grilla se crea con la pantalla cargada: la columna Sucursal depende de ella. -->
        @if (p()) {
          <ejs-grid
            erpVistaGrilla="pos-cajas"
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
                (p()?.cajas ?? []).length ? 'Ninguna caja cumple los filtros.' : 'No hay cajas.'
              }}</span>
            </ng-template>
            <e-columns>
              <e-column field="code" headerText="Código" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="code" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="name" headerText="Nombre" width="180">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="name" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              @if (p()?.sucursales) {
                <e-column field="sucursal" headerText="Sucursal" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="sucursal" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
              }
              <e-column field="almacenes" headerText="Almacenes" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="almacenes" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="resolucion" headerText="Resolución POS" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="resolucion" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="estado" headerText="Activa" width="100">
                <ng-template #template let-f>
                  <mat-slide-toggle
                    [checked]="f.original.activo === 1"
                    (change)="activar(f.original, $event)"
                    [attr.aria-label]="'Activa: ' + f.name"
                  />
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="estado"
                    tipo="lista"
                    [filtros]="filtros"
                    [opciones]="opcionesEstado"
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
        }
      </div>
    </div>
  `,
  styles: `
    .ayuda,
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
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
      grid-template-columns: minmax(20rem, 30rem) 1fr;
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
    h3,
    h4 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    h4 {
      margin-top: 0.5rem;
      font-size: 0.75rem;
    }
    .codigo {
      margin-left: 0.5rem;
      font-weight: 400;
      text-transform: none;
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
      min-width: 9rem;
    }
    .fila .largo {
      flex: 3;
    }
    .fila .corto {
      flex: 0 1 8rem;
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
export class CajasPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected readonly codigoEditando = signal('');
  protected readonly sucursal = signal<number | null>(null);
  protected f: Formulario = vacio();

  protected readonly resoluciones = [
    { campo: 'resolucionFactura', lista: 'resolucionesFactura', titulo: 'Factura electrónica' },
    { campo: 'resolucionPos', lista: 'resolucionesPos', titulo: 'Documento equivalente POS' },
    { campo: 'resolucionBorrador', lista: 'resolucionesBorrador', titulo: 'Precuenta' },
  ] as const;

  protected readonly hijos = computed(
    () => this.p()?.catalogo.sucursales.find((s) => s.id === this.sucursal())?.hijos ?? [],
  );
  protected readonly sucursalSinHijos = computed(
    () => this.sucursal() !== null && this.hijos().length === 0,
  );

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Activa' },
    { valor: 'No', texto: 'Inactiva' },
  ];
  protected readonly filas = computed<FilaCaja[]>(() =>
    (this.p()?.cajas ?? [])
      .map((c) => ({
        rowid: c.rowid,
        code: c.code,
        name: c.name,
        sucursal: this.nombreAlmacen(c.fkWarehouseSucursal),
        almacenes: this.nombresAlmacenes(c.almacenes),
        resolucion: this.textoResolucion(c.resolucionPos),
        estado: c.activo === 1 ? ('Sí' as const) : ('No' as const),
        original: c,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  /** Las cajas no tienen ventana propia: el doble clic también edita. */
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaCaja | undefined;
    if (f) this.editar(f.original);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaCaja | undefined;
    if (f && f.original.activo !== 1) a.row?.classList.add('inactiva');
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const conSucursal = !!this.p()?.sucursales;
    void vista.exportar(
      formato,
      this.filas().map(({ original: _o, sucursal, ...f }) =>
        conSucursal ? { ...f, sucursal } : f,
      ),
      'pos-cajas',
    );
  }

  protected async cargar(): Promise<void> {
    try {
      this.p.set(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected nombreAlmacen(id: number | null): string {
    return this.p()?.catalogo.almacenes.find((a) => a.id === id)?.nombre ?? '';
  }
  protected nombresAlmacenes(ids: number[]): string {
    return ids.map((i) => this.nombreAlmacen(i) || `#${i}`).join(', ');
  }
  protected textoResolucion(id: number | null): string {
    if (!id) return '';
    return this.p()?.catalogo.resolucionesPos.find((r) => r.id === id)?.texto ?? `#${id}`;
  }

  protected cambiarSucursal(id: number | null): void {
    this.f.fkWarehouseSucursal = id;
    this.f.almacenes = [];
    this.sucursal.set(id);
  }

  protected limpiar(): void {
    this.f = vacio();
    this.sucursal.set(null);
    this.editando.set(null);
    this.error.set(null);
  }

  protected editar(c: Caja): void {
    this.f = {
      name: c.name,
      activo: c.activo === 1,
      fkWarehouseSucursal: c.fkWarehouseSucursal,
      almacenes: [...c.almacenes],
      datafonoCodigoTerminal: c.datafonoCodigoTerminal ?? '',
      datafonoCodigoComercio: c.datafonoCodigoComercio ?? '',
      datafonoIdCajero: c.datafonoIdCajero ?? '',
      datafonoNumeroCaja: c.datafonoNumeroCaja ?? '',
      resolucionFactura: c.resolucionFactura,
      resolucionPos: c.resolucionPos,
      resolucionBorrador: c.resolucionBorrador,
    };
    this.sucursal.set(c.fkWarehouseSucursal);
    this.codigoEditando.set(c.code);
    this.editando.set(c.rowid);
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<unknown>, mensaje: string): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await peticion();
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
      await this.cargar();
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const id = this.editando();
    const ok = await this.hacer(
      () =>
        firstValueFrom(
          id === null
            ? this.http.post<Caja>(BASE, this.f)
            : this.http.put<Caja>(`${BASE}/${id}`, this.f),
        ),
      id === null ? 'Caja creada.' : 'Caja actualizada.',
    );
    if (ok) this.limpiar();
  }

  protected async activar(c: Caja, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(
      () => firstValueFrom(this.http.put<Caja>(`${BASE}/${c.rowid}/activo`, { activo: e.checked })),
      e.checked ? 'Caja activada.' : 'Caja desactivada.',
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(c: Caja): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar caja',
      mensaje: `¿Eliminar la caja ${c.code} · ${c.name}?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(
      () => firstValueFrom(this.http.delete(`${BASE}/${c.rowid}`)),
      'Caja eliminada.',
    );
    if (ok && this.editando() === c.rowid) this.limpiar();
  }
}
