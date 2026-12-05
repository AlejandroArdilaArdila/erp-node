import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { fechaCorta, hace, numero } from './formato';
import type { DatosActividad, DatosAgenda, DatosStock } from './tablero-api';

/** Reemplaza box_produits_alerte_stock: bajo mínimo, negativos y el movimiento del día. */
@Component({
  selector: 'erp-w-stock',
  imports: [MatButtonToggleModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="kpis">
      <div class="kpi" [class.alerta]="d.bajoMinimo.cantidad > 0">
        <span class="etiqueta">Bajo el mínimo</span>
        <span class="valor">{{ numero(d.bajoMinimo.cantidad) }}</span>
        <span class="nota">productos por reponer</span>
      </div>
      <div class="kpi" [class.alerta]="d.negativos.cantidad > 0">
        <span class="etiqueta">Stock negativo</span>
        <span class="valor">{{ numero(d.negativos.cantidad) }}</span>
        <span class="nota">vendidos sin existencias</span>
      </div>
      <div class="kpi">
        <span class="etiqueta">Entradas hoy</span>
        <span class="valor">{{ numero(d.hoy.unidadesEntrada) }}</span>
        <span class="nota">{{ d.hoy.entradas }} movimientos</span>
      </div>
      <div class="kpi">
        <span class="etiqueta">Salidas hoy</span>
        <span class="valor">{{ numero(d.hoy.unidadesSalida) }}</span>
        <span class="nota">{{ d.hoy.salidas }} movimientos</span>
      </div>
    </div>
    <mat-button-toggle-group
      class="pestanas"
      style="margin-top: 0.75rem"
      hideSingleSelectionIndicator
      [value]="pestana()"
      (change)="pestana.set($event.value)"
      aria-label="Productos a mostrar"
    >
      <mat-button-toggle value="movimientos">Últimos movimientos</mat-button-toggle>
      <mat-button-toggle value="minimo">Bajo mínimo</mat-button-toggle>
      <mat-button-toggle value="negativos">Negativos</mat-button-toggle>
    </mat-button-toggle-group>
    @switch (pestana()) {
      @case ('movimientos') {
        @if (d.movimientos.length === 0) {
          <p class="vacio">No hay movimientos de inventario.</p>
        } @else {
          <ul class="lista">
            @for (m of d.movimientos; track m.id) {
              <li>
                <mat-icon class="icono">{{
                  +m.cantidad >= 0 ? 'south_west' : 'north_east'
                }}</mat-icon>
                <div class="texto">
                  <span class="principal">{{ m.producto ?? 'Producto ' + m.idProducto }}</span>
                  <span class="secundario" [matTooltip]="m.etiqueta ?? ''">
                    {{ hace(m.fecha) }} · {{ m.almacen }} · {{ m.usuario }} · {{ m.etiqueta }}
                  </span>
                </div>
                <span class="monto" [class.negativo]="+m.cantidad < 0">
                  {{ +m.cantidad > 0 ? '+' : '' }}{{ numero(m.cantidad) }}
                </span>
              </li>
            }
          </ul>
        }
      }
      @case ('minimo') {
        @if (d.bajoMinimo.productos.length === 0) {
          <p class="vacio bien">
            <mat-icon>check_circle</mat-icon> Ningún producto está bajo su stock mínimo.
          </p>
        } @else {
          <ul class="lista">
            @for (p of d.bajoMinimo.productos; track p.id) {
              <li>
                <div class="texto">
                  <span class="principal">{{ p.nombre }}</span>
                  <span class="secundario">Ref. {{ p.ref }} · mínimo {{ numero(p.minimo) }}</span>
                </div>
                <span class="monto">{{ numero(p.stock) }}</span>
              </li>
            }
          </ul>
        }
      }
      @case ('negativos') {
        @if (d.negativos.productos.length === 0) {
          <p class="vacio bien">
            <mat-icon>check_circle</mat-icon> No hay productos con stock negativo.
          </p>
        } @else {
          <ul class="lista">
            @for (p of d.negativos.productos; track p.id) {
              <li>
                <div class="texto">
                  <span class="principal">{{ p.nombre }}</span>
                  <span class="secundario">Ref. {{ p.ref }}</span>
                </div>
                <span class="monto negativo">{{ numero(p.stock) }}</span>
              </li>
            }
          </ul>
        }
      }
    }
  `,
})
export class WStock {
  readonly datos = input.required<DatosStock>();
  protected readonly pestana = signal<'movimientos' | 'minimo' | 'negativos'>('movimientos');
  protected readonly numero = numero;
  protected readonly hace = (t: string) => hace(t);
}

/** Reemplaza box_actions, box_actions_future y box_birthdays. */
@Component({
  selector: 'erp-w-agenda',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    @if (d.cumpleanos.length > 0) {
      <h3>Cumpleaños esta semana</h3>
      <ul class="lista">
        @for (c of d.cumpleanos; track c.id) {
          <li>
            <mat-icon class="icono">cake</mat-icon>
            <div class="texto">
              <span class="principal">{{ c.nombre }}</span>
            </div>
            <span class="monto">{{ cumple(c.fecha) }}</span>
          </li>
        }
      </ul>
    }
    <h3>
      Próximos 7 días <span class="cuenta">{{ d.todos ? 'todos' : 'míos' }}</span>
    </h3>
    @if (d.proximos.length === 0) {
      <p class="vacio">No hay eventos programados.</p>
    } @else {
      <ul class="lista">
        @for (e of d.proximos; track e.id) {
          <li>
            <mat-icon class="icono">event</mat-icon>
            <div class="texto">
              <span class="principal">{{ e.titulo }}</span>
              <span class="secundario">
                {{ e.diaCompleto ? fechaCorta(e.inicio.slice(0, 10)) : fechaCorta(e.inicio) }}
                @if (e.tercero) {
                  · {{ e.tercero }}
                }
                @if (d.todos && e.responsable) {
                  · {{ e.responsable }}
                }
              </span>
            </div>
          </li>
        }
      </ul>
    }
    @if (d.vencidos.length > 0) {
      <h3>Pendientes vencidos</h3>
      <ul class="lista">
        @for (e of d.vencidos; track e.id) {
          <li>
            <mat-icon class="icono">event_busy</mat-icon>
            <div class="texto">
              <span class="principal">{{ e.titulo }}</span>
              <span class="secundario"
                >{{ fechaCorta(e.inicio) }} · {{ e.porcentaje }} % hecho</span
              >
            </div>
          </li>
        }
      </ul>
    }
  `,
})
export class WAgenda {
  readonly datos = input.required<DatosAgenda>();
  protected readonly fechaCorta = fechaCorta;
  /** 'MM-DD' → "hoy" o "12 dic". */
  protected cumple(mmdd: string): string {
    const hoy = new Date();
    const hoyTexto = `${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    return mmdd === hoyTexto ? 'hoy' : fechaCorta(`${hoy.getFullYear()}-${mmdd}`);
  }
}

/** Reemplaza box_lastlogin y box_activity: quién entró y qué se hizo en el ERP. */
@Component({
  selector: 'erp-w-actividad',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './widgets.scss',
  template: `
    @let d = datos();
    <div class="secciones">
      <div>
        <h3>
          Últimos ingresos <span class="cuenta">{{ d.usuariosHoy }} usuarios hoy</span>
        </h3>
        <ul class="lista">
          @for (u of d.ingresos; track u.id) {
            <li>
              <mat-icon class="icono">{{ u.admin ? 'admin_panel_settings' : 'person' }}</mat-icon>
              <div class="texto">
                <span class="principal">{{ u.nombre }}</span>
              </div>
              <span class="monto"
                ><small>{{ hace(u.fecha) }}</small></span
              >
            </li>
          }
        </ul>
      </div>
      <div>
        <h3>Últimas acciones</h3>
        @if (d.eventos.length === 0) {
          <p class="vacio">No hay acciones registradas.</p>
        } @else {
          <ul class="lista">
            @for (e of d.eventos; track e.id) {
              <li>
                <mat-icon class="icono">{{ icono(e.codigo) }}</mat-icon>
                <div class="texto">
                  <span class="principal">{{ e.titulo }}</span>
                  <span class="secundario">{{ e.usuario ?? 'Sistema' }} · {{ hace(e.fecha) }}</span>
                </div>
              </li>
            }
          </ul>
        }
      </div>
    </div>
  `,
})
export class WActividad {
  readonly datos = input.required<DatosActividad>();
  protected readonly hace = (t: string) => hace(t);
  /** Ícono según el tipo de acción de Dolibarr (AC_BILL_VALIDATE, AC_PRODUCT_CREATE…). */
  protected icono(codigo: string | null): string {
    const c = codigo ?? '';
    if (c.startsWith('AC_BILL') || c.startsWith('AC_FACTURE')) return 'receipt';
    if (c.startsWith('AC_PRODUCT')) return 'sell';
    if (c.startsWith('AC_USER')) return 'manage_accounts';
    if (c.startsWith('AC_COMPANY')) return 'badge';
    if (c.startsWith('AC_ORDER')) return 'inbox';
    if (c.startsWith('AC_PROPAL')) return 'request_quote';
    return 'history';
  }
}
