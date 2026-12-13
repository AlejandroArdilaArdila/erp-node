import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type DocumentoNominaElectronica, NominaElectronicaApi, type PreviaNominaElectronica } from './electronica-api';

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
const ESTADOS: OpcionFiltro[] = [
  { valor: 'Listo', texto: 'Listo' },
  { valor: 'Revisar', texto: 'Revisar' },
];
const GRUPOS: OpcionFiltro[] = [
  { valor: 'Devengado', texto: 'Devengado' },
  { valor: 'Deducción', texto: 'Deducción' },
];

/** Mes anterior al de hoy: la nómina electrónica se transmite el mes siguiente. */
function mesAnterior(): { anio: number; mes: number } {
  const h = new Date();
  return h.getMonth() === 0
    ? { anio: h.getFullYear() - 1, mes: 12 }
    : { anio: h.getFullYear(), mes: h.getMonth() };
}

interface FilaDocumento {
  fk_user: number;
  nombre: string;
  cedula: string;
  ingreso: string;
  periodo: string;
  dias: number;
  devengados: number;
  deducciones: number;
  neto: number;
  estado: string;
  avisos: string;
  documento: DocumentoNominaElectronica;
}

interface FilaConcepto {
  grupo: string;
  concepto: string;
  cantidad: string;
  valor: number;
}

const ddmmaaaa = (f: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '');
const pesos = (v: string | number) =>
  Number(v).toLocaleString('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const aFila = (d: DocumentoNominaElectronica): FilaDocumento => ({
  fk_user: d.fk_user,
  nombre: d.nombre,
  cedula: d.cedula,
  ingreso: ddmmaaaa(d.fecha_ingreso),
  periodo: `${ddmmaaaa(d.periodo_inicio)} – ${ddmmaaaa(d.periodo_fin)}`,
  dias: d.dias,
  devengados: Number(d.devengados),
  deducciones: Number(d.deducciones),
  neto: Number(d.neto),
  estado: d.listo ? 'Listo' : 'Revisar',
  avisos: d.avisos.join(' '),
  documento: d,
});

/**
 * Nómina electrónica del mes (reemplaza la grilla del envío a la DIAN de custom/nomina,
 * Liquidador::getPreXml): un documento por empleado con las nóminas validadas del mes, sus
 * devengados, deducciones y neto, lo que impide enviarlo y el XML sin firmar. Firmar y enviar a
 * la DIAN se agrega cuando se defina cómo transmite la empresa. Ver: nomina.liquidador.read.
 *
 * Atajos: A año, M mes; clic o Enter en una fila abre el detalle; en el detalle, X descarga el XML.
 */
