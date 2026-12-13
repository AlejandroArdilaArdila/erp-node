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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { AjusteRetencion, puedeAjustar } from './ajuste-retencion';
import { CargueCertificados } from './cargue-certificados';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { CertificadoRetencion, type SugerenciaCertificado } from './certificado-retencion';
import { ConsolidacionRetenciones } from './consolidacion-retenciones';
import { pesosLibro } from './contabilidad-api';
import { SolicitudCertificados } from './solicitud-certificados';
import { TarjetasRetenciones } from './tarjetas-retenciones';
import {
  type Agrupar,
  type Certificado,
  ESTADOS_CONCILIACION,
  ESTADOS_MANUALES,
  type FilaConciliacion,
  type MovimientoRetencion,
  RetencionesApi,
  ConsolidacionRetencionesApi,
  RetencionesGestionApi,
  type SolicitudCertificados as Solicitud,
  TIPOS_RETENCION,
} from './retenciones-api';

/** Fila de la grilla: los montos como número para ordenar y filtrar. */
type FilaVista = Omit<
  FilaConciliacion,
  'registrado' | 'certificado' | 'diferencia' | 'consolidado' | 'disponible'
> & {
  registrado: number;
  certificado: number;
  diferencia: number;
  consolidado: number;
  disponible: number;
  original: FilaConciliacion;
};
type CertVista = Omit<Certificado, 'base' | 'valor'> & {
  base: number;
  valor: number;
  original: Certificado;
};
type MovVista = Omit<MovimientoRetencion, 'base' | 'valor'> & {
  base: number;
  valor: number;
  original: MovimientoRetencion;
};
type CertFilaVista = CertVista & { periodo: string };
type SolicitudVista = Omit<Solicitud, 'total'> & {
  total: number;
  estadoTexto: string;
  original: Solicitud;
};

type Panel =
  | { modo: 'fila'; fila: FilaConciliacion }
  | {
      modo: 'certificado';
      certificado: Certificado | null;
      sugerencia: SugerenciaCertificado | null;
      volver: FilaConciliacion | null;
    }
  | { modo: 'ajuste'; fila: FilaConciliacion }
  | { modo: 'excel' }
  | { modo: 'solicitud' };

/** Último día del periodo de la fila (para sugerir el certificado). */
function rangoPeriodo(periodo: string, anio: number): { desde: string; hasta: string } {
  const b = /^(\d{4})-([BC])(\d)$/.exec(periodo);
  if (b) {
    const meses = b[2] === 'B' ? 2 : 4;
    const ini = (Number(b[3]) - 1) * meses + 1;
    const fin = ini + meses - 1;
    const ultimo = new Date(Date.UTC(Number(b[1]), fin, 0)).getUTCDate();
    const m = (x: number) => String(x).padStart(2, '0');
    return { desde: `${b[1]}-${m(ini)}-01`, hasta: `${b[1]}-${m(fin)}-${ultimo}` };
  }
  const a = /^\d{4}$/.test(periodo) ? periodo : String(anio - 1);
  return { desde: `${a}-01-01`, hasta: `${a}-12-31` };
}

/**
 * Retenciones que me practicaron (reemplaza la conciliación y los certificados de
 * retencionesRecibidas.php de integros): lo registrado en la contabilidad contra los certificados
 * de los agentes retenedores, por agente, tipo, municipio y periodo. La pestaña Consolidar descuenta
 * las retenciones en una declaración (`ConsolidacionRetenciones`). Desde el panel de una fila con
 * diferencia se genera la nota de ajuste (J, `AjusteRetencion`) y desde la barra se cargan
 * certificados de un Excel o CSV (X, `CargueCertificados`) o se piden por correo a los agentes (S,
 * `SolicitudCertificados`; la pestaña Solicitudes es el historial). Con las retenciones de tarjetas
 * encendidas (configuración de la consolidación), la pestaña Tarjetas carga las liquidaciones de las
 * redes (`TarjetasRetenciones`).
 *
 * El panel de una fila muestra sus movimientos contables y sus certificados en dos grillas
 * (`retenciones-detalle-movimientos`, `retenciones-detalle-certificados`) con las teclas de toda
 * grilla (F filtrar, G ir a la grilla, C columnas, T vista; en el panel gana G «Guardar estado»).
 * Clic o Enter en un certificado lo abre para editarlo.
 */
