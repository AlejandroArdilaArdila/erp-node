import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { CategoriasApi } from '../categorias/categorias-api';
import { StockApi } from '../stock/stock-api';
import {
  ConfigTiendaApi,
  type ConfiguracionTienda,
  type DatosConfiguracionTienda,
} from './tienda-api';

interface Opcion {
  id: number;
  texto: string;
}

type Prueba = { ok: boolean; mensaje: string; avisos: string[] } | null;

/**
 * Tienda en línea · Configuración (custom/integrosecommerce/admin/setup.php): conexión con la
 * tienda, qué se envía de los productos y de los clientes. "Probar conexión" solo consulta la API
 * de la tienda; el envío lo sigue haciendo la tarea programada del ERP actual.
 */
@Component({
  selector: 'erp-config-tienda',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>tune</mat-icon> Configuración de la tienda</h1>
      <div class="acciones-cabecera">
        <button mat-stroked-button erpAtajo="P" [disabled]="ocupado() || !config()?.tieneClave" (click)="probar()">
          <mat-icon>cable</mat-icon> Probar conexión
        </button>
        <button mat-flat-button erpAtajo="G" [disabled]="ocupado() || !config()" (click)="guardar()">
          <mat-icon>save</mat-icon> Guardar
        </button>
      </div>
    </header>

    @if (error(); as e) {
      <p class="error">{{ e }}</p>
    }
    @if (prueba(); as p) {
      <div class="prueba" [class.mal]="!p.ok">
        <mat-icon>{{ p.ok ? 'check_circle' : 'error' }}</mat-icon>
        <div>
          <span>{{ p.mensaje }}</span>
          @for (a of p.avisos; track a) {
            <span class="aviso">{{ a }}</span>
          }
        </div>
      </div>
    }

    @if (config(); as c) {
      <div class="paneles">
        <section class="panel">
          <h2><mat-icon>lan</mat-icon> Conexión</h2>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Dirección de la tienda</mat-label>
            <input matInput erpAtajo="D" [(ngModel)]="datos.url" placeholder="https://mi-tienda.co" maxlength="255" />
            <mat-hint>Solo el dominio; se agrega /api/integracion/v1.</mat-hint>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Clave de API</mat-label>
            <input
              matInput
              erpAtajo="C"
              type="password"
              autocomplete="new-password"
              [(ngModel)]="datos.clave"
              maxlength="255"
              [placeholder]="c.tieneClave ? '•••••••• (guardada)' : 'i365_…'"
            />
            <mat-hint>
              {{ c.tieneClave ? 'En blanco conserva la clave guardada.' : 'Sin clave guardada.' }}
              En la tienda: Configuración → Claves de API, con los alcances clientes, productos y promociones.
            </mat-hint>
          </mat-form-field>
          <mat-slide-toggle [(ngModel)]="datos.habilitado">
            Sincronización activa (la tarea programada también la exige)
          </mat-slide-toggle>
          <mat-slide-toggle [(ngModel)]="datos.pausado">
            En pausa: los cambios se anotan en la cola pero no se envían (para cargues masivos)
          </mat-slide-toggle>
        </section>

        <section class="panel">
          <h2><mat-icon>inventory_2</mat-icon> Productos</h2>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Categoría de e-commerce</mat-label>
            <mat-select erpAtajo="R" [(ngModel)]="datos.categoriaRaiz">
              <mat-option [value]="null">Cualquier categoría</mat-option>
              @for (o of categorias(); track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
            <mat-hint>Solo se publican productos dentro de esta categoría, marcados "E-Commerce" y en venta.</mat-hint>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Categoría excluida</mat-label>
            <mat-select [(ngModel)]="datos.categoriaExcluir">
              <mat-option [value]="null">Ninguna</mat-option>
              @for (o of categorias(); track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Categoría de la tienda por defecto</mat-label>
            @if (categoriasTienda(); as lista) {
              <mat-select [(ngModel)]="datos.categoriaDefecto">
                <mat-option value="">Ninguna (no crear el producto)</mat-option>
                @for (a of lista; track a.slug) {
                  <mat-option [value]="a.slug">{{ a.nombre }}</mat-option>
                }
              </mat-select>
            } @else {
              <input matInput [(ngModel)]="datos.categoriaDefecto" placeholder="por-clasificar" maxlength="100" />
            }
            <mat-hint>
              Para crear un producto cuya categoría no está asociada.
              @if (!categoriasTienda()) {
                (Slug: sin conexión con la tienda no se puede listar.)
              }
            </mat-hint>
          </mat-form-field>
          <div class="grupo">
            <span class="titulo-grupo">Campos que se envían</span>
            <div class="casillas">
              @for (f of c.camposDisponibles; track f.valor) {
                <mat-checkbox [checked]="datos.campos.includes(f.valor)" (change)="alternarCampo(f.valor, $event.checked)">
                  {{ f.etiqueta }}
                </mat-checkbox>
              }
            </div>
            <span class="ayuda">Lo que no se marque se administra en el panel de la tienda.</span>
          </div>
          <div class="fila">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>IVA 0 % en la tienda</mat-label>
              <mat-select [(ngModel)]="datos.ivaCero">
                <mat-option value="exento">Exento</mat-option>
                <mat-option value="0">0 %</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="corto">
              <mat-label>Máximo de imágenes</mat-label>
              <input matInput type="number" min="1" max="10" [(ngModel)]="datos.maxImagenes" />
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="corto">
              <mat-label>Prefijo del externalId</mat-label>
              <input matInput [(ngModel)]="datos.prefijo" maxlength="20" [readonly]="c.prefijoEnUso" />
              <mat-hint>
                {{ c.prefijoEnUso ? 'En uso en la tienda: no se puede cambiar.' : datos.prefijo + '-{id}' }}
              </mat-hint>
            </mat-form-field>
          </div>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Bodegas para el stock</mat-label>
            <mat-select erpAtajo="B" multiple [(ngModel)]="datos.bodegas" placeholder="Todas las bodegas">
              @for (b of bodegas(); track b.id) {
                <mat-option [value]="b.id">{{ b.texto }}</mat-option>
              }
            </mat-select>
            <mat-hint>Vacío = stock total. Solo aplica si se envía el campo "Stock".</mat-hint>
          </mat-form-field>
          <mat-slide-toggle [(ngModel)]="datos.controlarStock">No vender sin existencias</mat-slide-toggle>
          <mat-slide-toggle [(ngModel)]="datos.exigirImagen">
            Exigir imagen para crear el producto en la tienda
          </mat-slide-toggle>
        </section>

        <section class="panel">
          <h2><mat-icon>group</mat-icon> Clientes</h2>
          <mat-slide-toggle [(ngModel)]="datos.contactoDocTercero">
            Enviar el documento del tercero con cada contacto
          </mat-slide-toggle>
          <p class="ayuda">
            Así los pedidos de los contactos llegan al ERP a nombre de su empresa. Se envían los terceros
            marcados "Sincronizar a Ecommerce" y los contactos con correo marcados como clientes de la
            tienda. Las contraseñas nunca se envían.
          </p>
          <h2><mat-icon>schedule_send</mat-icon> Envío</h2>
          <p class="ayuda">
            Los cambios quedan en una cola y la tarea programada del ERP actual los envía cada pocos
            minutos y reintenta los errores de conexión. La cola y la última ejecución se ven en
            Tienda en línea → Productos a sincronizar.
          </p>
        </section>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon,
    h2 mat-icon {
      color: var(--mat-sys-primary);
    }
    .acciones-cabecera {
      display: flex;
      gap: 0.5rem;
      margin-left: auto;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .prueba {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--mat-sys-primary);
    }
    .prueba.mal {
      border-color: var(--mat-sys-error);
      color: var(--mat-sys-error);
    }
    .prueba div {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .aviso {
      color: var(--mat-sys-error);
      font-size: 0.85rem;
    }
    .paneles {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(26rem, 1fr));
      gap: 0.75rem;
      align-items: start;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    h2 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 1.05rem;
    }
    .ayuda {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .grupo {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .titulo-grupo {
      font-size: 0.85rem;
      font-weight: 500;
    }
    .casillas {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .fila mat-form-field {
      flex: 1 1 10rem;
    }
  `,
})
export class ConfigTienda {
  private readonly api = inject(ConfigTiendaApi);
  private readonly categoriasApi = inject(CategoriasApi);
  private readonly stockApi = inject(StockApi);
  private readonly aviso = inject(MatSnackBar);

  readonly config = signal<ConfiguracionTienda | null>(null);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly prueba = signal<Prueba>(null);
  readonly categorias = signal<Opcion[]>([]);
  readonly bodegas = signal<Opcion[]>([]);
  readonly categoriasTienda = signal<Array<{ slug: string; nombre: string }> | null>(null);

  datos: DatosConfiguracionTienda = {
    url: '',
    clave: '',
    habilitado: false,
    pausado: false,
    categoriaRaiz: null,
    categoriaExcluir: null,
    categoriaDefecto: '',
    campos: [],
    ivaCero: 'exento',
    bodegas: [],
    controlarStock: false,
    exigirImagen: false,
    maxImagenes: 5,
    prefijo: 'ERP',
    contactoDocTercero: false,
  };

  constructor() {
    void this.cargar();
    void this.cargarListas();
  }

  private async cargar(): Promise<void> {
    try {
      const c = await this.api.configuracion();
      const { tieneClave: _t, camposDisponibles: _d, prefijoEnUso: _p, ...resto } = c;
      this.datos = { ...resto, campos: [...c.campos], bodegas: [...c.bodegas], clave: '' };
      this.error.set(null);
      this.config.set(c);
      if (c.tieneClave && c.url !== '') {
        const r = await this.api.categoriasTienda().catch(() => null);
        this.categoriasTienda.set(r?.categorias ?? null);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Categorías de productos del ERP (con su ruta) y bodegas abiertas. */
  private async cargarListas(): Promise<void> {
    const [cats, bodegas] = await Promise.all([
      this.categoriasApi.arbol('producto').catch(() => []),
      this.stockApi.listaBodegas().catch(() => []),
    ]);
    const porId = new Map(cats.map((c) => [c.id, c]));
    const ruta = (id: number): string => {
      const partes: string[] = [];
      let actual = porId.get(id);
      for (let i = 0; actual && i < 20; i++) {
        partes.unshift(actual.nombre);
        actual = actual.idPadre ? porId.get(actual.idPadre) : undefined;
      }
      return partes.join(' › ');
    };
    this.categorias.set(
      cats.map((c) => ({ id: c.id, texto: ruta(c.id) })).sort((a, b) => a.texto.localeCompare(b.texto)),
    );
    this.bodegas.set(
      bodegas
        .filter((b) => b.estado === 1)
        .map((b) => ({ id: b.id, texto: b.ref }))
        .sort((a, b) => a.texto.localeCompare(b.texto)),
    );
  }

  alternarCampo(campo: string, marcado: boolean): void {
    const resto = this.datos.campos.filter((c) => c !== campo);
    this.datos.campos = marcado ? [...resto, campo] : resto;
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardar();
  }

  async guardar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.guardar({ ...this.datos, maxImagenes: Number(this.datos.maxImagenes) });
      this.aviso.open([r.mensaje, ...r.avisos].join(' '), 'Cerrar', { duration: 6000 });
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  async probar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.prueba.set(null);
    try {
      this.prueba.set(await this.api.probar());
    } catch (e) {
      this.prueba.set({ ok: false, mensaje: mensajeDeError(e), avisos: [] });
    } finally {
      this.ocupado.set(false);
    }
  }
}
