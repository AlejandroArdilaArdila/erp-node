import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { type DocumentoViatico, type FichaViatico as Ficha, ViaticosApi } from './viaticos-api';

const ESTADO_CUOTA: Record<string, string> = {
  aplicada: 'Descontada',
  en_borrador: 'En nómina sin validar',
  pendiente: 'Por descontar',
};

/**
 * Ficha de consulta de un viático (detalle_viatico.php): datos, totales, revisión para legalizar,
 * gastos con sus soportes, documentos contables (egreso, nota de legalización, recibo del
 * reintegro, egreso del exceso), el asiento (real o el que se generaría), el cobro por nómina y el
 * historial. Las acciones siguen en el ERP actual.
 */
@Component({
  selector: 'erp-ficha-viatico',
  imports: [BarraGrilla, ClicFila, GridModule, MatIconModule, MatTooltipModule, VistaGrilla],
  providers: [SortService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as f) {
      <dl class="datos">
        <div>
          <dt>Solicitante</dt>
          <dd>{{ f.viatico.solicitante || '—' }}</dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd [class.negativo]="f.viatico.estado === 5">{{ f.viatico.estadoTexto }}</dd>
        </div>
        <div>
          <dt>Solicitud</dt>
          <dd>{{ f.viatico.fechaSolicitud ?? '—' }}</dd>
        </div>
        <div>
          <dt>Aprobación</dt>
          <dd>
            {{ f.viatico.fechaAprobacion ?? '—' }}
            @if (f.viatico.aprobador) {
              · {{ f.viatico.aprobador }}
            }
          </dd>
        </div>
        <div>
          <dt>Desembolso</dt>
          <dd>{{ f.viatico.fechaEntrega ?? '—' }}</dd>
        </div>
        <div>
          <dt>Cierre</dt>
          <dd>{{ f.viatico.fechaCierre ?? '—' }}</dd>
        </div>
        <div class="ancho">
          <dt>Descripción</dt>
          <dd class="nota">{{ f.viatico.descripcion || '—' }}</dd>
        </div>
      </dl>

      <div class="totales">
        <span>Solicitado</span><strong class="moneda">{{ pesos(f.viatico.montoSolicitado) }}</strong>
        <span>Aprobado</span><strong class="moneda">{{ pesos(f.totales.aprobado) }}</strong>
        <span>Gastado</span><strong class="moneda">{{ pesos(f.totales.gastado) }}</strong>
        <span>{{ saldoTexto(f) }}</span
        ><strong class="moneda" [class.negativo]="negativo(f.totales.saldo)">{{
          pesos(abs(f.totales.saldo))
        }}</strong>
        @if (f.totales.cantSinSoporte > 0) {
          <span>Sin soporte ({{ f.totales.cantSinSoporte }})</span
          ><strong class="moneda">{{ pesos(f.totales.sinSoporte) }}</strong>
        }
        @if (positivo(f.totales.porCobrar)) {
          <span>Por cobrar al empleado</span
          ><strong class="moneda">{{ pesos(f.totales.porCobrar) }}</strong>
        }
        @if (positivo(f.totales.porPagar)) {
          <span>Por pagar al empleado</span
          ><strong class="moneda">{{ pesos(f.totales.porPagar) }}</strong>
        }
      </div>

      @if (f.validaciones.length) {
        <h3>Revisión para legalizar</h3>
        <ul class="validaciones">
          @for (v of f.validaciones; track $index) {
            <li [class]="v.nivel">
              <mat-icon>{{
                v.nivel === 'ok' ? 'check_circle' : v.nivel === 'aviso' ? 'warning' : 'error'
              }}</mat-icon>
              {{ v.texto }}
            </li>
          }
        </ul>
      }

      <h3>Gastos</h3>
      @if (f.motivoGastosBloqueados) {
        <p class="tenue">{{ f.motivoGastosBloqueados }}</p>
      }
      <ejs-grid
        erpVistaGrilla="viatico-gastos"
        #vistaGastos="vistaGrilla"
        [dataSource]="gastos()"
        locale="es"
        [allowSorting]="true"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaGastos"
            [filtrosActivos]="0"
            (excel)="exportarGastos(vistaGastos, 'excel')"
            (csv)="exportarGastos(vistaGastos, 'csv')"
            (recargar)="cargar()"
          >
            <span class="conteo">{{ conteoGastos() }}</span>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column
            field="id"
            [isPrimaryKey]="true"
            [visible]="false"
            [showInColumnChooser]="false"
          />
          <e-column field="fecha" headerText="Fecha" width="110" />
          <e-column field="concepto" headerText="Concepto" width="240" />
          <e-column field="tercero" headerText="Tercero" width="180" />
          <e-column field="cuentaTexto" headerText="Cuenta" width="220" />
          <e-column field="centroCostos" headerText="Centro de costos" width="150" [visible]="false" />
          <e-column field="baseN" headerText="Base" width="130" textAlign="Right" [visible]="false">
            <ng-template #template let-x>{{ pesos(x.base) }}</ng-template>
          </e-column>
          <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
            <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
          </e-column>
          <e-column field="soporteTexto" headerText="Soporte" width="120">
            <ng-template #template let-x>
              <span [class.negativo]="x.sinSoporte">{{ x.soporteTexto }}</span>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>

      @if (f.documentos.length) {
        <h3>Documentos contables</h3>
        <ejs-grid
          erpVistaGrilla="viatico-documentos"
          #vistaDocs="vistaGrilla"
          [dataSource]="documentos()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="urlDocumento"
          (clicFila)="nada($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaDocs"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="titulo" headerText="Documento" width="200" />
            <e-column field="ref" headerText="Referencia" width="160" />
            <e-column field="fecha" headerText="Fecha" width="110" />
            <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
              <ng-template #template let-x>{{ x.valor === null ? '' : pesos(x.valor) }}</ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="130">
              <ng-template #template let-x>
                <span [class.negativo]="x.anulado || !x.existe">{{ x.estadoTexto }}</span>
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }

      @if (f.asiento.lineas.length) {
        <h3>{{ f.asiento.real ? 'Asiento contable' : 'Asiento que se generaría' }}</h3>
        <ejs-grid
          erpVistaGrilla="viatico-asiento"
          #vistaAsiento="vistaGrilla"
          [dataSource]="asiento()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaAsiento"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            >
              <span class="conteo">{{
                f.asiento.real
                  ? 'Asiento registrado en contabilidad.'
                  : 'Vista previa: aún no está en contabilidad.'
              }}</span>
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="cuentaTexto" headerText="Cuenta" width="280" />
            <e-column field="debitoN" headerText="Débito" width="140" textAlign="Right">
              <ng-template #template let-x>{{ x.debitoN ? pesos(x.debito) : '' }}</ng-template>
            </e-column>
            <e-column field="creditoN" headerText="Crédito" width="140" textAlign="Right">
              <ng-template #template let-x>{{ x.creditoN ? pesos(x.credito) : '' }}</ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }

      @if (f.cobroNomina; as cn) {
        <h3>Cobro por nómina</h3>
        <p class="tenue">
          {{ cn.etiqueta }} · {{ cn.activo ? 'Activo' : 'Cerrado' }} · Total
          {{ pesos(cn.total) }} · Descontado {{ pesos(cn.aplicado) }} · En nóminas sin validar
          {{ pesos(cn.programado) }} · Pendiente {{ pesos(cn.pendiente) }}
        </p>
        <ejs-grid
          erpVistaGrilla="viatico-cuotas"
          #vistaCuotas="vistaGrilla"
          [dataSource]="cuotas()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaCuotas"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="desde" headerText="Desde" width="120" />
            <e-column field="hasta" headerText="Hasta" width="120" />
            <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
              <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="180" />
          </e-columns>
        </ejs-grid>
      }

      @if (f.historial.length) {
        <h3>Historial</h3>
        <ejs-grid
          erpVistaGrilla="viatico-historial"
          #vistaHistorial="vistaGrilla"
          [dataSource]="f.historial"
          locale="es"
          [allowSorting]="true"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaHistorial"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fecha" headerText="Fecha" width="160" />
            <e-column field="accion" headerText="Acción" width="180" />
            <e-column field="detalle" headerText="Detalle" width="280" />
            <e-column field="usuario" headerText="Usuario" width="180" />
          </e-columns>
        </ejs-grid>
      }
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1.5rem;
      margin: 0 0 1rem;
    }
    .datos .ancho {
      grid-column: 1 / -1;
    }
    .datos dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .nota {
      white-space: pre-wrap;
    }
    .totales {
      display: grid;
      grid-template-columns: 1fr auto;
      justify-items: end;
      gap: 0.15rem 1rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
    }
    .validaciones {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 0.25rem;
    }
    .validaciones li {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .validaciones .ok mat-icon {
      color: #2e7d32;
    }
    .validaciones .aviso mat-icon {
      color: #9a5b00;
    }
    .validaciones .error mat-icon {
      color: var(--mat-sys-error);
    }
    .conteo {
      margin-right: auto;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class FichaViatico {
  private readonly api = inject(ViaticosApi);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el solicitante, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; solicitante: string }>();
  protected readonly ficha = signal<Ficha | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly negativo = (v: string) => v.trim().startsWith('-');
  protected readonly positivo = (v: string) => !this.negativo(v) && Number(v) !== 0;
  protected readonly abs = (v: string) => v.trim().replace(/^-/, '');

  protected readonly gastos = computed(() =>
    (this.ficha()?.gastos ?? []).map((g) => ({
      ...g,
      cuentaTexto: [g.cuenta, g.cuentaNombre].filter(Boolean).join(' · '),
      valorN: Number(g.valor),
      baseN: Number(g.base),
      soporteTexto: g.sinSoporte
        ? 'Sin soporte'
        : g.soportes === 0
          ? '—'
          : `${g.soportes} ${g.soportes === 1 ? 'archivo' : 'archivos'}`,
    })),
  );
  protected readonly conteoGastos = computed(() => {
    const n = this.ficha()?.gastos.length ?? 0;
    return `${n} ${n === 1 ? 'gasto' : 'gastos'} en este viático`;
  });
  protected readonly documentos = computed(() =>
    (this.ficha()?.documentos ?? []).map((d) => ({
      ...d,
      valorN: d.valor === null ? null : Number(d.valor),
      estadoTexto: !d.existe ? 'No existe' : d.anulado ? 'Anulado' : 'Vigente',
    })),
  );
  protected readonly asiento = computed(() =>
    (this.ficha()?.asiento.lineas ?? []).map((l) => ({
      ...l,
      cuentaTexto: [l.cuenta, l.nombre].filter(Boolean).join(' · '),
      debitoN: Number(l.debito),
      creditoN: Number(l.credito),
    })),
  );
  protected readonly cuotas = computed(() =>
    (this.ficha()?.cobroNomina?.cuotas ?? []).map((c) => ({
      ...c,
      valorN: Number(c.valor),
      estadoTexto: ESTADO_CUOTA[c.estado] ?? c.estado,
    })),
  );

  /** El recibo de caja se abre en su ventana; egresos y notas aún no tienen una. */
  protected readonly urlDocumento = (d: DocumentoViatico): string | null =>
    d.tipo === 'recibo' && d.existe ? `/v/recibos/${d.id}` : null;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const f = await this.api.ficha(this.id());
      this.ficha.set(f);
      this.cargada.emit({ ref: f.viatico.ref, solicitante: f.viatico.solicitante });
    } catch (e) {
      this.ficha.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  protected saldoTexto(f: Ficha): string {
    if (Number(f.totales.saldo) === 0) return 'Saldo';
    return this.negativo(f.totales.saldo) ? 'Gastó de más' : 'Saldo a favor de la empresa';
  }

  protected exportarGastos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.gastos().map((g) => ({ ...g })),
      `viatico-${this.ficha()?.viatico.ref ?? this.id()}-gastos`,
    );
  }

  /** Un clic en una fila no abre nada (la ficha es de consulta). */
  protected nada(_: RecordClickEventArgs): void {
    /* consulta */
  }
}
