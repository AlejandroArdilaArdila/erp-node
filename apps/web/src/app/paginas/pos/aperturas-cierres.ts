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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { CuadreCaja } from './cuadre-caja';
import {
  type DiaCaja,
  type InformeCaja,
  type ListaAperturas,
  type MedioPagoCaja,
  PosApi,
  type SesionCaja,
} from './pos-api';

const ESTADOS: OpcionFiltro[] = [
  { valor: 'Abierta', texto: 'Abierta' },
  { valor: 'Cerrada', texto: 'Cerrada' },
];

const num = (v: string | null) => (v === null ? null : Number(v));
const textoMedios = (m: MedioPagoCaja[]) =>
  m.map((x) => `${x.medio}: ${Number(x.valor).toLocaleString('es-CO')}`).join(' · ');

/** Montos a número para filtrar y ordenar en la grilla. */
function montos<T extends DiaCaja | SesionCaja>(r: T) {
  return {
    ...r,
    base: Number(r.base),
    ventas: Number(r.ventas),
    entradas: Number(r.entradas),
    salidas: Number(r.salidas),
    notasCredito: Number(r.notasCredito),
    totalCaja: Number(r.totalCaja),
    contadoCajero: num(r.contadoCajero),
    diferencia: num(r.diferencia),
    mediosTexto: textoMedios(r.medios) + (r.mediosEditados ? ` · ⚠ ${r.mediosEditados} editado(s)` : ''),
  };
}
type FilaDia = ReturnType<typeof montos<DiaCaja>>;
type FilaSesion = ReturnType<typeof montos<SesionCaja>> & {
  observacionesTexto: string;
  cuadreTexto: string;
};

const CUADRES: OpcionFiltro[] = [
  { valor: 'Abierto', texto: 'Abierto' },
  { valor: 'Cerrado', texto: 'Cerrado' },
];

interface FilaFactura {
  clave: string;
  tipo: string;
  ref: string;
  fecha: string;
  metodo: string;
  total: number;
}

const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const haceDias = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Punto de venta › Aperturas y cierres (reemplaza integrospos/backend/cierres/cierres.php): una
 * fila por cajero y día con sus cajas, ventas por medio de pago, entradas, salidas, notas crédito,
 * total de la caja y diferencia con lo contado; debajo, las sesiones del día elegido, y con clic o
 * Enter en una sesión, un panel con su cuadre de caja (cuadre-caja.ts) y su informe de cierre.
 * Permiso integrospos «Aperturas/cierres».
 *
 * Teclas: Q consultar el rango; en las grillas, las de toda grilla (F filtrar, C columnas, T vista,
 * R recargar, E/L exportar); Esc cierra el panel.
 */
