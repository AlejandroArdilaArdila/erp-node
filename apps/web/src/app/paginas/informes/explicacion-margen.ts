import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { DetalleInformeComponente } from './detalle-informe';
import {
  barraMargen,
  causasMargen,
  colorMargen,
  cuenta,
  type ExplicacionMargen,
  n,
  pct,
  plata,
} from './explicacion-margen.datos';
import { fechaCorta, formatear } from './formato-informe';
import type { DetalleInforme } from './informes-def';

/**
 * "¿Cómo se calculó?" de una rentabilidad (reemplaza el modal de libsIntegros/js/explicarMargen.js,
 * aquí en el panel lateral): encabezado con el color del margen, lo que se vendió por unidad, lo
 * que costó y su fuente, la cuenta (con y sin descuento) y su barra, el descuento máximo sin
 * perder, la comparación con el promedio del producto, las posibles causas y las ventas que más
 * bajan la rentabilidad (grilla; doble clic abre la factura).
 */
@Component({
  selector: 'erp-explicacion-margen',
  imports: [DetalleInformeComponente, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let e = explicacion();
    @if (e.grupo; as g) {
      <header class="cabeza {{ color() }}">
        <div class="titulo">{{ e.producto }}</div>
        <div class="sub">
          @if (e.cliente) {
            <mat-icon inline>person</mat-icon> {{ e.cliente }} ·
          }
          <mat-icon inline>calendar_today</mat-icon> {{ periodo() }}
        </div>
        <div class="valor">{{ e.etiqueta }}: {{ pct(g.margen) }}</div>
        <div class="sub">{{ leyenda() }}</div>
      </header>

      @if (e.fuente.clave === 'venta') {
        <div class="aviso" role="note">
          <mat-icon inline>warning</mat-icon>
          La fuente de costo es "Costo registrado en la venta". En las ventas del POS ese campo
          guarda el precio de venta, no el costo: la rentabilidad puede salir en 0 o engañosa.
          Cambia la fuente en Configuración.
        </div>
      }

      <div class="columnas">
        <section>
          <h3><mat-icon inline>sell</mat-icon> Lo que se vendió (por unidad)</h3>
          <div class="fila"><span>Precio de lista sin IVA</span><span>{{ plata(g.listaUnitario) }}</span></div>
          @if (hayDescuento()) {
            <div class="fila menos">
              <span>− Descuento {{ pct(g.descuentoPct) }}</span><span>−{{ plata(g.unitario.descuento) }}</span>
            </div>
            <div class="fila tot">
              <span>= Precio con descuento sin IVA</span><span>{{ plata(g.unitario.conDescuento) }}</span>
            </div>
          }
          @if (hayRedondeo()) {
            <div class="fila" [class.menos]="n(g.redondeo) > 0">
              <span>Ajuste por redondeo del POS</span><span>{{ plata(menos(g.unitario.redondeo)) }}</span>
            </div>
          }
          <div class="fila tot"><span>= Precio real cobrado sin IVA</span><span>{{ plata(g.precioUnitario) }}</span></div>
          <div class="fila"><span>+ IVA</span><span>{{ plata(g.unitario.iva) }}</span></div>
          <div class="fila tot"><span>= Total cobrado con IVA</span><span>{{ plata(g.unitario.conIva) }}</span></div>
          @if (n(g.descuentoGlobal) !== 0) {
            <div class="fila info">
              <span>Descuento global de la factura repartido</span><span>−{{ plata(g.unitario.descuentoGlobal) }}</span>
            </div>
          }
          <div class="fila separada"><span>Cantidad</span><span>{{ numero(g.cantidad) }}</span></div>
          <div class="fila"><span>Total vendido sin IVA</span><span>{{ plata(g.venta) }}</span></div>
          <p class="nota">
            El IVA no es ganancia de la empresa (se le paga a la DIAN), por eso se compara sin IVA.
          </p>
        </section>

        <section>
          <h3><mat-icon inline>inventory_2</mat-icon> Lo que costó</h3>
          <div class="fila"><span>Costo por unidad</span><span>{{ plata(g.costoUnitario) }}</span></div>
          <div class="fila tot">
            <span>Costo total ({{ numero(g.cantidad) }} u)</span><span>{{ plata(g.costo) }}</span>
          </div>
          <p class="nota"><strong>{{ e.fuente.etiqueta }}</strong>: {{ e.fuente.descripcion }}</p>
        </section>
      </div>

      <section>
        <h3><mat-icon inline>calculate</mat-icon> La cuenta ({{ e.etiqueta }}: {{ e.formula }})</h3>
        @for (l of cuentaCon(); track $index) {
          <div class="cuenta">{{ l }}</div>
        }
        @if (hayDescuento()) {
          <p class="sin-desc">Sin el descuento habría sido:</p>
          @for (l of cuentaSin(); track $index) {
            <div class="cuenta">{{ l }}</div>
          }
        }
        @let b = barra();
        <div class="barra" role="img" [attr.aria-label]="'Costo ' + plata(g.costo) + ', venta ' + plata(g.venta)">
          <div class="b-costo" [style.width.%]="b.costo" [title]="'Costo ' + plata(g.costo)"></div>
          @if (b.ganancia > 0) {
            <div class="b-ganancia" [style.width.%]="b.ganancia" title="Ganancia"></div>
          }
          @if (b.perdida > 0) {
            <div class="b-perdida" [style.width.%]="b.perdida" title="Costo que la venta no alcanzó a cubrir"></div>
          }
          @if (b.descuento > 0) {
            <div class="b-descuento" [style.width.%]="b.descuento" title="Lo que se llevó el descuento"></div>
          }
        </div>
        <div class="leyenda">
          <span class="c">Costo</span><span class="g">Ganancia</span><span class="d">Descuento</span
          ><span class="p">Pérdida</span>
        </div>
      </section>

      <div class="columnas">
        @if (g.descuentoMaximo !== null) {
          <section>
            <h3><mat-icon inline>shield</mat-icon> Descuento máximo sin perder</h3>
            <p>
              Con un descuento de hasta <strong>{{ pct(g.descuentoMaximo) }}</strong> sobre el
              precio de lista no se pierde.
              @if (hayDescuento()) {
                Se aplicó <strong>{{ pct(g.descuentoPct) }}</strong>{{ cierreDescuento() }}
              }
            </p>
            @if (g.descuentoMaximoMinimo !== null) {
              <p class="nota">
                Para mantener el margen mínimo de {{ pct(g.margenMinimo) }}, el descuento no
                debería pasar de {{ pct(g.descuentoMaximoMinimo) }}.
              </p>
            }
          </section>
        }
        @if (e.cliente && e.promedio; as pr) {
          <section>
            <h3><mat-icon inline>balance</mat-icon> Comparado con el resto</h3>
            <p>
              Este cliente pagó <strong>{{ plata(g.precioUnitario) }}</strong> por unidad con
              <strong>{{ pct(g.descuentoPct) }}</strong> de descuento; el promedio del producto en
              el período fue <strong>{{ plata(pr.precioUnitario) }}</strong> con
              <strong>{{ pct(pr.descuentoPct) }}</strong>.
            </p>
            <div class="fila"><span>{{ e.etiqueta }} de esta venta</span><span>{{ pct(g.margen) }}</span></div>
            <div class="fila"><span>{{ e.etiqueta }} promedio del producto</span><span>{{ pct(pr.margen) }}</span></div>
            <p class="nota">Promedio: {{ plata(pr.venta) }} vendidos, {{ plata(pr.costo) }} de costo.</p>
          </section>
        }
      </div>

      @if (causas().length) {
        <section>
          <h3><mat-icon inline>search</mat-icon> Posibles causas</h3>
          <ul class="causas">
            @for (c of causas(); track $index) {
              <li>{{ c }}</li>
            }
          </ul>
        </section>
      }

      @if (peores(); as det) {
        <section>
          <h3><mat-icon inline>list</mat-icon> Las ventas que más bajan la rentabilidad</h3>
          <erp-detalle-informe [detalle]="det" [clave]="clave() + '-explicar'" />
        </section>
      }
    } @else {
      <div class="aviso" role="note">No hay ventas para este producto con los filtros elegidos.</div>
    }
  `,
  styles: `
    :host {
      display: block;
      font-size: 0.875rem;
    }
    .cabeza {
      padding: 0.75rem 1rem;
      margin-bottom: 0.75rem;
      color: #fff;
    }
    .cabeza.verde {
      background: var(--erp-exito);
    }
    .cabeza.amarillo {
      background: #b86e00;
    }
    .cabeza.rojo {
      background: var(--mat-sys-error);
    }
    .cabeza.gris {
      background: #6c757d;
    }
    .titulo {
      font-weight: 700;
      font-size: 1rem;
    }
    .sub {
      opacity: 0.9;
      font-size: 0.8rem;
      margin-top: 0.15rem;
    }
    .valor {
      font-size: 1.5rem;
      font-weight: 800;
      margin-top: 0.4rem;
    }
    .aviso {
      background: var(--erp-nota-fondo);
      border: 1px solid var(--erp-nota-borde);
      color: var(--erp-nota);
      padding: 0.5rem 0.7rem;
      margin-bottom: 0.75rem;
    }
    .columnas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
      gap: 0 1rem;
    }
    section {
      border: 1px solid var(--mat-sys-outline-variant);
      padding: 0.5rem 0.8rem;
      margin-bottom: 0.75rem;
    }
    h3 {
      margin: 0 0 0.4rem;
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
    }
    p {
      margin: 0.3rem 0;
    }
    .fila {
      display: flex;
      justify-content: space-between;
      gap: 0.6rem;
      padding: 0.15rem 0;
      border-bottom: 1px dashed var(--mat-sys-outline-variant);
    }
    .fila span:last-child {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .fila.tot {
      font-weight: 700;
    }
    .fila.menos span:last-child {
      color: var(--mat-sys-error);
    }
    .fila.info {
      color: var(--mat-sys-on-surface-variant);
      font-style: italic;
    }
    .fila.separada {
      margin-top: 0.4rem;
    }
    .nota {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cuenta {
      font-family: var(--erp-fuente-mono, monospace);
      background: var(--mat-sys-surface-container);
      padding: 0.3rem 0.6rem;
      margin: 0.2rem 0;
    }
    .sin-desc {
      font-weight: 600;
      margin-top: 0.5rem;
    }
    .barra {
      display: flex;
      height: 1.1rem;
      margin: 0.5rem 0 0.25rem;
      background: var(--mat-sys-surface-container-high);
    }
    .b-costo {
      background: #6c757d;
    }
    .b-ganancia {
      background: var(--erp-exito);
    }
    .b-perdida {
      background: var(--mat-sys-error);
    }
    .b-descuento {
      background: repeating-linear-gradient(45deg, #ccc, #ccc 4px, #e9e9e9 4px, #e9e9e9 8px);
    }
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      gap: 0.7rem;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .leyenda span::before {
      content: '';
      display: inline-block;
      width: 0.65rem;
      height: 0.65rem;
      margin-right: 0.25rem;
      vertical-align: middle;
    }
    .leyenda .c::before {
      background: #6c757d;
    }
    .leyenda .g::before {
      background: var(--erp-exito);
    }
    .leyenda .d::before {
      background: #ccc;
    }
    .leyenda .p::before {
      background: var(--mat-sys-error);
    }
    .causas {
      margin: 0;
      padding-left: 1.2rem;
    }
    .causas li {
      padding: 0.2rem 0;
    }
  `,
})
export class ExplicacionMargenComponente {
  readonly explicacion = input.required<ExplicacionMargen>();
  /** Clave del informe (vista de la grilla de las peores ventas). */
  readonly clave = input.required<string>();

  protected readonly plata = plata;
  protected readonly pct = pct;
  protected readonly n = n;
  protected readonly numero = (v: string) => formatear('numero', v);
  /** Muestra el ajuste con el signo con que afecta el cobro (lo que bajó, en negativo). */
  protected readonly menos = (v: string) => (v.startsWith('-') ? v.slice(1) : `-${v}`);

  private readonly g = computed(() => this.explicacion().grupo);
  protected readonly color = computed(() =>
    colorMargen(this.g()?.margen ?? null, this.explicacion().umbralBajo),
  );
  protected readonly leyenda = computed(() => {
    switch (this.color()) {
      case 'verde':
        return 'Hubo ganancia.';
      case 'amarillo':
        return `Ganancia muy baja (menos de ${formatear('numero', this.explicacion().umbralBajo)} %).`;
      case 'rojo':
        return 'Se vendió por debajo del costo.';
      default:
        return 'No se puede calcular.';
    }
  });
  protected readonly periodo = computed(() => {
    const e = this.explicacion();
    if (e.desde && e.hasta) {
      return e.desde === e.hasta ? fechaCorta(e.desde) : `${fechaCorta(e.desde)} a ${fechaCorta(e.hasta)}`;
    }
    return `${fechaCorta(this.g()?.primera ?? '')} a ${fechaCorta(this.g()?.ultima ?? '')}`;
  });
  protected readonly hayDescuento = computed(() => n(this.g()?.descuentoLinea) !== 0);
  protected readonly hayRedondeo = computed(() => Math.abs(n(this.g()?.redondeo)) >= 0.01);
  protected readonly cuentaCon = computed(() => {
    const g = this.g();
    return g ? cuenta(g.venta, g.costo, g.margen, this.explicacion().tipo) : [];
  });
  protected readonly cuentaSin = computed(() => {
    const g = this.g();
    return g ? cuenta(g.lista, g.costo, g.margenSinDescuento, this.explicacion().tipo) : [];
  });
  protected readonly barra = computed(() => {
    const g = this.g();
    return g ? barraMargen(g) : { costo: 0, ganancia: 0, perdida: 0, descuento: 0 };
  });
  protected readonly cierreDescuento = computed(() => {
    const g = this.g();
    if (!g || g.descuentoMaximo === null) return '.';
    if (n(g.descuentoPct) > n(g.descuentoMaximo)) return ', más de lo que aguanta el costo.';
    return this.hayRedondeo() && n(g.margen) < 0 ? ' y el redondeo del POS lo dejó por debajo.' : '.';
  });
  protected readonly causas = computed(() => {
    const e = this.explicacion();
    const m = e.grupo?.margen ?? null;
    return m === null || n(m) < n(e.umbralBajo) ? causasMargen(e) : [];
  });
  /** Las peores ventas en grilla, solo si hay más de una. */
  protected readonly peores = computed((): DetalleInforme | null => {
    const e = this.explicacion();
    if (e.peores.length <= 1) return null;
    const tipoMargen = e.tipo === 'rentabilidad' ? 'Rentab. %' : 'Utilidad %';
    return {
      titulo: '',
      secciones: [
        {
          columnas: [
            { campo: 'fecha', titulo: 'Fecha', tipo: 'fecha' },
            { campo: 'factura', titulo: 'Factura', tipo: 'texto', ancho: 150 },
            { campo: 'cantidad', titulo: 'Cant.', tipo: 'numero', ancho: 80 },
            { campo: 'precioLista', titulo: 'Lista', tipo: 'moneda' },
            { campo: 'descuento', titulo: 'Desc.', tipo: 'porcentaje', ancho: 90 },
            { campo: 'precioCobrado', titulo: 'Cobrado', tipo: 'moneda' },
            { campo: 'costoUnitario', titulo: 'Costo', tipo: 'moneda' },
            { campo: 'margen', titulo: tipoMargen, tipo: 'porcentaje', ancho: 100 },
          ],
          filas: e.peores.map((l) => ({
            ...l,
            factura: l.notaCredito ? `${l.factura} (NC)` : l.factura,
          })),
          url: (f) => (f['idFactura'] ? `/v/facturas/${f['idFactura'] as number}` : null),
        },
      ],
    };
  });
}
