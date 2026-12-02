import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';

type Secreto = 'llave_privada' | 'secreto_eventos' | 'secreto_integridad';
interface Configuracion {
  sucursal: number;
  existe: boolean;
  ambiente: string;
  llavePublica: string;
  guardadas: Record<Secreto, boolean>;
  activo: boolean;
  modo_qr: string;
  qrFijo: string;
  tolerancia_qr_fijo: number;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: boolean;
  impresion_mostrar_total: boolean;
  impresion_texto_pie: string;
}
interface Pantalla {
  sucursalesActivas: boolean;
  sucursales: Array<{ id: number; nombre: string; ambiente: string | null; completas: boolean; activo: boolean }>;
  configuracion: Configuracion;
  metodos: Array<{
    ref: string;
    nombre: string;
    categorias: string;
    medioPagoDian: string | null;
    cuentaContable: string;
    cerrada: boolean;
  }>;
  faltantes: string[];
  sinCategoria: string[];
  nombreEmpresa: string;
  avisos?: string[];
}

const BASE = '/api/web/configuracion-pos/wompi';
const SECRETOS: Array<{ clave: Secreto; campo: string; texto: string; prefijo: string }> = [
  { clave: 'llave_privada', campo: 'llavePrivada', texto: 'Llave privada', prefijo: 'prv_test_… / prv_prod_…' },
  { clave: 'secreto_eventos', campo: 'secretoEventos', texto: 'Secreto de eventos', prefijo: 'test_events_… / prod_events_…' },
  {
    clave: 'secreto_integridad',
    campo: 'secretoIntegridad',
    texto: 'Secreto de integridad',
    prefijo: 'test_integrity_… / prod_integrity_…',
  },
];

/**
 * Wompi / NEQUI (reemplaza integrospos/admin/wompi.php): llaves y secretos (no se muestran: vacío =
 * se conservan), ambiente, activo, modo del QR, QR fijo e impresión de la tirilla, global o por
 * sucursal, con vista previa de la tirilla y los métodos de pago Wompi registrados.
 */
