import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { pesosLibro } from './contabilidad-api';
import {
  CAMPOS_TARJETA,
  type CampoTarjeta,
  type FilaLiquidacion,
  type GrupoLiquidacion,
  type LecturaLiquidacion,
  type MapeoTarjeta,
  type MontosTarjeta,
  type RedTarjeta,
  RetencionesTarjetasApi,
  type RevisionLiquidacion,
} from './retenciones-api';

type Montos<T> = Omit<T, keyof MontosTarjeta> & Record<keyof MontosTarjeta, number>;
type FilaVista = Montos<FilaLiquidacion> & { estadoTexto: string };
type GrupoVista = Montos<GrupoLiquidacion>;

const MONTOS: Array<keyof MontosTarjeta> = [
  'bruto',
  'comision',
  'iva_comision',
  'retefuente',
  'reteiva',
  'reteica',
  'iva_ventas',
  'neto',
];

function aNumeros<T extends MontosTarjeta>(x: T): Montos<T> {
  const r = { ...x } as unknown as Record<string, unknown>;
  for (const k of MONTOS) r[k] = Number(x[k]);
  return r as Montos<T>;
}

/**
 * Cargar la liquidación de una red de tarjetas (diálogo «Cargar liquidación» de
 * retencionesTarjetas.js de integros, aquí dentro de un panel lateral): elegir la red y el archivo
 * (Excel o CSV), decir en qué columna está cada campo (la red recuerda el mapeo), revisar las filas
 * y las notas que se generan (una por mes o por día) y generarlas.
 *
 * Teclas: R red, O elegir archivo; columnas F fecha, B bruto, C comisión, I IVA de la comisión,
 * E retención en la fuente, W ReteIVA, K ReteICA, Y IVA de las ventas, N neto, U referencia;
 * V revisar, T nota, Z cargar aunque parezca repetida, G o Ctrl+S generar las notas.
 */
