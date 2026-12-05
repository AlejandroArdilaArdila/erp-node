import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { fechaCorta, nombreMes, numero, pesos, pesosCortos } from './formato';
import { GraficoLineas, type SerieLineas } from './grafico-lineas';
import type {
  DatosFacturasClientes,
  DatosFacturasProveedores,
  DatosMejoresClientes,
  DatosPedidos,
  DatosProductosVendidos,
  FacturaResumen,
  ResumenDocumentos,
} from './tablero-api';

/** Lista de facturas con su estado de pago (vencida N días, pendiente, pagada). */
@Component({
  selector: 'erp-lista-facturas',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @if (facturas().length === 0) {
      <p class="vacio" [class.bien]="vacioEsBueno()">
        @if (vacioEsBueno()) {
          <mat-icon>check_circle</mat-icon>
        }
        {{ textoVacio() }}
      </p>
    } @else {
      <ul class="lista">
        @for (f of facturas(); track f.id) {
          <li>
            <div class="texto">
              <span class="principal">{{ f.ref }} · {{ f.tercero ?? 'Sin tercero' }}</span>
              <span class="secundario">
                {{ fechaCorta(f.fecha) }}
                @if (f.vence && !f.pagada) {
                  · vence {{ fechaCorta(f.vence) }}
                }
              </span>
            </div>
            <div class="monto">
              {{ pesos(mostrarSaldo() ? f.saldo : f.total) }}<br />
              @if (f.pagada) {
                <span class="estado bien"><mat-icon>check</mat-icon> Pagada</span>
              } @else if ((f.diasVencida ?? 0) > 0) {
                <span class="estado critico"
                  ><mat-icon>event_busy</mat-icon> Vencida {{ f.diasVencida }} d</span
                >
              } @else if (+f.saldo > 0) {
                <span class="estado alerta"><mat-icon>schedule</mat-icon> Pendiente</span>
              }
            </div>
          </li>
        }
      </ul>
    }
  `,
})
export class ListaFacturas {
  readonly facturas = input.required<FacturaResumen[]>();
  readonly textoVacio = input('No hay facturas.');
  readonly vacioEsBueno = input(false);
  /** Mostrar el saldo pendiente en vez del total. */
  readonly mostrarSaldo = input(false);
  protected readonly pesos = pesos;
  protected readonly fechaCorta = fechaCorta;
}

/** Reemplaza box_factures, box_factures_imp y box_customers_outstanding_bill_reached. */
@Component({
  selector: 'erp-w-facturas-clientes',
  imports: [MatButtonToggleModule, MatIconModule, ListaFacturas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="resumen-linea">
      <span
        >Por cobrar: <strong>{{ pesos(d.cartera.total) }}</strong> ({{ d.cartera.cantidad }})</span
      >
      <span [class.negativo]="d.cartera.cantidadVencidas > 0">
        Vencido: <strong>{{ pesos(d.cartera.vencido) }}</strong> ({{ d.cartera.cantidadVencidas }})
      </span>
    </div>
    <mat-button-toggle-group
      class="pestanas"
      hideSingleSelectionIndicator
      [value]="pestana()"
      (change)="pestana.set($event.value)"
      aria-label="Facturas a mostrar"
    >
      <mat-button-toggle value="pendientes">Por cobrar</mat-button-toggle>
      <mat-button-toggle value="ultimas">Últimas</mat-button-toggle>
      <mat-button-toggle value="cupo">Sobre cupo ({{ d.sobreCupo.length }})</mat-button-toggle>
    </mat-button-toggle-group>
    @switch (pestana()) {
      @case ('pendientes') {
        <erp-lista-facturas
          [facturas]="d.pendientes"
          [mostrarSaldo]="true"
          [vacioEsBueno]="true"
          textoVacio="No hay facturas pendientes de pago."
        />
      }
      @case ('ultimas') {
        <erp-lista-facturas
          [facturas]="d.ultimas"
          textoVacio="Todavía no hay facturas validadas."
        />
      }
      @case ('cupo') {
        @if (d.sobreCupo.length === 0) {
          <p class="vacio bien">
            <mat-icon>check_circle</mat-icon> Ningún cliente supera su cupo de crédito.
          </p>
        } @else {
          <ul class="lista">
            @for (c of d.sobreCupo; track c.id) {
              <li>
                <div class="texto">
                  <span class="principal">{{ c.nombre }}</span>
                  <span class="secundario">Cupo {{ pesos(c.cupo) }}</span>
                </div>
                <div class="monto">
                  {{ pesos(c.saldo) }}<br />
                  <span class="estado critico"
                    ><mat-icon>warning</mat-icon> +{{ pesos(+c.saldo - +c.cupo) }}</span
                  >
                </div>
              </li>
            }
          </ul>
        }
      }
    }
  `,
})
export class WFacturasClientes {
  readonly datos = input.required<DatosFacturasClientes>();
  protected readonly pestana = signal<'pendientes' | 'ultimas' | 'cupo'>('pendientes');
  protected readonly pesos = pesos;
}

