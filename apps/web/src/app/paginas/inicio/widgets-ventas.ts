import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { fechaCorta, hace, nombreMes, numero, pesos, pesosCortos, porcentaje } from './formato';
import { GraficoLineas, type SerieLineas } from './grafico-lineas';
import type {
  DatosCajasPos,
  DatosDian,
  DatosIndicadores,
  DatosMovimientoHoy,
  DatosVentasMensuales,
} from './tablero-api';

/** Variación con flecha y signo (nunca solo color). */
@Component({
  selector: 'erp-variacion',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @if (valor() !== null) {
      <span class="variacion" [class.sube]="valor()! > 0" [class.baja]="valor()! < 0">
        <mat-icon>{{
          valor()! > 0 ? 'arrow_upward' : valor()! < 0 ? 'arrow_downward' : 'remove'
        }}</mat-icon>
        {{ porcentaje(valor()) }}
      </span>
    }
  `,
  host: { style: 'display: inline' },
})
export class Variacion {
  readonly valor = input<number | null>(null);
  protected readonly porcentaje = porcentaje;
}

/** Reemplaza box_dolibarr_state_board: los números que importan, comparados. */
@Component({
  selector: 'erp-w-indicadores',
  imports: [MatIconModule, Variacion],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="kpis">
      <div class="kpi">
        <span class="etiqueta">Ventas de hoy</span>
        <span class="valor moneda">{{ pesos(d.hoy.total) }}</span>
        <span class="nota">
          <erp-variacion [valor]="d.hoy.variacion" />
          {{ d.hoy.cantidad }} facturas · semana pasada a esta hora
          {{ pesos(d.hoy.anterior.total) }}
        </span>
      </div>
      <div class="kpi">
        <span class="etiqueta">Ventas del mes</span>
        <span class="valor moneda">{{ pesos(d.mes.total) }}</span>
        <span class="nota">
          <erp-variacion [valor]="d.mes.variacion" />
          mes anterior al mismo día {{ pesos(d.mes.anterior.total) }}
        </span>
      </div>
      <div class="kpi">
        <span class="etiqueta">Ticket promedio del mes</span>
        <span class="valor moneda">{{ pesos(d.mes.ticketPromedio) }}</span>
        <span class="nota">{{ numero(d.mes.cantidad) }} facturas en el mes</span>
      </div>
      <div class="kpi">
        <span class="etiqueta">Cartera por cobrar</span>
        <span class="valor moneda">{{ pesos(d.cartera.total) }}</span>
        <span class="nota">{{ d.cartera.cantidad }} facturas pendientes</span>
      </div>
      <div class="kpi" [class.alerta]="d.cartera.cantidadVencidas > 0">
        <span class="etiqueta">Cartera vencida</span>
        <span class="valor moneda">{{ pesos(d.cartera.vencido) }}</span>
        <span class="nota">
          @if (d.cartera.cantidadVencidas > 0) {
            {{ d.cartera.cantidadVencidas }} facturas vencidas
          } @else {
            Sin facturas vencidas
          }
        </span>
      </div>
    </div>
  `,
})
export class WIndicadores {
  readonly datos = input.required<DatosIndicadores>();
  protected readonly pesos = pesos;
  protected readonly numero = numero;
}