@Component({
  selector: 'erp-electronica-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Año</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
          @for (a of anios; track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Mes</mat-label>
        <mat-select erpAtajo="M" [ngModel]="mes()" (ngModelChange)="mes.set($event)">
          @for (m of meses; track $index) {
            <mat-option [value]="$index + 1">{{ m }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (previa(); as p) {
        <div class="tarjetas" aria-label="Resumen del mes">
          <div class="tarjeta"><span>Empleados</span><strong>{{ p.resumen.empleados }}</strong></div>
          <div class="tarjeta">
            <span>Listos</span><strong>{{ p.resumen.listos }}</strong>
          </div>
          <div class="tarjeta ancha">
            <span>Devengados</span><strong>{{ pesos(p.resumen.devengados) }}</strong>
          </div>
          <div class="tarjeta ancha">
            <span>Deducciones</span><strong>{{ pesos(p.resumen.deducciones) }}</strong>
          </div>
          <div class="tarjeta ancha">
            <span>Neto</span><strong>{{ pesos(p.resumen.neto) }}</strong>
          </div>
        </div>
      }
    </div>
    <p class="ayuda">
      Vista previa sin firmar, armada con lo que pagaron en el mes las nóminas validadas y los
      egresos validados (anticipos de vacaciones y de prima, prima, cesantías e intereses, y
      liquidaciones de contrato). Todavía no firma ni envía a la DIAN: eso se habilita cuando se
      defina cómo transmite la empresa.
    </p>
    @for (a of previa()?.avisos ?? []; track a) {
      <div class="aviso" role="status"><mat-icon>warning</mat-icon> {{ a }}</div>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        erpVistaGrilla="nomina-electronica"
        #vistaG="vistaGrilla"
        [dataSource]="filtradas()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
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
        (clicFila)="abrir($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaG"
            [filtrosActivos]="filtros.filtros().size"
            (excel)="exportar(vistaG, 'excel')"
            (csv)="exportar(vistaG, 'csv')"
            (recargar)="recargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="nombre" headerText="Empleado" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Documento" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="105">
            <ng-template #template let-f>
              <span [class.revisar]="f.estado === 'Revisar'">{{ f.estado }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [opciones]="estados"
                [filtros]="filtros"
              />
            </ng-template>
          </e-column>
          <e-column field="periodo" headerText="Período" width="200" [allowFiltering]="false" />
          <e-column
            field="dias"
            headerText="Días"
            width="80"
            type="number"
            textAlign="Right"
            format="N0"
            [allowFiltering]="false"
          />
          <e-column
            field="devengados"
            headerText="Devengados"
            width="140"
            type="number"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="devengados" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="deducciones"
            headerText="Deducciones"
            width="130"
            type="number"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="deducciones" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="neto"
            headerText="Neto"
            width="140"
            type="number"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="neto" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="avisos" headerText="Qué revisar" width="360">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="avisos" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="ingreso"
            headerText="Ingreso"
            width="110"
            [visible]="false"
            [allowFiltering]="false"
          />
        </e-columns>
      </ejs-grid>
    </div>

    @if (abierto(); as d) {
      <erp-panel-lateral
        [titulo]="d.nombre"
        [subtitulo]="'Nómina electrónica de ' + meses[mes() - 1] + ' de ' + anio()"
        (cerrar)="abierto.set(null)"
      >
        <div class="detalle">
          <p class="ayuda">
            Documento {{ d.cedula || 'sin número' }} · ingreso
            {{ fecha(d.fecha_ingreso) || 'sin fecha' }} · del {{ fecha(d.periodo_inicio) }} al
            {{ fecha(d.periodo_fin) }} · {{ d.dias }} días · consecutivo provisional
            {{ d.consecutivo }}
          </p>
          @for (a of d.avisos; track a) {
            <div [class.error]="!d.listo" [class.aviso]="d.listo" role="status">
              <mat-icon>{{ d.listo ? 'info' : 'error' }}</mat-icon> {{ a }}
            </div>
          }
          <div class="tarjetas">
            <div class="tarjeta ancha">
              <span>Devengados</span><strong>{{ pesos(d.devengados) }}</strong>
            </div>
            <div class="tarjeta ancha">
              <span>Deducciones</span><strong>{{ pesos(d.deducciones) }}</strong>
            </div>
            <div class="tarjeta ancha"><span>Neto</span><strong>{{ pesos(d.neto) }}</strong></div>
          </div>
          <div class="grilla-conceptos">
            <ejs-grid
              erpVistaGrilla="nomina-electronica-conceptos"
              #vistaC="vistaGrilla"
              [dataSource]="conceptosFiltrados()"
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
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaC"
                  [filtrosActivos]="filtrosConceptos.filtros().size"
                  (excel)="exportarConceptos(vistaC, 'excel', d)"
                  (csv)="exportarConceptos(vistaC, 'csv', d)"
                  (recargar)="recargar()"
                  (quitarFiltros)="filtrosConceptos.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="grupo" headerText="Grupo" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="grupo"
                      tipo="lista"
                      [opciones]="grupos"
                      [filtros]="filtrosConceptos"
                    />
                  </ng-template>
                </e-column>
                <e-column field="concepto" headerText="Concepto" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="concepto"
                      tipo="texto"
                      [filtros]="filtrosConceptos"
                    />
                  </ng-template>
                </e-column>
                <e-column
                  field="cantidad"
                  headerText="Cantidad"
                  width="90"
                  textAlign="Right"
                  [allowFiltering]="false"
                />
                <e-column
                  field="valor"
                  headerText="Valor"
                  width="140"
                  type="number"
                  textAlign="Right"
                  format="N2"
                >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosConceptos" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-flat-button
              type="button"
              erpAtajo="X"
              [disabled]="descargando()"
              (click)="descargar(d)"
            >
              <mat-icon>download</mat-icon> XML sin firmar
            </button>
          </div>
          @if (descargando()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .corto {
      width: 9rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .detalle .tarjetas {
      margin-left: 0;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.ancha {
      min-width: 10rem;
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
    .revisar {
      color: var(--mat-sys-error);
      font-weight: 500;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .detalle {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .grilla-conceptos {
      height: 24rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class ElectronicaNomina {
  private readonly api = inject(NominaElectronicaApi);

  protected readonly meses = MESES;
  protected readonly estados = ESTADOS;
  protected readonly grupos = GRUPOS;
  protected readonly anios = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  protected readonly anio = signal(mesAnterior().anio);
  protected readonly mes = signal(mesAnterior().mes);
  protected readonly previa = signal<PreviaNominaElectronica | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly descargando = signal(false);
  protected readonly abierto = signal<DocumentoNominaElectronica | null>(null);
  protected readonly sinVentana = (): string | null => null;
  protected readonly pesos = pesos;
  protected readonly fecha = ddmmaaaa;

  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtrosConceptos = new FiltrosGrilla();
  private readonly filas = computed(() => (this.previa()?.empleados ?? []).map(aFila));
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  private readonly conceptos = computed<FilaConcepto[]>(() =>
    (this.abierto()?.conceptos ?? []).map((c) => ({
      grupo: c.grupo === 'devengado' ? 'Devengado' : 'Deducción',
      concepto: c.concepto,
      cantidad: c.cantidad,
      valor: Number(c.valor),
    })),
  );
  protected readonly conceptosFiltrados = computed(() =>
    this.conceptos().filter((f) =>
      this.filtrosConceptos.cumple(f as unknown as Record<string, unknown>),
    ),
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.anio();
      this.mes();
      untracked(() => void this.cargar());
    });
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    this.abierto.set(null);
    try {
      this.previa.set(await this.api.nominaElectronica(this.anio(), this.mes()));
    } catch (e) {
      this.previa.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar();
  }

  protected abrir(e: { rowData?: unknown }): void {
    const f = e.rowData as FilaDocumento | undefined;
    if (!f) return;
    this.errorPanel.set(null);
    this.filtrosConceptos.limpiar();
    this.abierto.set(f.documento);
  }

  protected async descargar(d: DocumentoNominaElectronica): Promise<void> {
    this.descargando.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.descargarXmlNominaElectronica(this.anio(), this.mes(), d.fk_user);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.descargando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map(({ documento: _d, fk_user: _u, ...f }) => f),
      `nomina-electronica-${this.anio()}-${String(this.mes()).padStart(2, '0')}`,
    );
  }

  protected exportarConceptos(
    vista: VistaGrilla,
    formato: 'excel' | 'csv',
    d: DocumentoNominaElectronica,
  ): void {
    void vista.exportar(
      formato,
      this.conceptosFiltrados(),
      `nomina-electronica-${this.anio()}-${String(this.mes()).padStart(2, '0')}-${d.cedula || d.fk_user}`,
    );
  }
}