/** Reemplaza box_factures_fourn, box_factures_fourn_imp y box_graph_invoices_supplier_permonth. */
@Component({
  selector: 'erp-w-facturas-proveedores',
  imports: [GraficoLineas, ListaFacturas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="resumen-linea">
      <span
        >Por pagar: <strong>{{ pesos(d.porPagar.total) }}</strong> ({{ d.porPagar.cantidad }})</span
      >
      <span [class.negativo]="d.porPagar.cantidadVencidas > 0">
        Vencido: <strong>{{ pesos(d.porPagar.vencido) }}</strong> ({{
          d.porPagar.cantidadVencidas
        }})
      </span>
    </div>
    <div class="secciones">
      <div>
        <h3>Facturas por pagar</h3>
        <erp-lista-facturas
          [facturas]="d.pendientes"
          [mostrarSaldo]="true"
          [vacioEsBueno]="true"
          textoVacio="No hay facturas de proveedor por pagar."
        />
      </div>
      <div>
        <h3>Compras por mes</h3>
        <erp-grafico-lineas
          titulo="Compras a proveedores por mes, últimos 12 meses"
          [etiquetas]="meses()"
          [series]="series()"
          [formato]="pesos"
          [formatoEje]="pesosCortos"
          [cadaEtiqueta]="2"
          [alto]="150"
        />
      </div>
    </div>
  `,
})
export class WFacturasProveedores {
  readonly datos = input.required<DatosFacturasProveedores>();
  protected readonly pesos = pesos;
  protected readonly pesosCortos = pesosCortos;
  protected readonly meses = computed(() => this.datos().compras.map((m) => nombreMes(m.clave)));
  protected readonly series = computed<SerieLineas[]>(() => [
    {
      nombre: 'Compras',
      tipo: 'principal',
      valores: this.datos().compras.map((m) => Number(m.total)),
    },
  ]);
}

/** Reemplaza box_goodcustomers, box_clients, box_prospect, box_fournisseurs y box_contacts. */
@Component({
  selector: 'erp-w-mejores-clientes',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="resumen-linea">
      <span
        >Consumidor final: <strong>{{ pesos(d.consumidorFinal.total) }}</strong> ({{
          d.consumidorFinal.participacion
        }}
        %)</span
      >
    </div>
    @if (d.clientes.length === 0) {
      <p class="vacio">No hay ventas a clientes identificados en el periodo.</p>
    } @else {
      <ul class="lista">
        @for (c of d.clientes; track c.id; let i = $index) {
          <li>
            <div class="texto">
              <span class="principal">{{ i + 1 }}. {{ c.nombre }}</span>
              <div class="participacion"><div [style.width.%]="c.participacion"></div></div>
            </div>
            <span class="monto"
              >{{ pesos(c.total) }}<br /><small
                >{{ c.facturas }} fact. · {{ c.participacion }} %</small
              ></span
            >
          </li>
        }
      </ul>
    }
    <h3>
      Terceros recientes <span class="cuenta">{{ d.tercerosCreados }} nuevos en el periodo</span>
    </h3>
    <ul class="lista">
      @for (t of d.recientes; track t.id) {
        <li>
          <mat-icon class="icono">{{
            t.proveedor && !t.cliente ? 'local_shipping' : 'person'
          }}</mat-icon>
          <div class="texto">
            <span class="principal">{{ t.nombre }}</span>
            <span class="secundario">{{ tipo(t) }} · {{ fechaCorta(t.fecha) }}</span>
          </div>
        </li>
      }
    </ul>
  `,
})
export class WMejoresClientes {
  readonly datos = input.required<DatosMejoresClientes>();
  protected readonly pesos = pesos;
  protected readonly fechaCorta = fechaCorta;
  protected tipo(t: { cliente: boolean; proveedor: boolean; prospecto: boolean }): string {
    return (
      [t.cliente && 'Cliente', t.prospecto && 'Prospecto', t.proveedor && 'Proveedor']
        .filter(Boolean)
        .join(' / ') || 'Tercero'
    );
  }
}

/** Reemplaza box_graph_product_distribution y box_produits. */
@Component({
  selector: 'erp-w-productos-vendidos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    @if (d.productos.length === 0) {
      <p class="vacio">No hay ventas de productos en el periodo.</p>
    } @else {
      <ul class="lista">
        @for (p of d.productos; track p.id; let i = $index) {
          <li>
            <div class="texto">
              <span class="principal">{{ i + 1 }}. {{ p.nombre }}</span>
              <span class="secundario">Ref. {{ p.ref }} · {{ numero(p.cantidad) }} und</span>
              <div class="participacion"><div [style.width.%]="p.participacion"></div></div>
            </div>
            <span class="monto"
              >{{ pesos(p.total) }}<br /><small>{{ p.participacion }} %</small></span
            >
          </li>
        }
      </ul>
    }
  `,
})
export class WProductosVendidos {
  readonly datos = input.required<DatosProductosVendidos>();
  protected readonly pesos = pesos;
  protected readonly numero = numero;
}

/**
 * Reemplaza box_propales, box_commandes, box_supplier_orders, box_supplier_orders_awaiting_reception
 * y las gráficas mensuales de presupuestos y pedidos: lo que está pendiente de una acción.
 */
@Component({
  selector: 'erp-w-pedidos',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    @for (s of secciones(); track s.titulo) {
      <h3>
        <span>{{ s.titulo }}</span>
        <span class="cuenta">{{ s.datos.cantidad }} · {{ pesos(s.datos.total) }}</span>
      </h3>
      @if (s.alerta) {
        <span class="estado alerta"><mat-icon>event_busy</mat-icon> {{ s.alerta }}</span>
      }
      @if (s.datos.recientes.length === 0) {
        <p class="vacio">Nada pendiente.</p>
      } @else {
        <ul class="lista">
          @for (doc of s.datos.recientes; track doc.id) {
            <li>
              <div class="texto">
                <span class="principal">{{ doc.ref }} · {{ doc.tercero ?? '' }}</span>
                <span class="secundario">{{ fechaCorta(doc.fecha) }}</span>
              </div>
              <span class="monto">{{ pesos(doc.total) }}</span>
            </li>
          }
        </ul>
      }
    }
    @if (
      d.presupuestos === null &&
      d.pedidosPorEntregar === null &&
      d.pedidosProveedorPorRecibir === null
    ) {
      <p class="vacio">Sin permisos sobre presupuestos ni pedidos.</p>
    }
  `,
})
export class WPedidos {
  readonly datos = input.required<DatosPedidos>();
  protected readonly pesos = pesos;
  protected readonly fechaCorta = fechaCorta;
  protected readonly secciones = computed(() => {
    const d = this.datos();
    const lista: Array<{ titulo: string; datos: ResumenDocumentos; alerta?: string }> = [];
    if (d.presupuestos) {
      lista.push({
        titulo: 'Presupuestos abiertos',
        datos: d.presupuestos,
        alerta: d.presupuestos.vencidos
          ? `${d.presupuestos.vencidos} con la validez vencida`
          : undefined,
      });
    }
    if (d.pedidosPorEntregar)
      lista.push({ titulo: 'Pedidos por entregar', datos: d.pedidosPorEntregar });
    if (d.pedidosPorFacturar)
      lista.push({ titulo: 'Pedidos por facturar', datos: d.pedidosPorFacturar });
    if (d.pedidosProveedorPorAprobar)
      lista.push({
        titulo: 'Pedidos a proveedor por aprobar',
        datos: d.pedidosProveedorPorAprobar,
      });
    if (d.pedidosProveedorPorRecibir)
      lista.push({
        titulo: 'Pedidos a proveedor por recibir',
        datos: d.pedidosProveedorPorRecibir,
      });
    return lista;
  });
}