/** Nuevo: cómo va el día, hora a hora, y por dónde entra el dinero. */
@Component({
  selector: 'erp-w-movimiento-hoy',
  imports: [GraficoLineas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="secciones">
      <div>
        <h3>Ventas por hora</h3>
        <erp-grafico-lineas
          titulo="Ventas por hora de hoy y del mismo día de la semana pasada"
          [etiquetas]="horas()"
          [etiquetasLargas]="horasLargas()"
          [series]="series()"
          [formato]="pesos"
          [formatoEje]="pesosCortos"
          [cadaEtiqueta]="3"
          [resaltar]="d.horaActual"
          [alto]="170"
        />
      </div>
      <div>
        <h3>
          Recaudo por medio de pago <span class="cuenta">{{ pesos(totalRecaudo()) }}</span>
        </h3>
        @if (d.recaudo.length === 0) {
          <p class="vacio">Todavía no hay pagos registrados hoy.</p>
        } @else {
          <ul class="lista">
            @for (m of d.recaudo; track m.medio) {
              <li>
                <div class="texto">
                  <span class="principal">{{ m.medio }}</span>
                  <div class="participacion">
                    <div [style.width.%]="(+m.total / maxRecaudo()) * 100"></div>
                  </div>
                </div>
                <span class="monto"
                  >{{ pesos(m.total) }}<br /><small>{{ m.pagos }} pagos</small></span
                >
              </li>
            }
          </ul>
        }
      </div>
    </div>
  `,
})
export class WMovimientoHoy {
  readonly datos = input.required<DatosMovimientoHoy>();
  protected readonly pesos = pesos;
  protected readonly pesosCortos = pesosCortos;
  protected readonly horas = computed(() => this.datos().horas.map((h) => `${Number(h.clave)}h`));
  protected readonly horasLargas = computed(() =>
    this.datos().horas.map((h) => `${h.clave}:00 – ${h.clave}:59`),
  );
  protected readonly series = computed<SerieLineas[]>(() => [
    {
      nombre: 'Hoy',
      tipo: 'principal',
      // Las horas que no han llegado no se dibujan (no son "cero ventas"): la línea termina ahora.
      valores: this.datos().horas.map((h, i) =>
        i <= this.datos().horaActual ? Number(h.total) : null,
      ),
    },
    {
      nombre: 'Semana pasada',
      tipo: 'comparacion',
      valores: this.datos().horasSemanaPasada.map((h) => Number(h.total)),
    },
  ]);
  protected readonly totalRecaudo = computed(() =>
    this.datos().recaudo.reduce((s, m) => s + Number(m.total), 0),
  );
  protected readonly maxRecaudo = computed(() =>
    Math.max(1, ...this.datos().recaudo.map((m) => Number(m.total))),
  );
}

/** Reemplaza box_graph_invoices_permonth y box_graph_invoices_peryear. */
@Component({
  selector: 'erp-w-ventas-mensuales',
  imports: [GraficoLineas, Variacion],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="resumen-linea">
      <span
        >Últimos 12 meses: <strong>{{ pesos(d.total) }}</strong></span
      >
      <span
        >12 meses anteriores: <strong>{{ pesos(d.totalAnterior) }}</strong></span
      >
      <erp-variacion [valor]="d.variacion" />
    </div>
    <erp-grafico-lineas
      titulo="Ventas por mes de los últimos 12 meses y del año anterior"
      [etiquetas]="meses()"
      [etiquetasLargas]="mesesLargos()"
      [series]="series()"
      [formato]="pesos"
      [formatoEje]="pesosCortos"
      [resaltar]="11"
      [alto]="190"
    />
  `,
})
export class WVentasMensuales {
  readonly datos = input.required<DatosVentasMensuales>();
  protected readonly pesos = pesos;
  protected readonly pesosCortos = pesosCortos;
  protected readonly meses = computed(() => this.datos().meses.map((m) => nombreMes(m.clave)));
  protected readonly mesesLargos = computed(() =>
    this.datos().meses.map(
      (m, i) =>
        `${nombreMes(m.clave, true)} (año anterior: ${nombreMes(this.datos().mesesAnioAnterior[i]?.clave ?? '', true)})`,
    ),
  );
  protected readonly series = computed<SerieLineas[]>(() => [
    {
      nombre: 'Este año',
      tipo: 'principal',
      valores: this.datos().meses.map((m) => Number(m.total)),
    },
    {
      nombre: 'Año anterior',
      tipo: 'comparacion',
      valores: this.datos().mesesAnioAnterior.map((m) => Number(m.total)),
    },
  ]);
}

/** Nuevo: cajas abiertas del POS y lo que lleva vendido cada una. */
@Component({
  selector: 'erp-w-cajas-pos',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="resumen-linea">
      <span
        >Abiertas: <strong>{{ d.abiertas.length }}</strong></span
      >
      <span
        >Cerradas hoy: <strong>{{ d.cierresHoy.cantidad }}</strong> ({{
          pesos(d.cierresHoy.total)
        }})</span
      >
    </div>
    @if (d.abiertas.length === 0) {
      <p class="vacio"><mat-icon>check_circle</mat-icon> No hay cajas abiertas.</p>
    } @else {
      <ul class="lista">
        @for (c of d.abiertas; track c.id) {
          <li>
            <mat-icon class="icono">point_of_sale</mat-icon>
            <div class="texto">
              <span class="principal">{{ c.usuario }}</span>
              <span class="secundario">
                Abierta {{ hace(c.apertura) }} · {{ c.facturas }} facturas
              </span>
            </div>
            <div class="monto">
              {{ pesos(c.ventas) }}
              @if (c.deDiaAnterior) {
                <br />
                <span
                  class="estado alerta"
                  matTooltip="La caja sigue abierta desde {{
                    fechaCorta(c.apertura)
                  }}: debería cerrarse cada día"
                >
                  <mat-icon>warning</mat-icon> Sin cerrar
                </span>
              }
            </div>
          </li>
        }
      </ul>
    }
  `,
})
export class WCajasPos {
  readonly datos = input.required<DatosCajasPos>();
  protected readonly pesos = pesos;
  protected readonly hace = (t: string) => hace(t);
  protected readonly fechaCorta = fechaCorta;
}

/** Reemplaza box_integros_dian: además de los rechazados, los que nunca se enviaron. */
@Component({
  selector: 'erp-w-dian',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="kpis">
      <div class="kpi">
        <span class="etiqueta"
          ><span class="estado bien"><mat-icon>check_circle</mat-icon> Aceptados</span></span
        >
        <span class="valor">{{ d.aceptados }}</span>
      </div>
      <div class="kpi" [class.alerta]="d.rechazados > 0">
        <span class="etiqueta"
          ><span class="estado critico"><mat-icon>error</mat-icon> Rechazados</span></span
        >
        <span class="valor">{{ d.rechazados }}</span>
      </div>
      <div class="kpi">
        <span class="etiqueta"
          ><span class="estado alerta"><mat-icon>schedule_send</mat-icon> Sin enviar</span></span
        >
        <span class="valor">{{ d.sinEnviar }}</span>
      </div>
    </div>
    <p class="vacio">Conteo de los últimos {{ d.dias }} días.</p>
    <h3>Documentos sin aceptar</h3>
    @if (d.pendientes.length === 0) {
      <p class="vacio bien"><mat-icon>verified</mat-icon> Todos los documentos fueron aceptados.</p>
    } @else {
      <ul class="lista">
        @for (p of d.pendientes; track p.idFactura) {
          <li>
            <div class="texto">
              <span class="principal">{{ p.ref ?? 'Factura ' + p.idFactura }}</span>
              <span class="secundario" [matTooltip]="p.mensaje ?? ''">
                {{ fechaCorta(p.fecha) }} · {{ p.mensaje }}
              </span>
            </div>
            @if (p.estado === 0) {
              <span class="estado critico"><mat-icon>error</mat-icon> Rechazado</span>
            } @else {
              <span class="estado alerta"><mat-icon>schedule_send</mat-icon> Sin enviar</span>
            }
          </li>
        }
      </ul>
    }
  `,
})
export class WDian {
  readonly datos = input.required<DatosDian>();
  protected readonly fechaCorta = fechaCorta;
}
