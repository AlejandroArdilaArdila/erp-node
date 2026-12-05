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
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  calcular,
  cobrarParaRecibir,
  type MedioPasarela,
  type OpcionesCalculo,
  type TarifasPasarelas,
} from './calculadora-pasarelas';

type Plataforma = 'wompi' | 'bold';
interface Respuesta {
  tarifas: TarifasPasarelas;
  personalizadas: boolean;
}
/** Fila editable (los números como texto mientras se escriben). */
interface FilaEdicion {
  nombre: string;
  grupo: MedioPasarela['grupo'];
  pct: string;
  fijo: string;
  nota: string;
}

const BASE = '/api/web/configuracion-pos/tarifas-pasarelas';
const MONTOS = [20_000, 50_000, 100_000, 355_000, 500_000, 1_000_000, 2_500_000];
const NOMBRES: Record<Plataforma, string> = { wompi: 'Wompi', bold: 'Bold' };
const ICONOS: Record<MedioPasarela['grupo'], string> = {
  tarjeta: 'credit_card',
  billetera: 'smartphone',
  transferencia: 'account_balance',
  qr: 'qr_code_2',
};
const GRUPOS: Array<{ valor: MedioPasarela['grupo']; texto: string }> = [
  { valor: 'tarjeta', texto: 'Tarjeta' },
  { valor: 'billetera', texto: 'Billetera' },
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'qr', texto: 'QR' },
];
const PARAMETROS: Array<{ clave: keyof Omit<TarifasPasarelas, Plataforma>; texto: string; unidad: string }> = [
  { clave: 'iva_comision', texto: 'IVA sobre la comisión', unidad: '%' },
  { clave: 'retefuente', texto: 'Retefuente sobre la venta sin IVA', unidad: '%' },
  { clave: 'reteiva', texto: 'ReteIVA sobre el IVA de la venta', unidad: '%' },
  { clave: 'reteica', texto: 'ReteICA (tarifa del municipio)', unidad: '‰' },
  { clave: 'iva_venta', texto: 'IVA de los productos vendidos', unidad: '%' },
  { clave: 'gmf', texto: '4x1000 (GMF) al abonar', unidad: '%' },
];