@Component({
  selector: 'erp-aperturas-cierres',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    CuadreCaja,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="barra" (ngSubmit)="cargar()">
      <mat-form-field class="fecha">
        <mat-label>Desde</mat-label>
        <input matInput type="date" name="desde" [(ngModel)]="desde" required />
      </mat-form-field>
      <mat-form-field class="fecha">
        <mat-label>Hasta</mat-label>
        <input matInput type="date" name="hasta" [(ngModel)]="hasta" required />
      </mat-form-field>
      <button mat-flat-button type="submit" erpAtajo="Q" [disabled]="ocupado()">
        <mat-icon>search</mat-icon> Consultar
      </button>
      @if (datos(); as d) {
        <button
          mat-stroked-button
          type="button"
          erpAtajo="I"
          [disabled]="ocupado() || filasDias().length === 0"
          (click)="informeRango('comprimido')"
          [title]="tituloInforme(d)"
        >
          <mat-icon>picture_as_pdf</mat-icon> Informe de cierres
        </button>
        <button
          mat-stroked-button
          type="button"
          erpAtajo="O"
          [disabled]="ocupado() || filasDias().length === 0"
          (click)="informeRango('detallado')"
          [title]="tituloInforme(d)"
        >
          <mat-icon>picture_as_pdf</mat-icon> Informe detallado
        </button>
      }
      <span class="espacio"></span>
      @if (datos(); as d) {
        <span class="total">Ventas del rango: <strong>{{ pesos(d.totalVentas) }}</strong></span>
      }
    </form>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <p class="ayuda">
      Total caja = base + ventas (por medio de pago) + entradas − salidas − notas crédito. Clic o
      Enter en un día para ver sus sesiones; en una sesión, su cuadre y su informe de cierre.
    </p>

    <div class="contenedor-grilla dias">
      <ejs-grid
        erpVistaGrilla="pos-aperturas-dias"
        #vistaDias="vistaGrilla"
        aria-label="Cajas por cajero y día (Enter muestra sus sesiones)"
        [dataSource]="filasDias()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        [allowTextWrap]="true"
        gridLines="Both"
        [enableHover]="true"
        [urlFila]="sinVentana"
        (clicFila)="elegirDia($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaDias"
            [filtrosActivos]="filtrosDias.filtros().size"
            [exportable]="true"
            [ocupado]="ocupado()"
            (excel)="vistaDias.exportar('excel', filasDias(), 'aperturas-cierres')"
            (csv)="vistaDias.exportar('csv', filasDias(), 'aperturas-cierres')"
            (recargar)="cargar()"
            (quitarFiltros)="filtrosDias.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="clave" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
          <e-column field="fecha" headerText="Día" [width]="105">
            <ng-template #filterTemplate><erp-filtro-columna campo="fecha" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="usuario" headerText="Cajero" [width]="170">
            <ng-template #filterTemplate><erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="sucursales" headerText="Sucursal" [width]="130" [visible]="haySucursales()">
            <ng-template #filterTemplate><erp-filtro-columna campo="sucursales" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="almacenes" headerText="Almacén" [width]="130">
            <ng-template #filterTemplate><erp-filtro-columna campo="almacenes" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="refsLocales" headerText="Cajas" [width]="190" [visible]="false">
            <ng-template #filterTemplate><erp-filtro-columna campo="refsLocales" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="sesiones" headerText="Sesiones" [width]="90" textAlign="Right" type="number">
            <ng-template #filterTemplate><erp-filtro-columna campo="sesiones" tipo="numero" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          @for (c of MONTOS; track c.campo) {
            <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" textAlign="Right" type="number" [visible]="c.visible">
              <ng-template #template let-f>
                <span [class.negativo]="c.campo === 'diferencia' && f.diferencia < 0">{{ pesos(f[c.campo]) }}</span>
              </ng-template>
              <ng-template #filterTemplate><erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtrosDias" /></ng-template>
            </e-column>
          }
          <e-column field="mediosTexto" headerText="Medios de pago" [width]="230">
            <ng-template #filterTemplate><erp-filtro-columna campo="mediosTexto" tipo="texto" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" [width]="100">
            <ng-template #filterTemplate><erp-filtro-columna campo="estadoTexto" tipo="lista" [opciones]="ESTADOS" [filtros]="filtrosDias" /></ng-template>
          </e-column>
          <e-column field="syncPendientes" headerText="Errores sync" [width]="105" textAlign="Right" type="number">
            <ng-template #template let-f>
              <span [class.negativo]="f.syncPendientes > 0">{{ f.syncPendientes }}</span>
            </ng-template>
            <ng-template #filterTemplate><erp-filtro-columna campo="syncPendientes" tipo="numero" [filtros]="filtrosDias" /></ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (dia(); as d) {
      <div class="titulo-dia">
        <h3>Sesiones de {{ d.usuario }} el {{ d.fecha }}</h3>
        <a mat-stroked-button erpAtajo="D" target="_blank" rel="noopener" [href]="urlPdfDia(d, 'detallado')">
          <mat-icon>picture_as_pdf</mat-icon> PDF del día (una hoja por sesión)
        </a>
        <a mat-stroked-button erpAtajo="U" target="_blank" rel="noopener" [href]="urlPdfDia(d, 'agrupado')">
          <mat-icon>picture_as_pdf</mat-icon> PDF del día (agrupado)
        </a>
      </div>
      <div class="contenedor-grilla sesiones">
        <ejs-grid
          erpVistaGrilla="pos-aperturas-sesiones"
          #vistaSesiones="vistaGrilla"
          aria-label="Sesiones de caja del día (Enter abre el informe de cierre)"
          [dataSource]="filasSesiones()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          [allowTextWrap]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="abrirInforme($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaSesiones"
              [filtrosActivos]="filtrosSesiones.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="vistaSesiones.exportar('excel', filasSesiones(), 'sesiones-caja')"
              (csv)="vistaSesiones.exportar('csv', filasSesiones(), 'sesiones-caja')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosSesiones.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
            <e-column field="refLocal" headerText="Caja" [width]="190">
              <ng-template #filterTemplate><erp-filtro-columna campo="refLocal" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="turno" headerText="Turno" [width]="110" [visible]="false">
              <ng-template #filterTemplate><erp-filtro-columna campo="turno" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="fechaApertura" headerText="Apertura" [width]="150">
              <ng-template #filterTemplate><erp-filtro-columna campo="fechaApertura" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="dispositivoApertura" headerText="Equipo apertura" [width]="140">
              <ng-template #filterTemplate><erp-filtro-columna campo="dispositivoApertura" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="fechaCierre" headerText="Cierre" [width]="150">
              <ng-template #filterTemplate><erp-filtro-columna campo="fechaCierre" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="dispositivoCierre" headerText="Equipo cierre" [width]="140">
              <ng-template #filterTemplate><erp-filtro-columna campo="dispositivoCierre" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            @for (c of MONTOS; track c.campo) {
              <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" textAlign="Right" type="number" [visible]="c.visible">
                <ng-template #template let-f>
                  <span [class.negativo]="c.campo === 'diferencia' && f.diferencia < 0">{{ pesos(f[c.campo]) }}</span>
                </ng-template>
                <ng-template #filterTemplate><erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtrosSesiones" /></ng-template>
              </e-column>
            }
            <e-column field="mediosTexto" headerText="Medios de pago" [width]="230">
              <ng-template #filterTemplate><erp-filtro-columna campo="mediosTexto" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" [width]="100">
              <ng-template #filterTemplate><erp-filtro-columna campo="estadoTexto" tipo="lista" [opciones]="ESTADOS" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="cuadreTexto" headerText="Cuadre" [width]="100">
              <ng-template #template let-f>
                <span class="cuadre"><mat-icon>{{ f.cuadreCerrado ? 'lock' : 'lock_open' }}</mat-icon> {{ f.cuadreTexto }}</span>
              </ng-template>
              <ng-template #filterTemplate><erp-filtro-columna campo="cuadreTexto" tipo="lista" [opciones]="CUADRES" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
            <e-column field="observacionesTexto" headerText="Observaciones" [width]="280">
              <ng-template #filterTemplate><erp-filtro-columna campo="observacionesTexto" tipo="texto" [filtros]="filtrosSesiones" /></ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    }

    @if (informe(); as i) {
      <erp-panel-lateral
        [titulo]="'Cierre de caja · ' + i.usuario"
        [subtitulo]="i.fmtFechaAp + ' → ' + (i.fmtFechaCi || 'abierta')"
        (cerrar)="cerrarPanel()"
      >
        <a
          class="pdf-cierre"
          mat-stroked-button
          erpAtajo="P"
          target="_blank"
          rel="noopener"
          [href]="'/api/web/pos/aperturas/' + i.rowid + '/pdf'"
        >
          <mat-icon>picture_as_pdf</mat-icon> PDF del cierre
        </a>
        @if (sesionPanel(); as s) {
          <erp-cuadre-caja [sesion]="s" [informe]="i" (cambio)="cargar()" />
        }
        <h4>Informe de cierre</h4>
        <dl class="datos">
          <dt>Almacén</dt><dd>{{ i.almacen ?? '—' }}</dd>
          <dt>Turno</dt><dd>{{ i.turno ?? '—' }}</dd>
          <dt>Equipos</dt><dd>{{ i.device_ape || '—' }} / {{ i.device_cierre || '—' }}</dd>
          <dt>Base</dt><dd class="derecha">{{ pesos(i.base) }}</dd>
          <dt>Ventas POS</dt><dd class="derecha">{{ pesos(i.totalPos) }}</dd>
          <dt>Ventas electrónicas</dt><dd class="derecha">{{ pesos(i.totalElec) }}</dd>
          @if (i.totalBorrador) {
            <dt>Precuentas</dt><dd class="derecha">{{ pesos(i.totalBorrador) }}</dd>
          }
          <dt>Devoluciones</dt><dd class="derecha">{{ pesos(i.totalDev) }}</dd>
          <dt>Entradas</dt><dd class="derecha">{{ pesos(i.mEntradas) }}</dd>
          <dt>Salidas</dt><dd class="derecha">{{ pesos(i.mSalidas) }}</dd>
          <dt>Total ventas</dt><dd class="derecha"><strong>{{ pesos(i.totalVentas) }}</strong></dd>
          <dt>Contado por el cajero</dt>
          <dd class="derecha">{{ i.monto_contado_cajero === null ? '—' : pesos(i.monto_contado_cajero) }}</dd>
        </dl>
        <h4>Medios de pago</h4>
        <dl class="datos">
          @for (m of i.metodos; track m[0]) {
            <dt>{{ m[0] }}</dt><dd class="derecha">{{ pesos(m[1]) }}</dd>
          } @empty {
            <dt>Sin ventas</dt><dd></dd>
          }
        </dl>
        <h4>Facturas, devoluciones y movimientos</h4>
        <div class="grilla-panel">
          <ejs-grid
            erpVistaGrilla="pos-aperturas-informe"
            #vistaInforme="vistaGrilla"
            aria-label="Documentos de la sesión"
            [dataSource]="filasInforme()"
            locale="es"
            height="100%"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [showColumnChooser]="true"
            gridLines="Both"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaInforme"
                [filtrosActivos]="filtrosInforme.filtros().size"
                [exportable]="true"
                (excel)="vistaInforme.exportar('excel', filasInforme(), 'cierre-' + i.rowid)"
                (csv)="vistaInforme.exportar('csv', filasInforme(), 'cierre-' + i.rowid)"
                (quitarFiltros)="filtrosInforme.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="clave" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
              <e-column field="tipo" headerText="Tipo" [width]="120">
                <ng-template #filterTemplate><erp-filtro-columna campo="tipo" tipo="lista" [opciones]="TIPOS_DOC" [filtros]="filtrosInforme" /></ng-template>
              </e-column>
              <e-column field="ref" headerText="Documento" [width]="150">
                <ng-template #filterTemplate><erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosInforme" /></ng-template>
              </e-column>
              <e-column field="fecha" headerText="Fecha" [width]="110">
                <ng-template #filterTemplate><erp-filtro-columna campo="fecha" tipo="texto" [filtros]="filtrosInforme" /></ng-template>
              </e-column>
              <e-column field="metodo" headerText="Medio" [width]="140">
                <ng-template #filterTemplate><erp-filtro-columna campo="metodo" tipo="texto" [filtros]="filtrosInforme" /></ng-template>
              </e-column>
              <e-column field="total" headerText="Valor" [width]="130" textAlign="Right" type="number">
                <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                <ng-template #filterTemplate><erp-filtro-columna campo="total" tipo="numero" [filtros]="filtrosInforme" /></ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <p class="teclas">Esc cerrar</p>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .barra {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .fecha {
      width: 11rem;
    }
    .titulo-dia {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .titulo-dia h3 {
      margin-right: auto;
    }
    .pdf-cierre {
      align-self: flex-start;
      margin-bottom: 0.5rem;
    }
    .espacio {
      flex: 1;
    }
    .ayuda,
    .teclas {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .contenedor-grilla.dias {
      height: calc(100vh - 24rem);
      min-height: 18rem;
    }
    .contenedor-grilla.sesiones {
      height: 18rem;
    }
    .grilla-panel {
      height: 22rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    h3,
    h4 {
      margin: 0.75rem 0 0.25rem;
      font-size: 0.95rem;
    }
    .datos {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.15rem 1rem;
      margin: 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .derecha {
      text-align: right;
    }
    .cuadre {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
    }
    .cuadre mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
  `,
})
export class AperturasCierres implements OnInit {
  private readonly api = inject(PosApi);

  protected readonly ESTADOS = ESTADOS;
  protected readonly CUADRES = CUADRES;
  protected readonly TIPOS_DOC: OpcionFiltro[] = [
    'Factura POS',
    'Electrónica',
    'Precuenta',
    'Devolución',
    'Entrada',
    'Salida',
  ].map((t) => ({ valor: t, texto: t }));
  protected readonly MONTOS = [
    { campo: 'base', etiqueta: 'Base', ancho: 120, visible: true },
    { campo: 'ventas', etiqueta: 'Ventas', ancho: 140, visible: true },
    { campo: 'entradas', etiqueta: 'Entradas', ancho: 120, visible: false },
    { campo: 'salidas', etiqueta: 'Salidas', ancho: 120, visible: false },
    { campo: 'notasCredito', etiqueta: 'Notas crédito', ancho: 130, visible: false },
    { campo: 'totalCaja', etiqueta: 'Total caja', ancho: 140, visible: true },
    { campo: 'contadoCajero', etiqueta: 'Contado', ancho: 130, visible: true },
    { campo: 'diferencia', etiqueta: 'Diferencia', ancho: 130, visible: true },
  ];
  protected readonly pesos = (v: number | string | null | undefined) =>
    v === null || v === undefined || v === ''
      ? ''
      : `$ ${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;
  protected readonly sinVentana = (): string | null => null;

  /** PDF de las sesiones del cajero en el día (downloadPdfFilaAgrupadoDB de integros). */
  protected urlPdfDia(d: DiaCaja, modo: 'agrupado' | 'detallado'): string {
    const q = new URLSearchParams({ usuario: String(d.idUsuario), dia: d.fecha, modo });
    return `/api/web/pos/aperturas/pdf-dia?${q.toString()}`;
  }

  protected tituloInforme(d: ListaAperturas): string {
    return `Resumen general de ventas del ${d.desde} al ${d.hasta} y, por cajero y día (comprimido) o por sesión (detallado), sus cierres. Con filtros en la tabla, solo las cajas que muestra.`;
  }

  /**
   * Informe de cierres del rango consultado (downloadPdf de integros): las sesiones de los días
   * que muestra la tabla (con sus filtros). La pestaña se abre antes de pedirlo para que el
   * navegador no la bloquee.
   */
  protected async informeRango(modo: 'comprimido' | 'detallado'): Promise<void> {
    const d = this.datos();
    if (!d) return;
    const ventana = window.open('', '_blank');
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const ids =
        this.filtrosDias.filtros().size > 0
          ? this.filasDias().flatMap((f) => f.idsSesiones)
          : undefined;
      const pdf = await this.api.informeCierres({ desde: d.desde, hasta: d.hasta, modo, ids });
      const url = URL.createObjectURL(pdf);
      if (ventana) ventana.location.href = url;
      else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      ventana?.close();
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected desde = haceDias(30);
  protected hasta = hoyLocal();
  protected readonly datos = signal<ListaAperturas | null>(null);
  protected readonly dia = signal<FilaDia | null>(null);
  protected readonly informe = signal<InformeCaja | null>(null);
  /** Sesión del panel, como viene de la lista (se actualiza al recargar). */
  private readonly idPanel = signal<number | null>(null);
  protected readonly sesionPanel = computed(() => {
    const id = this.idPanel();
    return id === null ? null : (this.datos()?.sesiones.find((s) => s.id === id) ?? null);
  });
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly filtrosDias = new FiltrosGrilla();
  protected readonly filtrosSesiones = new FiltrosGrilla();
  protected readonly filtrosInforme = new FiltrosGrilla();

  protected readonly haySucursales = computed(() =>
    (this.datos()?.dias ?? []).some((d) => d.sucursales !== ''),
  );
  protected readonly filasDias = computed<FilaDia[]>(() =>
    (this.datos()?.dias ?? [])
      .map((d) => montos(d))
      .filter((d) => this.filtrosDias.cumple(d as unknown as Record<string, unknown>)),
  );
  protected readonly filasSesiones = computed<FilaSesion[]>(() => {
    const d = this.dia();
    if (!d) return [];
    const ids = new Set(d.idsSesiones);
    return (this.datos()?.sesiones ?? [])
      .filter((s) => ids.has(s.id))
      .map((s) => ({
        ...montos(s),
        observacionesTexto: s.observaciones
          .map((o) => `${o.fecha} ${o.dispositivo ? `[${o.dispositivo}] ` : ''}${o.texto}`)
          .join(' | '),
        cuadreTexto: s.cuadreCerrado ? 'Cerrado' : 'Abierto',
      }))
      .filter((s) => this.filtrosSesiones.cumple(s as unknown as Record<string, unknown>));
  });
  protected readonly filasInforme = computed<FilaFactura[]>(() => {
    const i = this.informe();
    if (!i) return [];
    const filas: FilaFactura[] = [];
    const agregar = (tipo: string, lista: InformeCaja['facturasPos']) =>
      lista.forEach((f, n) =>
        filas.push({
          clave: `${tipo}-${n}`,
          tipo,
          ref: f.ref,
          fecha: f.fecha_fmt ?? '',
          metodo: f.metodo,
          total: f.total_ttc,
        }),
      );
    agregar('Factura POS', i.facturasPos);
    agregar('Electrónica', i.facturasElec);
    agregar('Precuenta', i.facturasBorrador);
    agregar('Devolución', i.devoluciones);
    i.entradasSalidas.forEach((m, n) =>
      filas.push({
        clave: `es-${n}`,
        tipo: m.tipo === 1 ? 'Entrada' : 'Salida',
        ref: m.descripcion,
        fecha: m.fecha_fmt ?? '',
        metodo: m.metodo_nombre,
        total: m.monto,
      }),
    );
    return filas.filter((f) => this.filtrosInforme.cumple(f as unknown as Record<string, unknown>));
  });

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const d = await this.api.aperturas(this.desde, this.hasta);
      this.datos.set(d);
      const elegido = this.dia();
      this.dia.set(
        elegido ? (this.filasDias().find((x) => x.clave === elegido.clave) ?? null) : null,
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cerrarPanel(): void {
    this.informe.set(null);
    this.idPanel.set(null);
  }

  protected elegirDia(e: RecordClickEventArgs): void {
    const d = e.rowData as FilaDia | undefined;
    if (d) this.dia.set(d);
  }

  protected async abrirInforme(e: RecordClickEventArgs): Promise<void> {
    const s = e.rowData as FilaSesion | undefined;
    if (!s) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.informe.set(await this.api.informe(s.id));
      this.idPanel.set(s.id);
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }
}