@Component({
  selector: 'erp-liquidacion-tarjetas',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="formulario" (keydown.control.s)="atajo($event)" (submit)="$event.preventDefault()">
      @if (error(); as e) {
        <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
      }
      <div class="fila">
        <mat-form-field>
          <mat-label>Red o banco</mat-label>
          <mat-select
            erpAtajo="R"
            name="red"
            [ngModel]="idRed()"
            (ngModelChange)="cambiarRed($event)"
          >
            @for (r of redes(); track r.id) {
              <mat-option [value]="r.id">{{ r.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <input
          #entrada
          class="oculto"
          type="file"
          accept=".xlsx,.csv,.txt"
          (change)="elegir(entrada)"
        />
        <button mat-stroked-button erpAtajo="O" type="button" (click)="entrada.click()">
          <mat-icon>upload_file</mat-icon> {{ archivo()?.name || 'Elegir archivo' }}
        </button>
      </div>
      <p class="ayuda">
        Excel (.xlsx) o CSV con una fila de títulos. Si la liquidación está en PDF, guárdela como
        pendiente para registrarla a mano.
      </p>

      @if (lectura(); as l) {
        <h3>Columnas del archivo</h3>
        <p class="ayuda">
          Títulos en la fila {{ l.filaEncabezado }}. Indique al menos la fecha y el valor bruto; sin
          neto, se calcula como bruto − descuentos.
        </p>
        <div class="mapeo">
          @for (c of campos; track c[0]) {
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>{{ c[1] }}</mat-label>
              <mat-select
                [erpAtajo]="letras[c[0]]"
                [name]="'campo-' + c[0]"
                [ngModel]="mapeo()[c[0]] ?? ''"
                (ngModelChange)="ponerMapeo(c[0], $event)"
              >
                <mat-option value="">(no viene)</mat-option>
                @for (col of l.columnas; track col.col) {
                  <mat-option [value]="col.col">{{ col.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
        </div>
        <h3>Primeras filas</h3>
        <div class="grilla-panel">
          <ejs-grid
            erpVistaGrilla="tarjetas-liquidacion-muestra"
            #vistaM="vistaGrilla"
            [dataSource]="muestraVista()"
            locale="es"
            height="12rem"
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
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaM"
                [filtrosActivos]="filtrosM.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportar(vistaM, 'excel', muestraVista(), 'liquidacion-muestra')"
                (csv)="exportar(vistaM, 'csv', muestraVista(), 'liquidacion-muestra')"
                (recargar)="leer()"
                (quitarFiltros)="filtrosM.limpiar()"
              />
            </ng-template>
            <e-columns>
              @for (col of l.columnas; track col.col) {
                <e-column [field]="'c' + col.col" [headerText]="col.texto" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna [campo]="'c' + col.col" tipo="texto" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
              }
            </e-columns>
          </ejs-grid>
        </div>
        <div class="acciones">
          <button
            mat-stroked-button
            erpAtajo="V"
            type="button"
            [disabled]="ocupado() || !mapeoMinimo()"
            (click)="revisar()"
          >
            <mat-icon>fact_check</mat-icon> Revisar
          </button>
        </div>
      }

      @if (revision(); as r) {
        <div class="resumen">
          <span
            >{{ r.ok }} abono(s) sin error{{ r.error > 0 ? ' · ' + r.error + ' con error' : '' }}
            @if (r.desde) {
              · del {{ r.desde }} al {{ r.hasta }}
            }
          </span>
          <span class="monto">Bruto {{ pesos(r.totales.bruto) }}</span>
          <span class="monto">Neto {{ pesos(r.totales.neto) }}</span>
        </div>
        @if (r.repetido) {
          <div class="aviso"><mat-icon>warning</mat-icon> {{ r.repetido }}</div>
          <mat-checkbox
            erpAtajo="Z"
            name="forzar"
            [ngModel]="forzar()"
            (ngModelChange)="forzar.set($event)"
          >
            Cargarla de todos modos
          </mat-checkbox>
        }
        <h3>Notas contables que se generan</h3>
        <div class="grilla-panel">
          <ejs-grid
            erpVistaGrilla="tarjetas-liquidacion-notas"
            #vistaN="vistaGrilla"
            [dataSource]="notasVista()"
            locale="es"
            height="10rem"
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
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaN"
                [filtrosActivos]="filtrosN.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportar(vistaN, 'excel', notasVista(), 'liquidacion-notas')"
                (csv)="exportar(vistaN, 'csv', notasVista(), 'liquidacion-notas')"
                (recargar)="revisar()"
                (quitarFiltros)="filtrosN.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fecha" headerText="Fecha de la nota" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosN" />
                </ng-template>
              </e-column>
              <e-column field="filas" headerText="Abonos" width="90" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="filas" tipo="numero" [filtros]="filtrosN" />
                </ng-template>
              </e-column>
              @for (m of columnasMonto; track m[0]) {
                <e-column [field]="m[0]" [headerText]="m[1]" width="120" textAlign="Right">
                  <ng-template #template let-g>{{ pesos(g[m[0]]) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna [campo]="m[0]" tipo="numero" [filtros]="filtrosN" />
                  </ng-template>
                </e-column>
              }
              <e-column field="bloqueado" headerText="Periodo cerrado" width="220">
                <ng-template #template let-g>
                  <span class="mal">{{ g.bloqueado }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="bloqueado" tipo="texto" [filtros]="filtrosN" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <h3>Filas del archivo</h3>
        <div class="grilla-panel">
          <ejs-grid
            erpVistaGrilla="tarjetas-liquidacion-filas"
            #vistaF="vistaGrilla"
            [dataSource]="filasVista()"
            locale="es"
            height="16rem"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaF"
                [filtrosActivos]="filtrosF.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportar(vistaF, 'excel', filasVista(), 'liquidacion-filas')"
                (csv)="exportar(vistaF, 'csv', filasVista(), 'liquidacion-filas')"
                (recargar)="revisar()"
                (quitarFiltros)="filtrosF.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fila" headerText="Fila" width="70" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fila" tipo="numero" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              <e-column field="estadoTexto" headerText="Estado" width="90">
                <ng-template #template let-f>
                  <span [class.mal]="f.estado === 'error'">{{ f.estadoTexto }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="estadoTexto"
                    tipo="lista"
                    [filtros]="filtrosF"
                    [opciones]="opcionesEstado"
                  />
                </ng-template>
              </e-column>
              <e-column field="fecha" headerText="Fecha" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              <e-column field="referencia" headerText="Referencia" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="referencia" tipo="texto" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              @for (m of columnasMonto; track m[0]) {
                <e-column [field]="m[0]" [headerText]="m[1]" width="120" textAlign="Right">
                  <ng-template #template let-f>{{ pesos(f[m[0]]) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna [campo]="m[0]" tipo="numero" [filtros]="filtrosF" />
                  </ng-template>
                </e-column>
              }
              <e-column field="mensaje" headerText="Mensaje" width="260">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="mensaje" tipo="texto" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <mat-form-field>
          <mat-label>Nota (va en la observación de cada nota contable)</mat-label>
          <input matInput erpAtajo="T" name="nota" maxlength="2000" [(ngModel)]="nota" />
        </mat-form-field>
        <div class="acciones">
          <button
            mat-flat-button
            erpAtajo="G"
            type="button"
            [disabled]="!puedeGenerar()"
            (click)="generar()"
          >
            <mat-icon>done_all</mat-icon> Generar {{ r.notas.length }} nota(s)
          </button>
        </div>
      }
    </form>
  `,
  styles: `
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .fila {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .fila mat-form-field {
      flex: 1;
    }
    .oculto {
      display: none;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    h3 {
      margin: 0.75rem 0 0;
    }
    .mapeo {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 0.75rem;
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      padding: 0.5rem 0;
    }
    .monto {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .mal {
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
  `,
})
export class LiquidacionTarjetas implements OnInit {
  private readonly api = inject(RetencionesTarjetasApi);

  /** Redes activas para elegir. */
  readonly redes = input<RedTarjeta[]>([]);
  readonly idRedInicial = input<number | null>(null);
  /** Notas generadas: mensaje para el usuario. */
  readonly generado = output<string>();

  protected readonly campos = Object.entries(CAMPOS_TARJETA) as Array<[CampoTarjeta, string]>;
  protected readonly letras: Record<CampoTarjeta, string> = {
    fecha: 'F',
    bruto: 'B',
    comision: 'C',
    iva_comision: 'I',
    retefuente: 'E',
    reteiva: 'W',
    reteica: 'K',
    iva_ventas: 'Y',
    neto: 'N',
    referencia: 'U',
  };
  protected readonly columnasMonto: Array<[keyof MontosTarjeta, string]> = [
    ['bruto', 'Bruto'],
    ['comision', 'Comisión'],
    ['iva_comision', 'IVA comisión'],
    ['retefuente', 'Retefuente'],
    ['reteiva', 'ReteIVA'],
    ['reteica', 'ReteICA'],
    ['iva_ventas', 'IVA ventas'],
    ['neto', 'Neto'],
  ];
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Bien', texto: 'Bien' },
    { valor: 'Error', texto: 'Error' },
  ];

  protected readonly idRed = signal<number | null>(null);
  protected readonly archivo = signal<File | null>(null);
  protected readonly lectura = signal<LecturaLiquidacion | null>(null);
  protected readonly mapeo = signal<MapeoTarjeta>({});
  protected readonly revision = signal<RevisionLiquidacion | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosM = new FiltrosGrilla();
  protected readonly filtrosN = new FiltrosGrilla();
  protected readonly filtrosF = new FiltrosGrilla();
  protected nota = '';
  protected readonly forzar = signal(false);

  protected readonly mapeoMinimo = computed(
    () => this.mapeo().fecha !== undefined && this.mapeo().bruto !== undefined,
  );
  protected readonly muestraVista = computed(() =>
    (this.lectura()?.muestra ?? []).filter((f) =>
      this.filtrosM.cumple(f as unknown as Record<string, unknown>),
    ),
  );
  protected readonly notasVista = computed<GrupoVista[]>(() =>
    (this.revision()?.notas ?? [])
      .map((g) => aNumeros(g))
      .filter((g) => this.filtrosN.cumple(g as unknown as Record<string, unknown>)),
  );
  protected readonly filasVista = computed<FilaVista[]>(() =>
    (this.revision()?.filas ?? [])
      .map((f) => ({ ...aNumeros(f), estadoTexto: f.estado === 'ok' ? 'Bien' : 'Error' }))
      .filter((f) => this.filtrosF.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly puedeGenerar = computed(() => {
    const r = this.revision();
    return (
      !this.ocupado() &&
      !!r &&
      r.ok > 0 &&
      r.notas.every((g) => g.bloqueado === '') &&
      (r.repetido === '' || this.forzar())
    );
  });

  ngOnInit(): void {
    const inicial = this.idRedInicial() ?? this.redes()[0]?.id ?? null;
    this.idRed.set(inicial);
  }

  protected pesos(v: string | number): string {
    return pesosLibro(v);
  }

  protected cambiarRed(id: number): void {
    this.idRed.set(id);
    if (this.archivo()) void this.leer();
  }

  protected elegir(entrada: HTMLInputElement): void {
    const f = entrada.files?.[0] ?? null;
    entrada.value = '';
    if (!f) return;
    this.archivo.set(f);
    void this.leer();
  }

  protected async leer(): Promise<void> {
    const f = this.archivo();
    const red = this.idRed();
    if (!f || !red) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.lectura.set(null);
    this.revision.set(null);
    this.filtrosM.limpiar();
    try {
      const l = await this.api.leer(red, f);
      this.lectura.set(l);
      this.mapeo.set(l.mapeo);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected ponerMapeo(campo: CampoTarjeta, col: number | ''): void {
    this.mapeo.update((m) => {
      const n = { ...m };
      if (col === '') delete n[campo];
      else n[campo] = col;
      return n;
    });
    this.revision.set(null);
  }

  protected async revisar(): Promise<void> {
    const f = this.archivo();
    const red = this.idRed();
    if (!f || !red || !this.mapeoMinimo()) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.forzar.set(false);
    try {
      const r = await this.api.revisar(red, f, this.mapeo());
      if ('filas' in r) {
        this.filtrosN.limpiar();
        this.filtrosF.limpiar();
        this.revision.set(r);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected atajo(e: Event): void {
    e.preventDefault();
    if (this.puedeGenerar()) void this.generar();
  }

  protected async generar(): Promise<void> {
    const f = this.archivo();
    const red = this.idRed();
    if (!f || !red || !this.puedeGenerar()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.revisar(red, f, this.mapeo(), {
        confirmar: true,
        forzar: this.forzar(),
        nota: this.nota.trim(),
      });
      if ('id' in r) {
        this.generado.emit(
          `Se generaron las notas contables ${r.notas.join(', ')}.${r.aviso ? ` ${r.aviso}` : ''}`,
        );
      }
    } catch (e) {
      // 409 de repetida: se marca la revisión para que confirme.
      if (e instanceof HttpErrorResponse && e.status === 409 && e.error?.repetido) {
        this.revision.update((r) => (r ? { ...r, repetido: mensajeDeError(e) } : r));
      } else {
        this.error.set(mensajeDeError(e));
      }
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(
    vista: VistaGrilla,
    formato: 'excel' | 'csv',
    filas: object[],
    nombre: string,
  ): void {
    void vista.exportar(formato, filas, nombre);
  }
}