@Component({
  selector: 'erp-retenciones-recibidas',
  imports: [
    AjusteRetencion,
    Atajo,
    BarraGrilla,
    CargueCertificados,
    CertificadoRetencion,
    ClicFila,
    ConsolidacionRetenciones,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTabsModule,
    PanelLateral,
    SolicitudCertificados,
    TarjetasRetenciones,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Las pestañas Consolidar y Tarjetas tienen su propia barra (y sus letras). -->
    @if (pestana() !== 2 && pestana() !== indiceTarjetas) {
      <div class="barra">
        <mat-form-field class="corto" subscriptSizing="dynamic">
          <mat-label>Año</mat-label>
          <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event); cargar()">
            @for (a of anios(); track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Tipo</mat-label>
          <mat-select erpAtajo="T" [ngModel]="tipo()" (ngModelChange)="tipo.set($event); cargar()">
            <mat-option value="">Todos</mat-option>
            @for (t of tipos; track t[0]) {
              <mat-option [value]="t[0]">{{ t[1] }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-button-toggle-group
          [value]="agrupar()"
          (change)="agrupar.set($event.value); cargar()"
          aria-label="Agrupar"
        >
          <mat-button-toggle value="periodo" erpAtajo="P">Por periodo</mat-button-toggle>
          <mat-button-toggle value="anio" erpAtajo="Ñ">Año completo</mat-button-toggle>
        </mat-button-toggle-group>
        <span class="espacio"></span>
        @if (puedeGestionar()) {
          @if (verSolicitudes) {
            <button mat-button erpAtajo="S" (click)="abrirSolicitud()">
              <mat-icon>forward_to_inbox</mat-icon> Pedir certificados
            </button>
          }
          <button mat-button erpAtajo="X" (click)="abrirExcel()">
            <mat-icon>upload_file</mat-icon> Cargar Excel
          </button>
          <button mat-flat-button erpAtajo="N" (click)="nuevoCertificado(null)">
            <mat-icon>note_add</mat-icon> Registrar certificado
          </button>
        }
      </div>

      <div class="resumen">
        @for (t of tarjetas(); track t.titulo) {
          <button
            type="button"
            class="tarjeta"
            [class.activa]="t.estado !== '' && t.estado === filtroEstado()"
            [disabled]="t.estado === ''"
            (click)="alternarEstado(t.estado)"
          >
            <span>{{ t.titulo }}</span>
            <b class="num">{{ t.valor }}</b>
          </button>
        }
        <span class="tenue periodicidad"
          >Periodos: IVA {{ periodicidad().iva }}, ICA {{ periodicidad().ica }}, renta anual.</span
        >
      </div>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (aviso(); as a) {
      <div class="aviso" role="status">
        <mat-icon>check_circle</mat-icon> {{ a }}
        <span class="espacio"></span>
        <button mat-icon-button aria-label="Cerrar el aviso" (click)="aviso.set(null)">
          <mat-icon>close</mat-icon>
        </button>
      </div>
    }

    <mat-tab-group
      animationDuration="0ms"
      mat-stretch-tabs="false"
      class="pestanas"
      [selectedIndex]="pestana()"
      (selectedIndexChange)="pestana.set($event)"
    >
      <mat-tab label="Conciliación">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargando()">
            <ejs-grid
              erpVistaGrilla="retenciones-conciliacion"
              #vista="vistaGrilla"
              [dataSource]="filasVista()"
              locale="es"
              height="100%"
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
              (recordClick)="abrirFila($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vista"
                  [filtrosActivos]="filtros.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportar(vista, 'excel')"
                  (csv)="exportar(vista, 'csv')"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtros.limpiar(); filtroEstado.set('')"
                />
              </ng-template>
              <e-columns>
                <e-column field="tercero" headerText="Agente retenedor" width="230">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="nit" headerText="NIT" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="120">
                  <ng-template #template let-f>{{ textoTipo(f.tipo) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="tipo"
                      tipo="lista"
                      [filtros]="filtros"
                      [opciones]="opcionesTipo"
                    />
                  </ng-template>
                </e-column>
                <e-column field="municipio" headerText="Municipio" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="municipio" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="periodoTexto" headerText="Periodo" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                @for (c of columnasMonto; track c[0]) {
                  <e-column [field]="c[0]" [headerText]="c[1]" width="130" textAlign="Right">
                    <ng-template #template let-f>{{ pesos(f[c[0]]) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna [campo]="c[0]" tipo="numero" [filtros]="filtros" />
                    </ng-template>
                  </e-column>
                }
                <e-column field="estado" headerText="Estado" width="190">
                  <ng-template #template let-f>
                    <span class="estado" [class]="'estado e-' + f.estado" [title]="f.nota">{{
                      textoEstado(f.estado)
                    }}</span>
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
                <e-column field="solicitado" headerText="Certificado pedido" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="solicitado" tipo="fecha" [filtros]="filtros" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </ng-template>
      </mat-tab>
      <mat-tab label="Certificados recibidos">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargando()">
            <ejs-grid
              erpVistaGrilla="retenciones-certificados"
              #vistaC="vistaGrilla"
              [dataSource]="certificadosVista()"
              locale="es"
              height="100%"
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
              (recordClick)="abrirCertificado($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaC"
                  [filtrosActivos]="filtrosC.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportarCert(vistaC, 'excel')"
                  (csv)="exportarCert(vistaC, 'csv')"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtrosC.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="tercero" headerText="Agente retenedor" width="230">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="nit" headerText="NIT" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="120">
                  <ng-template #template let-f>{{ textoTipo(f.tipo) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="tipo"
                      tipo="lista"
                      [filtros]="filtrosC"
                      [opciones]="opcionesTipo"
                    />
                  </ng-template>
                </e-column>
                <e-column field="municipio" headerText="Municipio" width="150">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="municipio" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="fechaDesde" headerText="Desde" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaDesde" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="fechaHasta" headerText="Hasta" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaHasta" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="base" headerText="Base" width="130" textAlign="Right">
                  <ng-template #template let-f>{{ pesos(f.base) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="valor" headerText="Valor retenido" width="130" textAlign="Right">
                  <ng-template #template let-f>{{ pesos(f.valor) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="numero" headerText="Número" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="numero" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="fechaRecibido" headerText="Recibido" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaRecibido" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column
                  field="archivo"
                  headerText="Soporte"
                  width="90"
                  textAlign="Center"
                  [allowFiltering]="false"
                >
                  <ng-template #template let-f>
                    @if (f.archivo) {
                      <mat-icon class="clip" [title]="f.archivo">attach_file</mat-icon>
                    }
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </ng-template>
      </mat-tab>
      <mat-tab label="Consolidar">
        <ng-template matTabContent>
          <erp-consolidacion-retenciones
            class="consolidacion"
            [aniosDisponibles]="anios()"
            (configCambiada)="verTarjetas.set($event.tarjetas)"
          />
        </ng-template>
      </mat-tab>
      @if (verSolicitudes) {
        <mat-tab label="Solicitudes">
          <ng-template matTabContent>
            <div class="contenedor-grilla" [class.cargando]="cargando()">
              <ejs-grid
                erpVistaGrilla="retenciones-solicitudes"
                #vistaS="vistaGrilla"
                [dataSource]="solicitudesVista()"
                locale="es"
                height="100%"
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
                    [vista]="vistaS"
                    [filtrosActivos]="filtrosS.filtros().size"
                    [exportable]="true"
                    [ocupado]="cargando()"
                    (excel)="exportarSolicitudes(vistaS, 'excel')"
                    (csv)="exportarSolicitudes(vistaS, 'csv')"
                    (recargar)="cargar()"
                    (quitarFiltros)="filtrosS.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="fecha" headerText="Fecha" width="150">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="tercero" headerText="Agente retenedor" width="220">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="nit" headerText="NIT" width="120">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="email" headerText="Correo" width="220">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="email" tipo="texto" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="filas" headerText="Retenciones" width="110" textAlign="Right">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="filas" tipo="numero" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="total"
                    headerText="Valor registrado"
                    width="140"
                    textAlign="Right"
                  >
                    <ng-template #template let-s>{{ pesos(s.original.total) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="total" tipo="numero" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="estadoTexto" headerText="Estado" width="110">
                    <ng-template #template let-s>
                      <span class="estado" [class.e-diferencia]="s.estado === 'error'">{{
                        s.estadoTexto
                      }}</span>
                    </ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="estadoTexto"
                        tipo="lista"
                        [filtros]="filtrosS"
                        [opciones]="opcionesSolicitud"
                      />
                    </ng-template>
                  </e-column>
                  <e-column field="error" headerText="Motivo del error" width="220">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="error" tipo="texto" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                  <e-column field="usuario" headerText="Usuario" width="140">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosS" />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            </div>
          </ng-template>
        </mat-tab>
      }
      @if (verTarjetas()) {
        <mat-tab label="Tarjetas">
          <ng-template matTabContent>
            <erp-tarjetas-retenciones class="consolidacion" [aniosDisponibles]="anios()" />
          </ng-template>
        </mat-tab>
      }
    </mat-tab-group>

    @if (panel(); as p) {
      <erp-panel-lateral
        [titulo]="tituloPanel()"
        [subtitulo]="subtituloPanel()"
        (cerrar)="cerrarPanel()"
      >
        @if (p.modo === 'fila') {
          @if (errorPanel(); as e) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
          }
          <div class="cifras">
            <div>
              <span>Periodo</span><b>{{ p.fila.periodoTexto }}</b>
            </div>
            <div>
              <span>Tipo</span><b>{{ textoTipo(p.fila.tipo) }}</b>
            </div>
            @if (p.fila.municipio) {
              <div>
                <span>Municipio</span><b>{{ p.fila.municipio }}</b>
              </div>
            }
            <div>
              <span>Registrado</span><b class="num">{{ pesos(p.fila.registrado) }}</b>
            </div>
            <div>
              <span>Certificado</span><b class="num">{{ pesos(p.fila.certificado) }}</b>
            </div>
            <div>
              <span>Diferencia</span><b class="num">{{ pesos(p.fila.diferencia) }}</b>
            </div>
            <div>
              <span>Consolidado</span><b class="num">{{ pesos(p.fila.consolidado) }}</b>
            </div>
            <div>
              <span>Estado</span
              ><b
                ><span class="estado" [class]="'estado e-' + p.fila.estado">{{
                  textoEstado(p.fila.estado)
                }}</span></b
              >
            </div>
          </div>

          @if (puedeGestionar()) {
            <div class="acciones">
              <button mat-flat-button erpAtajo="N" (click)="nuevoCertificado(p.fila)">
                <mat-icon>note_add</mat-icon> Registrar certificado
              </button>
              @if (ajustable(p.fila)) {
                <button mat-stroked-button erpAtajo="J" (click)="abrirAjuste(p.fila)">
                  <mat-icon>balance</mat-icon> Ajustar diferencia
                </button>
              }
            </div>
            @if (p.fila.estadoAuto !== 'conciliada' && p.fila.idTercero > 0) {
              <section class="bloque-estado">
                <h3>Estado manual</h3>
                @if (p.fila.marcable) {
                  <div class="fila-estado">
                    <mat-form-field subscriptSizing="dynamic">
                      <mat-label>Estado</mat-label>
                      <mat-select erpAtajo="E" [(ngModel)]="estadoManual">
                        <mat-option value=""
                          >Automático ({{ textoEstado(p.fila.estadoAuto) }})</mat-option
                        >
                        @for (e of estadosManuales; track e) {
                          <mat-option [value]="e">{{ textoEstado(e) }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <mat-form-field class="nota" subscriptSizing="dynamic">
                      <mat-label>Nota</mat-label>
                      <input matInput erpAtajo="O" maxlength="5000" [(ngModel)]="notaEstado" />
                    </mat-form-field>
                    <button
                      mat-stroked-button
                      erpAtajo="G"
                      [disabled]="ocupado()"
                      (click)="guardarEstado(p.fila)"
                    >
                      <mat-icon>flag</mat-icon> Guardar estado
                    </button>
                  </div>
                } @else {
                  <p class="tenue">
                    Esta fila agrupa varios periodos: marque el estado en la vista por periodo.
                  </p>
                }
              </section>
            }
          }

          <h3>Movimientos contables</h3>
          @if (movimientos().length === 0) {
            <p class="tenue">Sin movimientos en la contabilidad.</p>
          } @else {
            <ejs-grid
              erpVistaGrilla="retenciones-detalle-movimientos"
              #vistaM="vistaGrilla"
              [dataSource]="movimientosVista()"
              locale="es"
              [allowPaging]="movimientos().length > 50"
              [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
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
                  (excel)="exportarMovimientos(vistaM, 'excel')"
                  (csv)="exportarMovimientos(vistaM, 'csv')"
                  (recargar)="abrir(p.fila)"
                  (quitarFiltros)="filtrosM.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="fecha" headerText="Fecha" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
                <e-column field="docRef" headerText="Documento" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="docRef" tipo="texto" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
                <e-column field="cuenta" headerText="Cuenta" width="200">
                  <ng-template #template let-m>
                    {{ m.cuenta }} <small class="tenue">{{ m.nombreCuenta }}</small>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
                <e-column field="detalle" headerText="Detalle" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
                <e-column field="base" headerText="Base" width="130" textAlign="Right">
                  <ng-template #template let-m>{{ pesos(m.original.base) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
                <e-column field="valor" headerText="Valor" width="130" textAlign="Right">
                  <ng-template #template let-m>{{ pesos(m.original.valor) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosM" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }

          <h3>Certificados</h3>
          @if (certificadosFila().length === 0) {
            <p class="tenue">Sin certificados para esta fila.</p>
          } @else {
            <ejs-grid
              class="clicable"
              erpVistaGrilla="retenciones-detalle-certificados"
              #vistaCF="vistaGrilla"
              [dataSource]="certificadosFilaVista()"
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
              (clicFila)="editarDesdeGrilla($event, p.fila)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaCF"
                  [filtrosActivos]="filtrosCF.filtros().size"
                  [exportable]="true"
                  (excel)="exportarCertFila(vistaCF, 'excel')"
                  (csv)="exportarCertFila(vistaCF, 'csv')"
                  (recargar)="abrir(p.fila)"
                  (quitarFiltros)="filtrosCF.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="periodo" headerText="Periodo" width="190">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="periodo" tipo="texto" [filtros]="filtrosCF" />
                  </ng-template>
                </e-column>
                <e-column field="numero" headerText="Número" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="numero" tipo="texto" [filtros]="filtrosCF" />
                  </ng-template>
                </e-column>
                <e-column field="fechaRecibido" headerText="Recibido" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaRecibido" tipo="fecha" [filtros]="filtrosCF" />
                  </ng-template>
                </e-column>
                <e-column field="base" headerText="Base" width="130" textAlign="Right">
                  <ng-template #template let-c>{{ pesos(c.original.base) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosCF" />
                  </ng-template>
                </e-column>
                <e-column field="valor" headerText="Valor" width="130" textAlign="Right">
                  <ng-template #template let-c>{{ pesos(c.original.valor) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosCF" />
                  </ng-template>
                </e-column>
                <e-column
                  field="archivo"
                  headerText="Soporte"
                  width="90"
                  textAlign="Center"
                  [allowFiltering]="false"
                >
                  <ng-template #template let-c>
                    @if (c.archivo) {
                      <mat-icon class="clip" [title]="c.archivo">attach_file</mat-icon>
                    }
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
        } @else if (p.modo === 'ajuste') {
          <erp-ajuste-retencion
            [fila]="p.fila"
            [rango]="rangoDe(p.fila)"
            [movimientos]="movimientos()"
            (guardado)="ajusteGuardado(p.fila, $event)"
            (cancelado)="abrir(p.fila)"
          />
        } @else if (p.modo === 'solicitud') {
          <erp-solicitud-certificados
            [filas]="filas()"
            [anio]="anio()"
            [agrupar]="agrupar()"
            (enviado)="solicitudEnviada($event)"
          />
        } @else if (p.modo === 'excel') {
          <erp-cargue-certificados (guardado)="certificadosCargados($event)" />
        } @else {
          @if (p.volver; as v) {
            <button mat-button erpAtajo="R" (click)="abrir(v)">
              <mat-icon>arrow_back</mat-icon> Volver a la fila
            </button>
          }
          <erp-certificado-retencion
            [certificado]="p.certificado"
            [sugerencia]="p.sugerencia"
            [editable]="puedeGestionar()"
            (guardado)="certificadoGuardado()"
            (eliminado)="certificadoGuardado()"
          />
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 9rem);
      min-height: 30rem;
    }
    .barra {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .corto {
      width: 7rem;
    }
    .espacio {
      flex: 1;
    }
    .tenue {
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
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.25rem 0.5rem 0.25rem 1rem;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .periodicidad {
      align-self: center;
      font-size: 0.85rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.15rem;
      min-width: 10rem;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .tarjeta:disabled {
      cursor: default;
    }
    .tarjeta span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta.activa {
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-primary-container);
    }
    .pestanas {
      flex: 1;
      min-height: 0;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-wrapper {
      flex: 1;
    }
    .contenedor-grilla {
      height: calc(100dvh - var(--alto-barra, 56px) - 22rem);
      min-height: 20rem;
      padding-top: 0.5rem;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ejs-grid ::ng-deep .e-row,
    ejs-grid.clicable ::ng-deep .e-row {
      cursor: pointer;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .e-conciliada,
    .e-soportada_factura,
    .e-aceptada {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .e-diferencia,
    .e-sin_certificado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .e-reclamada,
    .e-certificada_sin_registrar {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .clip {
      font-size: 1.1rem;
      height: 1.1rem;
      width: 1.1rem;
      vertical-align: middle;
    }
    .cifras {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 0.5rem 1rem;
      margin-bottom: 0.75rem;
    }
    .cifras div {
      display: flex;
      flex-direction: column;
    }
    .cifras span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones,
    .fila-estado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .nota {
      flex: 1;
      min-width: 12rem;
    }
    .bloque-estado {
      margin-top: 0.75rem;
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 1rem;
    }
    .num {
      text-align: right;
      white-space: nowrap;
    }
  `,
})
export class RetencionesRecibidas implements OnInit {
  private readonly api = inject(RetencionesApi);
  private readonly sesion = inject(SesionService);
  private readonly gestion = inject(RetencionesGestionApi);
  private readonly consolidacion = inject(ConsolidacionRetencionesApi);

  protected readonly puedeGestionar = computed(() =>
    this.sesion.tiene('integros.retencionesrecibidas.gestionar'),
  );
  protected readonly tipos = Object.entries(TIPOS_RETENCION);
  protected readonly estadosManuales = ESTADOS_MANUALES;
  protected readonly opcionesTipo: OpcionFiltro[] = this.tipos.map(([valor, texto]) => ({
    valor,
    texto,
  }));
  protected readonly opcionesEstado: OpcionFiltro[] = Object.entries(ESTADOS_CONCILIACION).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly columnasMonto: Array<[keyof FilaVista & string, string]> = [
    ['registrado', 'Registrado'],
    ['certificado', 'Certificado'],
    ['diferencia', 'Diferencia'],
    ['consolidado', 'Consolidado'],
    ['disponible', 'Por consolidar'],
  ];

  /** Solicitudes por correo (requieren sql/2026-12-07_retenciones-solicitudes.sql). */
  protected readonly verSolicitudes = true;

  /** Pestaña visible (0 conciliación, 1 certificados, 2 consolidar, 3 solicitudes). */
  protected readonly pestana = signal(0);
  /** Retenciones de tarjetas encendidas (INTEGROS_RET_TARJETAS): muestra la pestaña Tarjetas. */
  protected readonly verTarjetas = signal(false);
  protected readonly indiceTarjetas = this.verSolicitudes ? 4 : 3;
  protected readonly anios = signal<number[]>([]);
  protected readonly anio = signal(new Date().getFullYear());
  protected readonly tipo = signal('');
  protected readonly agrupar = signal<Agrupar>('periodo');
  protected readonly periodicidad = signal({ iva: 'bimestral', ica: 'bimestral' });
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Resultado de la última acción (ajuste generado, certificados cargados). */
  protected readonly aviso = signal<string | null>(null);
  protected readonly filas = signal<FilaConciliacion[]>([]);
  protected readonly certificados = signal<Certificado[]>([]);
  protected readonly filtroEstado = signal('');
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtrosC = new FiltrosGrilla();
  protected readonly solicitudes = signal<Solicitud[]>([]);
  protected readonly filtrosS = new FiltrosGrilla();
  protected readonly opcionesSolicitud: OpcionFiltro[] = ['Enviado', 'Error'].map((t) => ({
    valor: t,
    texto: t,
  }));

  protected readonly panel = signal<Panel | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly movimientos = signal<MovimientoRetencion[]>([]);
  protected readonly certificadosFila = signal<Certificado[]>([]);
  protected readonly filtrosM = new FiltrosGrilla();
  protected readonly filtrosCF = new FiltrosGrilla();
  protected estadoManual = '';
  protected notaEstado = '';

  protected readonly filasVista = computed<FilaVista[]>(() => {
    const est = this.filtroEstado();
    return this.filas()
      .filter((f) => !est || f.estado === est)
      .map((f) => ({
        ...f,
        registrado: Number(f.registrado),
        certificado: Number(f.certificado),
        diferencia: Number(f.diferencia),
        consolidado: Number(f.consolidado),
        disponible: Number(f.disponible),
        original: f,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });

  protected readonly certificadosVista = computed<CertVista[]>(() =>
    this.certificados()
      .map((c) => ({ ...c, base: Number(c.base), valor: Number(c.valor), original: c }))
      .filter((c) => this.filtrosC.cumple(c as unknown as Record<string, unknown>)),
  );

  protected readonly solicitudesVista = computed<SolicitudVista[]>(() =>
    this.solicitudes()
      .map((s) => ({
        ...s,
        total: Number(s.total),
        estadoTexto: s.estado === 'enviado' ? 'Enviado' : 'Error',
        original: s,
      }))
      .filter((s) => this.filtrosS.cumple(s as unknown as Record<string, unknown>)),
  );

  /** Movimientos contables de la fila abierta en el panel. */
  protected readonly movimientosVista = computed<MovVista[]>(() =>
    this.movimientos()
      .map((m) => ({ ...m, base: Number(m.base), valor: Number(m.valor), original: m }))
      .filter((m) => this.filtrosM.cumple(m as unknown as Record<string, unknown>)),
  );

  /** Certificados de la fila abierta en el panel. */
  protected readonly certificadosFilaVista = computed<CertFilaVista[]>(() =>
    this.certificadosFila()
      .map((c) => ({
        ...c,
        periodo: `${c.fechaDesde} a ${c.fechaHasta}`,
        base: Number(c.base),
        valor: Number(c.valor),
        original: c,
      }))
      .filter((c) => this.filtrosCF.cumple(c as unknown as Record<string, unknown>)),
  );

  /** Los certificados no tienen ventana propia: Ctrl+Enter y doble clic abren el panel. */
  protected readonly sinVentana = (): string | null => null;

  protected readonly tarjetas = computed(() => {
    const f = this.filas();
    const suma = (
      k: 'registrado' | 'certificado',
      p: (x: FilaConciliacion) => boolean = () => true,
    ) => f.filter(p).reduce((a, x) => a + Number(x[k]), 0);
    const cuenta = (e: string) => f.filter((x) => x.estado === e).length;
    return [
      { estado: '', titulo: 'Registrado', valor: pesosLibro(suma('registrado')) },
      { estado: '', titulo: 'Certificado', valor: pesosLibro(suma('certificado')) },
      { estado: 'conciliada', titulo: 'Conciliadas', valor: String(cuenta('conciliada')) },
      {
        estado: 'sin_certificado',
        titulo: 'Sin certificado',
        valor: `${cuenta('sin_certificado')} · ${pesosLibro(suma('registrado', (x) => x.estado === 'sin_certificado'))}`,
      },
      { estado: 'diferencia', titulo: 'Con diferencia', valor: String(cuenta('diferencia')) },
      {
        estado: 'certificada_sin_registrar',
        titulo: 'Certificadas sin registrar',
        valor: String(cuenta('certificada_sin_registrar')),
      },
    ];
  });

  protected readonly tituloPanel = computed(() => {
    const p = this.panel();
    if (!p) return '';
    if (p.modo === 'fila' || p.modo === 'ajuste') return p.fila.tercero;
    if (p.modo === 'excel') return 'Cargar certificados';
    if (p.modo === 'solicitud') return 'Pedir certificados';
    return p.certificado ? `${p.certificado.tercero}` : 'Nuevo certificado';
  });

  protected readonly subtituloPanel = computed(() => {
    const p = this.panel();
    if (!p) return '';
    if (p.modo === 'fila') return 'Retención que me practicaron';
    if (p.modo === 'ajuste') return `Ajuste de la retención · ${p.fila.periodoTexto}`;
    if (p.modo === 'excel') return 'Desde un archivo Excel o CSV';
    if (p.modo === 'solicitud') return `Por correo a los agentes retenedores · ${this.anio()}`;
    return 'Certificado de retención';
  });

  protected readonly pesos = pesosLibro;
  protected readonly ajustable = puedeAjustar;
  protected rangoDe(f: FilaConciliacion): { desde: string; hasta: string } {
    return rangoPeriodo(f.periodo, this.anio());
  }
  protected textoTipo(t: string): string {
    return TIPOS_RETENCION[t as keyof typeof TIPOS_RETENCION] ?? t;
  }
  protected textoEstado(e: string): string {
    return ESTADOS_CONCILIACION[e] ?? e;
  }

  async ngOnInit(): Promise<void> {
    try {
      const r = await this.api.inicio();
      this.anios.set(r.anios);
      this.periodicidad.set(r.periodicidad);
      if (r.anios.length && !r.anios.includes(this.anio())) this.anio.set(r.anios[0]!);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
    void this.consolidacion
      .config()
      .then((c) => this.verTarjetas.set(c.tarjetas))
      .catch(() => undefined);
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [filas, certs, solicitudes] = await Promise.all([
        this.api.conciliacion(this.anio(), this.agrupar(), this.tipo()),
        this.api.certificados(this.anio()),
        this.verSolicitudes ? this.gestion.solicitudes(this.anio()) : Promise.resolve([]),
      ]);
      this.filas.set(filas);
      this.certificados.set(certs);
      this.solicitudes.set(solicitudes);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected alternarEstado(e: string): void {
    this.filtroEstado.set(e === this.filtroEstado() ? '' : e);
  }

  protected abrirFila(e: RecordClickEventArgs): void {
    const f = (e.rowData as FilaVista | undefined)?.original;
    if (f) void this.abrir(f);
  }

  protected async abrir(f: FilaConciliacion): Promise<void> {
    this.panel.set({ modo: 'fila', fila: f });
    this.errorPanel.set(null);
    this.estadoManual = f.estado === f.estadoAuto ? '' : f.estado;
    this.notaEstado = f.nota;
    this.movimientos.set([]);
    this.certificadosFila.set([]);
    this.filtrosM.limpiar();
    this.filtrosCF.limpiar();
    try {
      const d = await this.api.detalle(this.anio(), this.agrupar(), f);
      this.movimientos.set(d.movimientos);
      this.certificadosFila.set(d.certificados);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  protected abrirCertificado(e: RecordClickEventArgs): void {
    const c = (e.rowData as CertVista | undefined)?.original;
    if (c) this.panel.set({ modo: 'certificado', certificado: c, sugerencia: null, volver: null });
  }

  protected editarDesdeGrilla(e: RecordClickEventArgs, volver: FilaConciliacion): void {
    const c = (e.rowData as CertFilaVista | undefined)?.original;
    if (c) this.editar(c, volver);
  }

  protected editar(c: Certificado, volver: FilaConciliacion): void {
    this.panel.set({ modo: 'certificado', certificado: c, sugerencia: null, volver });
  }

  protected nuevoCertificado(f: FilaConciliacion | null): void {
    let sugerencia: SugerenciaCertificado | null = null;
    if (f) {
      const r = rangoPeriodo(f.periodo, this.anio());
      const falta = Number(f.registrado) - Number(f.certificado);
      sugerencia = {
        idTercero: f.idTercero,
        tercero: f.tercero,
        tipo: f.tipo,
        idCiudad: f.idCiudad,
        municipio: f.idCiudad ? f.municipio : '',
        fechaDesde: r.desde,
        fechaHasta: r.hasta,
        valor: falta > 0 ? falta.toFixed(2) : '',
        base: '',
      };
    }
    this.panel.set({ modo: 'certificado', certificado: null, sugerencia, volver: f });
  }

  protected cerrarPanel(): void {
    this.panel.set(null);
  }

  /** El ajuste usa los movimientos ya cargados en el panel de la fila (para sugerir la cuenta). */
  protected abrirAjuste(f: FilaConciliacion): void {
    this.errorPanel.set(null);
    this.panel.set({ modo: 'ajuste', fila: f });
  }

  protected abrirSolicitud(): void {
    this.panel.set({ modo: 'solicitud' });
  }

  protected async solicitudEnviada(r: {
    enviados: number;
    errores: string[];
    enCola: boolean;
  }): Promise<void> {
    const errores = r.errores.length
      ? ` No se enviaron ${r.errores.length}: ${r.errores.join('; ')}.`
      : '';
    const n = `${r.enviados} correo${r.enviados === 1 ? '' : 's'}`;
    this.aviso.set(
      (r.enCola ? `${n} en la cola de envío (Envíos de correo).` : `Se enviaron ${n}.`) + errores,
    );
    this.panel.set(null);
    await this.cargar();
    this.pestana.set(3);
  }

  protected abrirExcel(): void {
    this.panel.set({ modo: 'excel' });
  }

  protected async ajusteGuardado(
    f: FilaConciliacion,
    r: { refNota: string; valor: string },
  ): Promise<void> {
    this.aviso.set(`Se generó la nota ${r.refNota} por ${pesosLibro(r.valor)}.`);
    await this.cargar();
    const fila = this.filas().find((x) => x.clave === f.clave);
    if (fila) await this.abrir(fila);
    else this.panel.set(null);
  }

  protected async certificadosCargados(n: number): Promise<void> {
    this.aviso.set(`Se guardaron ${n} certificado${n === 1 ? '' : 's'} del archivo.`);
    this.panel.set(null);
    await this.cargar();
  }

  protected async certificadoGuardado(): Promise<void> {
    const p = this.panel();
    await this.cargar();
    const volver = p?.modo === 'certificado' ? p.volver : null;
    const fila = volver ? this.filas().find((x) => x.clave === volver.clave) : null;
    if (fila) await this.abrir(fila);
    else this.panel.set(null);
  }

  protected async guardarEstado(f: FilaConciliacion): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.marcarEstado(f, this.agrupar(), this.estadoManual, this.notaEstado);
      await this.cargar();
      const fila = this.filas().find((x) => x.clave === f.clave);
      if (fila) this.panel.set({ modo: 'fila', fila });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasVista().map(({ original: _o, ...f }) => ({
        ...f,
        tipo: this.textoTipo(f.tipo),
        estado: this.textoEstado(f.estado),
      })),
      'retenciones-conciliacion',
    );
  }

  protected exportarCert(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.certificadosVista().map(({ original: _o, ...c }) => ({
        ...c,
        tipo: this.textoTipo(c.tipo),
      })),
      'retenciones-certificados',
    );
  }

  protected exportarSolicitudes(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.solicitudesVista().map(({ original: _o, estado: _e, ...s }) => s),
      'retenciones-solicitudes',
    );
  }

  protected exportarMovimientos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.movimientosVista().map(({ original: _o, ...m }) => m),
      'retenciones-movimientos',
    );
  }

  protected exportarCertFila(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.certificadosFilaVista().map(({ original: _o, ...c }) => ({
        ...c,
        tipo: this.textoTipo(c.tipo),
      })),
      'retenciones-certificados-fila',
    );
  }
}