const pesos = (v: number) => `$ ${Math.round(v).toLocaleString('es-CO')}`;
const pct = (v: number) =>
  `${v.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const leerMonto = (s: string) => Number.parseInt(s.replace(/\D/g, ''), 10) || 0;

/**
 * Comisiones Wompi / Bold (reemplaza integrospos/admin/comisiones.php): calculadora de lo que cobra
 * la plataforma y lo que le llega al comercio, comparativa de todos los medios, ejemplos por monto
 * y las tarifas editables (se guardan en INTEGROSPOS_TARIFAS_PASARELAS).
 */
@Component({
  selector: 'erp-tarifas-pasarelas-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (T(); as T) {
      <p class="aviso">
        <mat-icon>info</mat-icon>
        <span>
          <strong>{{
            personalizadas()
              ? 'Tarifas personalizadas del comercio.'
              : 'Tarifas de referencia 2026 (antes de IVA).'
          }}</strong>
          Las plataformas negocian tarifas según el volumen: verifique las de su contrato en el panel
          de Wompi o de Bold y ajústelas abajo en "Planes y tarifas". Los cálculos son una estimación:
          el valor exacto lo da el extracto de la plataforma.
        </span>
      </p>

      <div class="columnas">
        <section class="tarjeta">
          <h3><mat-icon>calculate</mat-icon> Calculadora de comisiones</h3>
          <label class="rotulo" for="monto">Valor de la venta</label>
          <div class="monto">
            <span>$</span>
            <input
              id="monto"
              inputmode="numeric"
              autocomplete="off"
              [ngModel]="montoTexto()"
              (ngModelChange)="ponerMonto($event)"
            />
          </div>
          <div class="chips">
            @for (c of montos; track c) {
              <button type="button" class="chip" [class.on]="c === monto()" (click)="elegirMonto(c)">
                {{ pesos(c) }}
              </button>
            }
          </div>
          <span class="rotulo">Plataforma</span>
          <div class="plataformas">
            @for (p of plataformas; track p) {
              <button
                type="button"
                class="plataforma"
                [attr.data-p]="p"
                [class.on]="plataforma() === p"
                (click)="elegirPlataforma(p)"
              >
                {{ nombres[p] }}
              </button>
            }
          </div>
          <span class="rotulo">Medio de pago</span>
          <div class="medios">
            @for (m of T[plataforma()]; track m.id) {
              <button
                type="button"
                class="medio"
                [class.on]="m.id === medio()?.id"
                (click)="idMedio.set(m.id)"
              >
                <b><mat-icon>{{ iconos[m.grupo] }}</mat-icon> {{ m.nombre }}</b>
                <small>{{ tarifa(m) }}</small>
              </button>
            }
          </div>
          <span class="rotulo">Descuentos adicionales</span>
          <div class="opciones">
            <mat-checkbox [ngModel]="o().iva" (ngModelChange)="opcion('iva', $event)"
              >IVA de la comisión ({{ T.iva_comision }} %)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().rf" (ngModelChange)="opcion('rf', $event)"
              >Retefuente ({{ T.retefuente }} %)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().ri" (ngModelChange)="opcion('ri', $event)"
              >ReteIVA ({{ T.reteiva }} % del IVA)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().rc" (ngModelChange)="opcion('rc', $event)"
              >ReteICA ({{ T.reteica }} ‰)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().gmf" (ngModelChange)="opcion('gmf', $event)"
              >4x1000 al abonar ({{ T.gmf }} %)</mat-checkbox
            >
          </div>
          <p class="nota">
            Las retenciones las practica la plataforma solo a ciertos comercios (según su régimen). No
            son un costo: son anticipos de impuestos que se descuentan en la declaración.
          </p>
        </section>

        @if (r(); as r) {
          <section class="tarjeta">
            <h3><mat-icon>receipt_long</mat-icon> {{ nombres[plataforma()] }} · {{ medio()?.nombre }}</h3>
            <div class="kpis">
              <div class="kpi cobra">
                <small>La plataforma cobra</small><strong class="moneda">{{ pesos(r.cobra) }}</strong
                ><em>{{ pct(r.pctEf) }} de la venta</em>
              </div>
              <div class="kpi llega">
                <small>Le llega al comercio</small><strong class="moneda">{{ pesos(r.neto) }}</strong
                ><em>{{ pct(r.pctNeto) }} de la venta</em>
              </div>
            </div>
            <div class="barra">
              <div class="b-llega" [style.width.%]="ancho(r.neto)"></div>
              <div class="b-com" [style.width.%]="ancho(r.com)"></div>
              <div class="b-iva" [style.width.%]="ancho(r.iva)"></div>
              <div class="b-ret" [style.width.%]="ancho(r.ret + r.gmf)"></div>
            </div>
            <div class="leyenda">
              <span><i class="b-llega"></i>Llega</span><span><i class="b-com"></i>Comisión</span
              ><span><i class="b-iva"></i>IVA comisión</span
              ><span><i class="b-ret"></i>Retenciones / 4x1000</span>
            </div>
            <table class="desglose">
              <tr>
                <td>Valor de la venta</td>
                <td class="moneda">{{ pesos(r.M) }}</td>
              </tr>
              <tr>
                <td>Comisión ({{ medio()?.pct }} %)</td>
                <td class="moneda">− {{ pesos(r.porc) }}</td>
              </tr>
              @if (r.fijo) {
                <tr class="sub">
                  <td>Valor fijo por transacción</td>
                  <td class="moneda">− {{ pesos(r.fijo) }}</td>
                </tr>
              }
              @if (o().iva) {
                <tr>
                  <td>IVA de la comisión ({{ T.iva_comision }} %)</td>
                  <td class="moneda">− {{ pesos(r.iva) }}</td>
                </tr>
              }
              <tr class="total">
                <td>Costo de la plataforma</td>
                <td class="moneda">{{ pesos(r.cobra) }}</td>
              </tr>
              @if (o().rf) {
                <tr>
                  <td>Retefuente {{ T.retefuente }} % (anticipo)</td>
                  <td class="moneda">− {{ pesos(r.rf) }}</td>
                </tr>
              }
              @if (o().ri) {
                <tr>
                  <td>ReteIVA {{ T.reteiva }} % (anticipo)</td>
                  <td class="moneda">− {{ pesos(r.ri) }}</td>
                </tr>
              }
              @if (o().rc) {
                <tr>
                  <td>ReteICA {{ T.reteica }} ‰ (anticipo)</td>
                  <td class="moneda">− {{ pesos(r.rc) }}</td>
                </tr>
              }
              @if (o().gmf) {
                <tr>
                  <td>4x1000 al abonar</td>
                  <td class="moneda">− {{ pesos(r.gmf) }}</td>
                </tr>
              }
              <tr class="neto">
                <td>Le llega al comercio</td>
                <td class="moneda">{{ pesos(r.neto) }}</td>
              </tr>
            </table>
            <p class="formula">
              Comisión = {{ pesos(r.M) }} × {{ medio()?.pct }} % + {{ pesos(r.fijo) }} =
              {{ pesos(r.com) }}
            </p>
            <div class="inverso">
              <strong><mat-icon>swap_horiz</mat-icon> Al revés: ¿cuánto cobrar para recibir completo?</strong>
              <div>
                Quiero que me lleguen $
                <input
                  class="caja moneda"
                  inputmode="numeric"
                  [ngModel]="netoTexto()"
                  (ngModelChange)="netoTexto.set($event)"
                  aria-label="Valor que debe llegar"
                />
                → cobrar <strong class="moneda-inline">{{ pesos(bruto()) }}</strong>
                <span class="nota">(+ {{ pesos(bruto() - leerMonto(netoTexto())) }})</span>
              </div>
            </div>
          </section>
        }
      </div>

      <section class="tarjeta">
        <h3><mat-icon>balance</mat-icon> Comparativa de todos los medios para {{ pesos(monto()) }}</h3>
        <table class="tabla">
          <thead>
            <tr>
              <th></th>
              <th>Plataforma</th>
              <th>Medio de pago</th>
              <th>Tarifa</th>
              <th class="moneda">Comisión + IVA</th>
              <th>Costo</th>
              <th class="moneda">% efectivo</th>
              <th class="moneda">Le llega</th>
            </tr>
          </thead>
          <tbody>
            @for (c of comparativa(); track c.p + c.m.id; let i = $index; let ultimo = $last) {
              <tr
                [class.sel]="c.p === plataforma() && c.m.id === medio()?.id"
                (click)="elegirPlataforma(c.p); idMedio.set(c.m.id)"
              >
                <td>
                  @if (i === 0) {
                    <span class="etiqueta mejor">Más barato</span>
                  } @else if (ultimo) {
                    <span class="etiqueta peor">Más caro</span>
                  }
                </td>
                <td><span class="etiqueta" [attr.data-p]="c.p">{{ nombres[c.p] }}</span></td>
                <td>{{ c.m.nombre }}</td>
                <td>{{ tarifa(c.m) }}</td>
                <td class="moneda">{{ pesos(c.r.cobra) }}</td>
                <td>
                  <div class="mini"><div [style.width.%]="anchoComparativa(c.r.cobra)"></div></div>
                </td>
                <td class="moneda">{{ pct(c.r.pctEf) }}</td>
                <td class="moneda">{{ pesos(c.r.neto) }}</td>
              </tr>
            }
          </tbody>
        </table>
        <p class="nota">
          De menor a mayor costo, con los descuentos marcados arriba. Clic en una fila para verla en la
          calculadora.
        </p>
      </section>

      <section class="tarjeta">
        <h3><mat-icon>format_list_numbered</mat-icon> Ejemplos con montos reales: {{ medio()?.nombre }}</h3>
        <div class="ejemplos">
          @for (e of ejemplos(); track e.M) {
            <button type="button" class="ejemplo" (click)="elegirMonto(e.M)">
              <span class="m moneda-inline">{{ pesos(e.M) }}</span>
              <small>cobra {{ pesos(e.cobra) }} ({{ pct(e.pctEf) }})</small>
              <span class="l moneda-inline">llega {{ pesos(e.neto) }}</span>
            </button>
          }
        </div>
        <p class="nota">
          El valor fijo pesa más en las ventas pequeñas: por eso el % efectivo baja a medida que sube
          el monto.
        </p>
      </section>

      <form class="tarjeta" (ngSubmit)="guardar()">
        <h3>
          <mat-icon>sell</mat-icon> Planes y tarifas por plataforma
          <small>(antes de IVA, editables)</small>
        </h3>
        <div class="columnas">
          @for (p of plataformas; track p) {
            <div>
              <span class="etiqueta grande" [attr.data-p]="p">{{ nombres[p] }}</span>
              <table class="tabla edicion">
                <thead>
                  <tr>
                    <th>Medio de pago</th>
                    <th>Tipo</th>
                    <th class="moneda">%</th>
                    <th class="moneda">Fijo $</th>
                    <th>Nota</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (f of edicion()[p]; track $index; let i = $index) {
                    <tr>
                      <td>
                        <input class="caja" [name]="p + 'n' + i" maxlength="60" [(ngModel)]="f.nombre" />
                      </td>
                      <td>
                        <select class="caja" [name]="p + 'g' + i" [(ngModel)]="f.grupo">
                          @for (g of grupos; track g.valor) {
                            <option [value]="g.valor">{{ g.texto }}</option>
                          }
                        </select>
                      </td>
                      <td>
                        <input class="caja corta moneda" [name]="p + 'p' + i" inputmode="decimal" [(ngModel)]="f.pct" />
                      </td>
                      <td>
                        <input class="caja corta moneda" [name]="p + 'f' + i" inputmode="decimal" [(ngModel)]="f.fijo" />
                      </td>
                      <td>
                        <input class="caja" [name]="p + 'o' + i" maxlength="120" [(ngModel)]="f.nota" />
                      </td>
                      <td>
                        <button mat-icon-button type="button" matTooltip="Quitar" (click)="quitar(p, i)">
                          <mat-icon>delete</mat-icon>
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <button mat-button type="button" (click)="agregar(p)">
                <mat-icon>add_circle</mat-icon> Agregar medio de pago
              </button>
            </div>
          }
        </div>
        <h4>Impuestos y retenciones</h4>
        <div class="parametros">
          @for (x of parametros; track x.clave) {
            <label>
              {{ x.texto }}
              <span>
                <input class="caja corta moneda" [name]="x.clave" inputmode="decimal" [(ngModel)]="impuestos[x.clave]" />
                {{ x.unidad }}
              </span>
            </label>
          }
        </div>
        <div class="botones">
          @if (personalizadas()) {
            <button mat-button type="button" (click)="restaurar()">
              <mat-icon>restart_alt</mat-icon> Restaurar tarifas de referencia
            </button>
          }
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> Guardar tarifas
          </button>
        </div>
      </form>

      <section class="tarjeta notas">
        <h3><mat-icon>lightbulb</mat-icon> Cómo se calcula y qué tener en cuenta</h3>
        <ul>
          <li>
            <strong>Comisión</strong> = venta × % + valor fijo. Sobre la comisión se cobra
            <strong>IVA</strong>. Eso es lo que cuesta la plataforma.
          </li>
          <li>
            <strong>Retenciones</strong> (retefuente, reteIVA, reteICA): la plataforma las descuenta
            solo si su régimen lo exige y entrega el certificado. No es un gasto: se cruza en la
            declaración de renta, IVA e ICA.
          </li>
          <li>
            <strong>4x1000</strong>: lo cobra el banco al mover el dinero si la cuenta no está marcada
            como exenta. El QR Bold Pro ya lo incluye en su 1,5 %.
          </li>
          <li>
            <strong>Abonos</strong>: Wompi desembolsa al día hábil siguiente (sin costo a cuentas
            Bancolombia; a otros bancos puede tener costo). Bold abona al día siguiente; con la cuenta
            Bold el dinero puede quedar disponible el mismo día.
          </li>
          <li>
            <strong>Datáfono vs. QR</strong>: el QR suele ser varias veces más barato que la tarjeta.
          </li>
          <li>
            Las tarjetas internacionales y los planes por volumen tienen tarifas propias: agréguelas
            como un medio de pago más.
          </li>
        </ul>
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      --w: #6c3bd1;
      --b: #e8473a;
      --ok: #1a8f5a;
      --costo: #d2691e;
      --imp: #b8860b;
      --ret: #7a7f87;
    }
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.6rem 0.9rem;
      background: #fff8e6;
      border: 1px solid #f3dca0;
      color: #6b5300;
      font-size: 0.9rem;
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 1000px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    h3 small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    h4 {
      margin: 1rem 0 0.5rem;
    }
    .rotulo {
      display: block;
      margin: 0.8rem 0 0.35rem;
      font-size: 0.78rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--mat-sys-on-surface-variant);
    }
    .monto {
      display: flex;
      align-items: center;
      border: 2px solid var(--mat-sys-outline-variant);
      padding: 0.2rem 0.75rem;
      background: var(--mat-sys-surface);
    }
    .monto:focus-within {
      border-color: var(--mat-sys-primary);
    }
    .monto span {
      font-size: 1.5rem;
      color: var(--mat-sys-on-surface-variant);
      margin-right: 0.4rem;
    }
    .monto input {
      flex: 1;
      border: 0;
      outline: none;
      background: transparent;
      font-size: 1.7rem;
      font-weight: 700;
      text-align: right;
      font-variant-numeric: tabular-nums;
      color: inherit;
    }
    button.chip,
    button.plataforma,
    button.medio,
    button.ejemplo {
      font: inherit;
      color: inherit;
      cursor: pointer;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-top: 0.5rem;
    }
    .chip {
      padding: 0.2rem 0.65rem;
      font-size: 0.85rem;
      font-variant-numeric: tabular-nums;
    }
    .chip.on,
    .chip:hover {
      background: var(--mat-sys-on-surface);
      color: var(--mat-sys-surface);
    }
    .plataformas {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
    .plataforma {
      padding: 0.6rem;
      font-weight: 700;
      font-size: 1.05rem;
      border-width: 2px;
    }
    .plataforma[data-p='wompi'].on {
      border-color: var(--w);
      color: var(--w);
      background: color-mix(in srgb, var(--w) 8%, var(--mat-sys-surface));
    }
    .plataforma[data-p='bold'].on {
      border-color: var(--b);
      color: var(--b);
      background: color-mix(in srgb, var(--b) 8%, var(--mat-sys-surface));
    }
    .medios {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 0.5rem;
    }
    .medio {
      padding: 0.45rem 0.6rem;
      text-align: left;
      line-height: 1.3;
    }
    .medio b {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      font-size: 0.9rem;
    }
    .medio mat-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
      color: var(--mat-sys-on-surface-variant);
    }
    .medio small {
      color: var(--mat-sys-on-surface-variant);
    }
    .medio.on {
      border-color: var(--mat-sys-on-surface);
      box-shadow: inset 0 0 0 1px var(--mat-sys-on-surface);
    }
    .opciones {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0 0.75rem;
    }
    .nota {
      margin: 0.5rem 0 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .kpis {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.6rem;
      margin-bottom: 0.75rem;
    }
    .kpi {
      padding: 0.7rem 0.9rem;
    }
    .kpi small {
      display: block;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      opacity: 0.85;
    }
    .kpi strong {
      display: block;
      font-size: 1.6rem;
      text-align: left;
    }
    .kpi em {
      font-style: normal;
      font-size: 0.82rem;
    }
    .kpi.llega {
      background: color-mix(in srgb, var(--ok) 12%, var(--mat-sys-surface));
      color: #0f6b42;
    }
    .kpi.cobra {
      background: #fff1e6;
      color: #9a4a10;
    }
    .barra {
      display: flex;
      height: 14px;
      background: var(--mat-sys-surface-container-high);
      overflow: hidden;
    }
    .barra div {
      height: 100%;
    }
    .b-llega {
      background: var(--ok);
    }
    .b-com {
      background: var(--costo);
    }
    .b-iva {
      background: var(--imp);
    }
    .b-ret {
      background: var(--ret);
    }
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.9rem;
      margin: 0.35rem 0 0.75rem;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .leyenda i {
      display: inline-block;
      width: 10px;
      height: 10px;
      margin-right: 0.3rem;
      vertical-align: -1px;
    }
    .desglose {
      width: 100%;
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
    }
    .desglose td {
      padding: 0.3rem 0.2rem;
      border-bottom: 1px dashed var(--mat-sys-outline-variant);
    }
    .desglose .sub td {
      padding-left: 1rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .desglose .total td {
      font-weight: 700;
      border-bottom: 2px solid var(--mat-sys-on-surface);
    }
    .desglose .neto td {
      font-weight: 800;
      font-size: 1.1rem;
      color: #0f6b42;
      border-bottom: 0;
    }
    .formula {
      margin: 0.6rem 0;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-family: monospace;
      font-size: 0.82rem;
    }
    .inverso {
      padding: 0.6rem 0.8rem;
      border: 1px dashed var(--mat-sys-outline);
    }
    .inverso strong {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
    }
    .inverso > div {
      margin-top: 0.4rem;
    }
    .caja {
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      width: 100%;
      box-sizing: border-box;
    }
    .inverso .caja {
      width: 9rem;
    }
    .caja.corta {
      width: 6rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      font-variant-numeric: tabular-nums;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.45rem;
      border-bottom: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla th {
      font-size: 0.75rem;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    .tabla .moneda {
      text-align: right;
    }
    .tabla:not(.edicion) tbody tr {
      cursor: pointer;
    }
    .tabla tr.sel td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .etiqueta {
      display: inline-block;
      padding: 0.1rem 0.5rem;
      font-size: 0.72rem;
      font-weight: 700;
      color: #fff;
      background: var(--ret);
    }
    .etiqueta[data-p='wompi'] {
      background: var(--w);
    }
    .etiqueta[data-p='bold'] {
      background: var(--b);
    }
    .etiqueta.mejor {
      background: var(--ok);
    }
    .etiqueta.grande {
      font-size: 0.9rem;
      padding: 0.2rem 0.8rem;
      margin-bottom: 0.4rem;
    }
    .mini {
      min-width: 5rem;
      height: 8px;
      background: var(--mat-sys-surface-container-high);
    }
    .mini div {
      height: 100%;
      background: var(--costo);
    }
    .ejemplos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
      gap: 0.6rem;
    }
    .ejemplo {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      padding: 0.55rem 0.75rem;
      text-align: left;
    }
    .ejemplo:hover {
      border-color: var(--mat-sys-on-surface);
    }
    .ejemplo .m {
      font-weight: 700;
      font-size: 1.05rem;
    }
    .ejemplo .l {
      color: #0f6b42;
      font-weight: 700;
    }
    .ejemplo small {
      color: var(--mat-sys-on-surface-variant);
    }
    .parametros {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1rem;
    }
    .parametros label {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 0.875rem;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1rem;
    }
    .notas ul {
      margin: 0;
      padding-left: 1.2rem;
      line-height: 1.55;
      font-size: 0.9rem;
    }
  `,
})
export class TarifasPasarelasPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly pesos = pesos;
  protected readonly pct = pct;
  protected readonly leerMonto = leerMonto;
  protected readonly montos = MONTOS;
  protected readonly nombres = NOMBRES;
  protected readonly iconos = ICONOS;
  protected readonly grupos = GRUPOS;
  protected readonly parametros = PARAMETROS;
  protected readonly plataformas: Plataforma[] = ['wompi', 'bold'];

  protected readonly T = signal<TarifasPasarelas | null>(null);
  protected readonly personalizadas = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly monto = signal(355_000);
  protected readonly montoTexto = computed(() => this.monto().toLocaleString('es-CO'));
  protected readonly netoTexto = signal('355.000');
  protected readonly plataforma = signal<Plataforma>('wompi');
  protected readonly idMedio = signal<string | null>(null);
  protected readonly o = signal<OpcionesCalculo>({
    iva: true,
    rf: false,
    ri: false,
    rc: false,
    gmf: false,
  });

  protected readonly edicion = signal<Record<Plataforma, FilaEdicion[]>>({ wompi: [], bold: [] });
  protected impuestos: Record<string, string> = {};

  protected readonly medio = computed(() => {
    const lista = this.T()?.[this.plataforma()] ?? [];
    return lista.find((m) => m.id === this.idMedio()) ?? lista[0] ?? null;
  });
  protected readonly r = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? calcular(T, this.monto(), m, this.o()) : null;
  });
  protected readonly bruto = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? cobrarParaRecibir(T, leerMonto(this.netoTexto()), m, this.o()) : 0;
  });
  protected readonly comparativa = computed(() => {
    const T = this.T();
    if (!T) return [];
    return this.plataformas
      .flatMap((p) => T[p].map((m) => ({ p, m, r: calcular(T, this.monto(), m, this.o()) })))
      .sort((a, b) => a.r.cobra - b.r.cobra);
  });
  protected readonly ejemplos = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? MONTOS.map((M) => calcular(T, M, m, this.o())) : [];
  });

  async ngOnInit(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Respuesta>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private poner(r: Respuesta): void {
    this.T.set(r.tarifas);
    this.personalizadas.set(r.personalizadas);
    const filas = (l: MedioPasarela[]): FilaEdicion[] =>
      l.map((m) => ({
        nombre: m.nombre,
        grupo: m.grupo,
        pct: String(m.pct),
        fijo: String(m.fijo),
        nota: m.nota ?? '',
      }));
    this.edicion.set({ wompi: filas(r.tarifas.wompi), bold: filas(r.tarifas.bold) });
    this.impuestos = Object.fromEntries(PARAMETROS.map((x) => [x.clave, String(r.tarifas[x.clave])]));
  }

  protected tarifa(m: MedioPasarela): string {
    return `${m.pct ? pct(m.pct) : '0 %'}${m.fijo ? ` + ${pesos(m.fijo)}` : ''}`;
  }

  protected ancho(v: number): number {
    const M = this.monto();
    return M > 0 ? Math.max(0, (v / M) * 100) : 0;
  }

  protected anchoComparativa(v: number): number {
    const max = Math.max(...this.comparativa().map((c) => c.r.cobra), 1);
    return (v / max) * 100;
  }

  protected ponerMonto(texto: string): void {
    this.monto.set(leerMonto(texto));
  }

  protected elegirMonto(M: number): void {
    this.monto.set(M);
  }

  protected elegirPlataforma(p: Plataforma): void {
    if (this.plataforma() !== p) {
      this.plataforma.set(p);
      this.idMedio.set(null);
    }
  }

  protected opcion(clave: keyof OpcionesCalculo, valor: boolean): void {
    this.o.update((o) => ({ ...o, [clave]: valor }));
  }

  protected agregar(p: Plataforma): void {
    this.edicion.update((e) => ({
      ...e,
      [p]: [...e[p], { nombre: '', grupo: 'tarjeta', pct: '0', fijo: '0', nota: '' }],
    }));
  }

  protected quitar(p: Plataforma, i: number): void {
    this.edicion.update((e) => ({ ...e, [p]: e[p].filter((_, j) => j !== i) }));
  }

  private async hacer(peticion: () => Promise<Respuesta>, mensaje: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardar(): Promise<void> {
    const cuerpo = { ...this.edicion(), ...this.impuestos };
    return this.hacer(() => firstValueFrom(this.http.put<Respuesta>(BASE, cuerpo)), 'Tarifas guardadas.');
  }

  protected async restaurar(): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Restaurar tarifas de referencia',
      mensaje: '¿Volver a las tarifas de referencia? Se pierden las tarifas personalizadas.',
      aceptar: 'Restaurar',
      peligro: true,
    });
    if (!si) return;
    await this.hacer(
      () => firstValueFrom(this.http.post<Respuesta>(`${BASE}/restaurar`, {})),
      'Se restauraron las tarifas de referencia.',
    );
  }
}