@Component({
  selector: 'erp-wompi-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (errores().length > 0) {
      <div class="error" role="alert">
        @for (e of errores(); track $index) {
          <p><mat-icon>error</mat-icon> {{ e }}</p>
        }
      </div>
    }
    @if (p(); as p) {
      @if (p.sucursalesActivas) {
        <section class="tarjeta">
          <h3>Sucursales <small>Wompi / NEQUI se configura por sucursal</small></h3>
          <table class="tabla">
            <thead>
              <tr><th>Sucursal</th><th>Ambiente</th><th>Llaves completas</th><th>Activo</th></tr>
            </thead>
            <tbody>
              @for (s of p.sucursales; track s.id) {
                <tr class="clic" [class.sel]="s.id === f.sucursal" (click)="cargar(s.id)">
                  <td>{{ s.nombre }}</td>
                  <td>{{ s.ambiente ?? 'Sin configurar' }}</td>
                  <td>{{ s.ambiente ? (s.completas ? 'Sí' : 'No') : '' }}</td>
                  <td>{{ s.activo ? 'Sí' : 'No' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
      <form (ngSubmit)="guardar()">
        <div class="rejilla">
          <section class="tarjeta">
            <h3>{{ p.sucursalesActivas ? 'Sucursal: ' + nombreSucursal() : 'Configuración global' }}</h3>
            <mat-form-field>
              <mat-label>Ambiente</mat-label>
              <mat-select name="ambiente" [(ngModel)]="f.ambiente">
                <mat-option value="sandbox">Sandbox (pruebas)</mat-option>
                <mat-option value="produccion">Producción</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Llave pública</mat-label>
              <input matInput name="publica" autocomplete="off" placeholder="pub_test_… / pub_prod_…" [(ngModel)]="f.llavePublica" />
            </mat-form-field>
            @for (s of secretos; track s.clave) {
              <mat-form-field>
                <mat-label>{{ s.texto }}</mat-label>
                <input
                  matInput
                  type="password"
                  autocomplete="new-password"
                  [name]="s.campo"
                  [placeholder]="f.guardadas[s.clave] ? 'Guardada: escriba otra para cambiarla' : s.prefijo"
                  [(ngModel)]="secretosNuevos[s.clave]"
                />
                @if (f.guardadas[s.clave]) {
                  <mat-hint><mat-icon class="mini">lock</mat-icon> Guardada cifrada</mat-hint>
                }
              </mat-form-field>
            }
            <mat-slide-toggle name="activo" [(ngModel)]="f.activo">Activo</mat-slide-toggle>
          </section>

          <section class="tarjeta">
            <h3>Modo del QR</h3>
            <mat-form-field>
              <mat-label>Modo del QR</mat-label>
              <mat-select name="modo" [ngModel]="modo()" (ngModelChange)="modo.set($event); f.modo_qr = $event">
                <mat-option value="DINAMICO">Dinámico (un QR por cobro)</mat-option>
                <mat-option value="FIJO">Fijo (QR estático del comercio)</mat-option>
              </mat-select>
            </mat-form-field>
            @if (modo() === 'FIJO') {
              <div class="qr">
                @if (qrVista(); as q) {
                  @if (q.startsWith('data:image/')) {
                    <img [src]="q" alt="QR fijo" />
                  } @else {
                    <p class="texto-qr"><span>Texto guardado:</span> {{ q }}</p>
                  }
                }
                <div>
                  <input #archivo type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden (change)="elegirImagen(archivo)" />
                  <button mat-stroked-button type="button" (click)="archivo.click()">
                    <mat-icon>upload</mat-icon> Imagen del QR
                  </button>
                  <small>PNG, JPG, GIF o WebP (máx. 1 MB)</small>
                  @if (f.qrFijo || imagen()) {
                    <mat-checkbox name="quitar" [(ngModel)]="quitarQr">Quitar el QR guardado</mat-checkbox>
                  }
                </div>
              </div>
              <mat-form-field>
                <mat-label>O el texto del QR</mat-label>
                <input matInput name="qrTexto" placeholder="Vacío = no cambia" [(ngModel)]="qrTexto" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Tolerancia del QR fijo (pesos)</mat-label>
                <input matInput class="moneda" name="tolerancia" inputmode="numeric" [(ngModel)]="f.tolerancia_qr_fijo" />
                <mat-hint>Diferencia aceptada entre lo pagado y lo cobrado (con 2 se acepta $1).</mat-hint>
              </mat-form-field>
            }
          </section>

          <section class="tarjeta">
            <h3>Impresión de la tirilla del QR</h3>
            <mat-form-field>
              <mat-label>Impresión</mat-label>
              <mat-select name="impresion" [(ngModel)]="f.impresion_modo">
                <mat-option value="NO">No imprimir</mat-option>
                <mat-option value="BOTON">Con botón</mat-option>
                <mat-option value="AUTO">Automática</mat-option>
              </mat-select>
            </mat-form-field>
            <div class="fila">
              <mat-form-field>
                <mat-label>Tamaño del QR (3 a 8)</mat-label>
                <input matInput class="moneda" name="tamano" inputmode="numeric" [(ngModel)]="f.impresion_tamano_qr" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Líneas arriba (0 a 10)</mat-label>
                <input matInput class="moneda" name="arriba" inputmode="numeric" [(ngModel)]="f.impresion_lineas_arriba" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Líneas al final (0 a 10)</mat-label>
                <input matInput class="moneda" name="final" inputmode="numeric" [(ngModel)]="f.impresion_lineas_final" />
              </mat-form-field>
            </div>
            <mat-checkbox name="cliente" [(ngModel)]="f.impresion_mostrar_cliente">Mostrar el cliente</mat-checkbox>
            <mat-checkbox name="total" [(ngModel)]="f.impresion_mostrar_total">Mostrar el total</mat-checkbox>
            <mat-form-field>
              <mat-label>Texto al pie</mat-label>
              <input matInput name="pie" maxlength="255" placeholder="Opcional" [(ngModel)]="f.impresion_texto_pie" />
            </mat-form-field>
          </section>

          <section class="tarjeta">
            <h3>Vista previa de la tirilla <small>(referencial)</small></h3>
            @if (f.impresion_modo === 'NO') {
              <p class="nota centro">Con "No imprimir" no sale tirilla del QR.</p>
            } @else {
              <div class="tirilla">
                @for (l of lineas(+f.impresion_lineas_arriba); track $index) {
                  <br />
                }
                <strong>{{ p.nombreEmpresa }}</strong>
                <div>Pague con QR</div>
                @if (f.impresion_mostrar_cliente) {
                  <div class="par"><span>Cliente:</span><span>CONSUMIDOR FINAL</span></div>
                }
                <div class="codigo" [style.font-size.px]="12 * (+f.impresion_tamano_qr || 3)">
                  <mat-icon [style.font-size.px]="12 * (+f.impresion_tamano_qr || 3)" [style.width.px]="12 * (+f.impresion_tamano_qr || 3)" [style.height.px]="12 * (+f.impresion_tamano_qr || 3)">qr_code_2</mat-icon>
                </div>
                @if (f.impresion_mostrar_total) {
                  <div class="par"><strong>Total:</strong><strong>$ 25.000</strong></div>
                }
                @if (f.impresion_texto_pie) {
                  <div class="pie">{{ f.impresion_texto_pie }}</div>
                }
                @for (l of lineas(+f.impresion_lineas_final); track $index) {
                  <br />
                }
              </div>
            }
          </section>
        </div>
        <div class="botones">
          <button mat-flat-button type="submit" [disabled]="ocupado()"><mat-icon>save</mat-icon> Guardar</button>
        </div>
      </form>

      <section class="tarjeta">
        <h3>Métodos de pago Wompi</h3>
        <table class="tabla">
          <thead>
            <tr>
              <th>Código</th><th>Nombre en caja</th><th>Categorías</th><th>Medio de pago DIAN</th>
              <th>Cuenta contable</th><th>Estado</th>
            </tr>
          </thead>
          <tbody>
            @for (m of p.metodos; track m.ref) {
              <tr>
                <td>{{ m.ref }}</td>
                <td>{{ m.nombre }}</td>
                <td>{{ m.categorias }}</td>
                <td>{{ m.medioPagoDian ?? 'Sin definir' }}</td>
                <td [class.alerta]="!m.cuentaContable">{{ m.cuentaContable || 'Sin cuenta contable' }}</td>
                <td>{{ m.cerrada ? 'Cerrada' : 'Abierta' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="nota">No hay métodos de pago Wompi registrados.</td></tr>
            }
          </tbody>
        </table>
        @if (p.faltantes.length > 0 || p.sinCategoria.length > 0) {
          <p class="aviso">
            <mat-icon>warning</mat-icon>
            Faltan métodos de pago Wompi ({{ p.faltantes.concat(p.sinCategoria).join(', ') }}). Regístrelos
            en el ERP actual: Wompi / NEQUI → "Registrar métodos de pago Wompi".
          </p>
        } @else {
          <p class="nota">Todos los métodos de pago Wompi están registrados.</p>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error p,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0.2rem 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: #7a4a00;
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 1000px) {
      .rejilla {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    h3 small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      gap: 0 0.75rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 0;
    }
    .mini {
      font-size: 14px;
      width: 14px;
      height: 14px;
      vertical-align: -2px;
    }
    .qr {
      display: flex;
      gap: 0.75rem;
      align-items: flex-start;
      margin-bottom: 0.75rem;
    }
    .qr img {
      max-width: 120px;
      max-height: 120px;
      padding: 4px;
      background: #fff;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .qr > div {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
    }
    .texto-qr {
      overflow-wrap: anywhere;
      margin: 0;
    }
    .texto-qr span,
    .nota,
    small {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
    .centro {
      text-align: center;
      padding: 2rem 0;
    }
    .tirilla {
      align-self: center;
      width: 16rem;
      padding: 0.6rem 0.8rem;
      background: #fff;
      color: #111;
      border: 1px dashed #bbb;
      font-family: monospace;
      font-size: 0.82rem;
      text-align: center;
    }
    .tirilla .par {
      display: flex;
      justify-content: space-between;
    }
    .tirilla .codigo {
      margin: 0.4rem 0;
    }
    .tirilla .pie {
      margin-top: 0.4rem;
      overflow-wrap: anywhere;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      margin-top: 1rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla tr.clic {
      cursor: pointer;
    }
    .tabla tr.sel td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
      font-weight: 600;
    }
    .alerta {
      color: var(--mat-sys-error);
    }
  `,
})
export class WompiPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  protected readonly secretos = SECRETOS;
  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly errores = signal<string[]>([]);
  protected readonly modo = signal('DINAMICO');
  protected readonly imagen = signal<File | null>(null);
  private readonly imagenVista = signal<string | null>(null);
  protected f: Configuracion = {} as Configuracion;
  protected secretosNuevos: Record<Secreto, string> = {
    llave_privada: '',
    secreto_eventos: '',
    secreto_integridad: '',
  };
  protected qrTexto = '';
  protected quitarQr = false;

  protected readonly qrVista = computed(() => this.imagenVista() ?? this.p()?.configuracion.qrFijo ?? '');
  protected readonly nombreSucursal = computed(
    () => this.p()?.sucursales.find((s) => s.id === this.p()?.configuracion.sucursal)?.nombre ?? '',
  );

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected lineas(n: number): number[] {
    return Array.from({ length: Math.max(0, Math.min(10, n || 0)) });
  }

  private poner(p: Pantalla): void {
    this.p.set(p);
    this.f = { ...p.configuracion };
    this.modo.set(p.configuracion.modo_qr);
    this.secretosNuevos = { llave_privada: '', secreto_eventos: '', secreto_integridad: '' };
    this.qrTexto = '';
    this.quitarQr = false;
    this.imagen.set(null);
    this.imagenVista.set(null);
  }

  protected async cargar(sucursal?: number): Promise<void> {
    this.errores.set([]);
    try {
      const q = sucursal !== undefined ? `?sucursal=${sucursal}` : '';
      this.poner(await firstValueFrom(this.http.get<Pantalla>(`${BASE}${q}`)));
    } catch (e) {
      this.errores.set([mensajeDeError(e)]);
    }
  }

  protected elegirImagen(entrada: HTMLInputElement): void {
    const archivo = entrada.files?.[0] ?? null;
    this.imagen.set(archivo);
    if (!archivo) return;
    const lector = new FileReader();
    lector.onload = () => this.imagenVista.set(typeof lector.result === 'string' ? lector.result : null);
    lector.readAsDataURL(archivo);
  }

  protected async guardar(): Promise<void> {
    const f = this.f;
    const datos = {
      sucursal: f.sucursal,
      ambiente: f.ambiente,
      activo: f.activo,
      llavePublica: f.llavePublica,
      llavePrivada: this.secretosNuevos.llave_privada,
      secretoEventos: this.secretosNuevos.secreto_eventos,
      secretoIntegridad: this.secretosNuevos.secreto_integridad,
      modo_qr: f.modo_qr,
      tolerancia_qr_fijo: String(f.tolerancia_qr_fijo ?? ''),
      impresion_modo: f.impresion_modo,
      impresion_tamano_qr: String(f.impresion_tamano_qr ?? ''),
      impresion_lineas_arriba: String(f.impresion_lineas_arriba ?? ''),
      impresion_lineas_final: String(f.impresion_lineas_final ?? ''),
      impresion_mostrar_cliente: f.impresion_mostrar_cliente,
      impresion_mostrar_total: f.impresion_mostrar_total,
      impresion_texto_pie: f.impresion_texto_pie ?? '',
      qrFijoTexto: this.qrTexto,
      qrFijoQuitar: this.quitarQr,
    };
    const formulario = new FormData();
    formulario.append('datos', JSON.stringify(datos));
    const img = this.imagen();
    if (img) formulario.append('qrImagen', img);
    this.ocupado.set(true);
    this.errores.set([]);
    try {
      const r = await firstValueFrom(this.http.post<Pantalla>(BASE, formulario));
      this.poner(r);
      this.aviso.open('Configuración de Wompi guardada.', 'Cerrar', { duration: 4000 });
      if (r.avisos?.length) this.errores.set(r.avisos);
    } catch (e) {
      const cuerpo = (e as { error?: { errores?: string[] } }).error;
      this.errores.set(cuerpo?.errores?.length ? cuerpo.errores : [mensajeDeError(e)]);
    } finally {
      this.ocupado.set(false);
    }
  }
}
