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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { CorreoApi, type CuentaCorreo, type EstadoCorreo, type ProveedorCorreo } from './correo-api';

interface Formulario {
  proveedor: ProveedorCorreo;
  nombre: string;
  remitente: string;
  nombreRemitente: string;
  responderA: string;
  activa: boolean;
  servidor: string;
  puerto: number;
  seguridad: 'ninguna' | 'starttls' | 'ssl';
  usuario: string;
  clave: string;
  tenant: string;
  clienteId: string;
  secreto: string;
  credencial: string;
}

const VACIO: Formulario = {
  proveedor: 'graph',
  nombre: '',
  remitente: '',
  nombreRemitente: '',
  responderA: '',
  activa: true,
  servidor: '',
  puerto: 587,
  seguridad: 'starttls',
  usuario: '',
  clave: '',
  tenant: '',
  clienteId: '',
  secreto: '',
  credencial: '',
};

const PROVEEDORES: Array<{ id: ProveedorCorreo; nombre: string; detalle: string }> = [
  { id: 'graph', nombre: 'Microsoft 365', detalle: 'Graph · aplicación de la organización' },
  { id: 'google', nombre: 'Google Workspace', detalle: 'Gmail API · cuenta de servicio' },
  { id: 'smtp', nombre: 'SMTP', detalle: 'Cualquier servidor de correo' },
];

/**
 * Administración · Correo: las cuentas desde las que el ERP envía documentos (SMTP, Microsoft 365
 * con Graph o Google Workspace con la API de Gmail), la cuenta por defecto, desde qué cuenta sale
 * cada tipo de documento y el correo de prueba. Solo administradores.
 *
 * Atajos: N nueva cuenta; en el panel G (o Ctrl+S) guardar, P enviar la prueba.
 */
@Component({
  selector: 'erp-cuentas-correo',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <div class="titulo">
        <h1><mat-icon>forward_to_inbox</mat-icon> Correo</h1>
        <p>Cuentas desde las que el ERP envía facturas, recibos, egresos y demás documentos.</p>
      </div>
      <button
        mat-flat-button
        type="button"
        erpAtajo="N"
        [disabled]="!estado()?.instalado"
        (click)="nueva()"
      >
        <mat-icon>add</mat-icon> Nueva cuenta
      </button>
    </header>

    @if (error(); as e) {
      <div class="aviso error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (estado(); as est) {
      @if (!est.instalado) {
        <div class="aviso error" role="alert">
          <mat-icon>storage</mat-icon>
          Faltan las tablas del correo en la base. Hay que correr el script
          <code>{{ est.script }}</code> antes de configurarlo.
        </div>
      } @else {
        <section class="bloque">
          <h2>Cuentas de envío</h2>
          @if (est.cuentas.length === 0) {
            <div class="vacio">
              <mat-icon>mark_email_unread</mat-icon>
              <div>
                <strong>Todavía no hay cuentas.</strong>
                <span>
                  Agregue la primera: queda por defecto y desde ella salen todos los documentos
                  que no tengan una cuenta propia.
                </span>
              </div>
              <button mat-stroked-button type="button" (click)="nueva()">
                <mat-icon>add</mat-icon> Nueva cuenta
              </button>
            </div>
          }
          <div class="tarjetas">
            @for (c of est.cuentas; track c.id) {
              <article
                class="tarjeta"
                [class]="'tarjeta ' + c.proveedor"
                [class.inactiva]="!c.activa"
                [class.elegida]="editando()?.id === c.id"
                tabindex="0"
                (click)="editar(c)"
                (keydown.enter)="editar(c)"
              >
                <div class="arriba">
                  <span class="logo">
                  @if (c.proveedor === 'smtp') {
                    <mat-icon>dns</mat-icon>
                  } @else {
                    {{ siglas(c.proveedor) }}
                  }
                </span>
                  <div class="nombres">
                    <h3>{{ c.nombre }}</h3>
                    <span class="proveedor">{{ c.proveedorNombre }}</span>
                  </div>
                  @if (c.porDefecto) {
                    <span class="sello defecto"><mat-icon>star</mat-icon> Por defecto</span>
                  }
                  @if (!c.activa) {
                    <span class="sello apagada">Inactiva</span>
                  }
                </div>
                <div class="remitente">
                  <mat-icon>alternate_email</mat-icon>
                  <span>
                    @if (c.nombreRemitente) {
                      <strong>{{ c.nombreRemitente }}</strong> ·
                    }
                    {{ c.remitente }}
                  </span>
                </div>
                <div class="prueba" [class.ok]="c.pruebaOk === true" [class.mal]="c.pruebaOk === false">
                  <mat-icon>{{
                    c.pruebaOk === true ? 'check_circle' : c.pruebaOk === false ? 'cancel' : 'help'
                  }}</mat-icon>
                  <span>
                    @if (c.pruebaOk === true) {
                      Prueba enviada el {{ fecha(c.ultimaPrueba) }}
                    } @else if (c.pruebaOk === false) {
                      <span class="error-prueba" [matTooltip]="c.ultimoError">Falló la prueba: {{ c.ultimoError }}</span>
                    } @else {
                      Sin probar
                    }
                  </span>
                </div>
                <div class="envia">
                  <span class="rotulo">Envía</span>
                  @if (c.tipos.length > 0) {
                    @for (t of c.tipos; track t) {
                      <span class="chip">{{ nombreTipo(t) }}</span>
                    }
                  }
                  @if (c.porDefecto) {
                    <span class="chip suave">Lo que no tenga cuenta propia</span>
                  } @else if (c.tipos.length === 0) {
                    <span class="chip suave">Nada asignado todavía</span>
                  }
                </div>
                <div class="acciones" (click)="$event.stopPropagation()">
                  <button mat-button type="button" (click)="abrirPrueba(c)">
                    <mat-icon>send</mat-icon> Probar
                  </button>
                  @if (!c.porDefecto && c.activa) {
                    <button mat-button type="button" [disabled]="ocupado()" (click)="marcarDefecto(c)">
                      <mat-icon>star_outline</mat-icon> Por defecto
                    </button>
                  }
                  <span class="espacio"></span>
                  <button
                    mat-icon-button
                    type="button"
                    class="peligro"
                    matTooltip="Eliminar la cuenta"
                    [disabled]="ocupado()"
                    (click)="eliminar(c)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                </div>
              </article>
            }
          </div>
        </section>

        @if (est.cuentas.length > 0) {
          <section class="bloque">
            <h2>Desde qué cuenta sale cada documento</h2>
            <p class="ayuda">
              Sin cuenta propia, el documento sale desde la cuenta por defecto@if (cuentaDefecto(); as d) {
                <span>: <strong>{{ d.nombre }}</strong></span>
              }.
            </p>
            <div class="usos">
              @for (t of est.tipos; track t.tipo) {
                <div class="uso" [class.propia]="t.idCuenta !== null">
                  <mat-icon>{{ iconoTipo(t.tipo) }}</mat-icon>
                  <span class="nombre-tipo">{{ t.nombre }}</span>
                  <mat-form-field subscriptSizing="dynamic">
                    <mat-select
                      [value]="t.idCuenta ?? 0"
                      [disabled]="ocupado()"
                      (selectionChange)="asignar(t.tipo, $event.value || null)"
                      [attr.aria-label]="'Cuenta para ' + t.nombre"
                    >
                      <mat-option [value]="0">Cuenta por defecto</mat-option>
                      @for (c of est.cuentas; track c.id) {
                        <mat-option [value]="c.id" [disabled]="!c.activa">
                          {{ c.nombre }} · {{ c.remitente }}
                        </mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                </div>
              }
            </div>
          </section>
        }
      }
    }

    @if (panel()) {
      <erp-panel-lateral
        [titulo]="editando() ? editando()!.nombre : 'Nueva cuenta de correo'"
        [subtitulo]="editando() ? editando()!.proveedorNombre : 'SMTP, Microsoft 365 o Google Workspace'"
        (cerrar)="cerrar()"
      >
        <form class="formulario" (ngSubmit)="guardar()">
          <div class="proveedores" role="radiogroup" aria-label="Proveedor">
            @for (p of proveedores; track p.id) {
              <button
                type="button"
                role="radio"
                class="opcion"
                [class]="'opcion ' + p.id"
                [class.activa]="f.proveedor === p.id"
                [attr.aria-checked]="f.proveedor === p.id"
                (click)="f.proveedor = p.id"
              >
                <span class="logo">
                  @if (p.id === 'smtp') {
                    <mat-icon>dns</mat-icon>
                  } @else {
                    {{ siglas(p.id) }}
                  }
                </span>
                <strong>{{ p.nombre }}</strong>
                <small>{{ p.detalle }}</small>
              </button>
            }
          </div>

          <h3>Cuenta</h3>
          <div class="fila">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Nombre de la cuenta</mat-label>
              <input matInput name="nombre" maxlength="100" [(ngModel)]="f.nombre" placeholder="Facturación, Tesorería…" required />
            </mat-form-field>
            <mat-checkbox name="activa" [(ngModel)]="f.activa">Activa</mat-checkbox>
          </div>
          <div class="fila">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Correo remitente</mat-label>
              <input matInput name="remitente" type="email" [(ngModel)]="f.remitente" placeholder="facturacion@empresa.com" required />
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Nombre que ve el cliente</mat-label>
              <input matInput name="nombreRemitente" maxlength="255" [(ngModel)]="f.nombreRemitente" placeholder="Empresa S.A.S." />
            </mat-form-field>
          </div>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Responder a (opcional)</mat-label>
            <input matInput name="responderA" type="email" [(ngModel)]="f.responderA" placeholder="cartera@empresa.com" />
            <mat-hint>Si el cliente responde, la respuesta llega aquí en vez de al remitente.</mat-hint>
          </mat-form-field>

          <h3>Conexión</h3>
          @switch (f.proveedor) {
            @case ('smtp') {
              <div class="fila">
                <mat-form-field subscriptSizing="dynamic" class="ancho">
                  <mat-label>Servidor SMTP</mat-label>
                  <input matInput name="servidor" [(ngModel)]="f.servidor" placeholder="smtp.empresa.com" />
                </mat-form-field>
                <mat-form-field subscriptSizing="dynamic" class="puerto">
                  <mat-label>Puerto</mat-label>
                  <input matInput name="puerto" type="number" min="1" max="65535" [(ngModel)]="f.puerto" />
                </mat-form-field>
              </div>
              <mat-button-toggle-group name="seguridad" [(ngModel)]="f.seguridad" aria-label="Seguridad">
                <mat-button-toggle value="starttls" (click)="f.puerto = 587">STARTTLS (587)</mat-button-toggle>
                <mat-button-toggle value="ssl" (click)="f.puerto = 465">SSL/TLS (465)</mat-button-toggle>
                <mat-button-toggle value="ninguna" (click)="f.puerto = 25">Sin cifrar (25)</mat-button-toggle>
              </mat-button-toggle-group>
              <div class="fila">
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>Usuario</mat-label>
                  <input matInput name="usuario" autocomplete="off" [(ngModel)]="f.usuario" />
                </mat-form-field>
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>Clave</mat-label>
                  <input
                    matInput
                    name="clave"
                    type="password"
                    autocomplete="new-password"
                    [(ngModel)]="f.clave"
                    [placeholder]="editando()?.conexion?.tieneClave ? 'Guardada: escriba solo para cambiarla' : ''"
                  />
                </mat-form-field>
              </div>
              <div class="guia">
                <mat-icon>tips_and_updates</mat-icon>
                <span>
                  Use el puerto 587 con STARTTLS o el 465 con SSL. Con Gmail u Office 365 por SMTP
                  suele hacer falta una clave de aplicación; para ellos es mejor la conexión de
                  Google Workspace o Microsoft 365.
                </span>
              </div>
            }
            @case ('graph') {
              <div class="fila">
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>Inquilino (tenant)</mat-label>
                  <input matInput name="tenant" [(ngModel)]="f.tenant" placeholder="empresa.onmicrosoft.com o id del directorio" />
                </mat-form-field>
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>Id de la aplicación (cliente)</mat-label>
                  <input matInput name="clienteId" [(ngModel)]="f.clienteId" placeholder="00000000-0000-0000-0000-000000000000" />
                </mat-form-field>
              </div>
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Secreto de la aplicación</mat-label>
                <input
                  matInput
                  name="secreto"
                  type="password"
                  autocomplete="new-password"
                  [(ngModel)]="f.secreto"
                  [placeholder]="editando()?.conexion?.tieneSecreto ? 'Guardado: escriba solo para cambiarlo' : ''"
                />
              </mat-form-field>
              <ol class="guia pasos">
                <li>En Microsoft Entra ID registre una aplicación (Registros de aplicaciones → Nuevo registro).</li>
                <li>
                  Permisos de API → Microsoft Graph → <strong>Permisos de aplicación</strong> →
                  <code>Mail.Send</code>, y pulse «Conceder consentimiento de administrador».
                </li>
                <li>Certificados y secretos → Nuevo secreto de cliente: copie el valor aquí.</li>
                <li>
                  Recomendado: limite la aplicación a los buzones remitentes con una directiva de
                  acceso de aplicación de Exchange.
                </li>
              </ol>
            }
            @case ('google') {
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Llave JSON de la cuenta de servicio</mat-label>
                <textarea
                  matInput
                  name="credencial"
                  rows="5"
                  class="credencial"
                  [(ngModel)]="f.credencial"
                  [placeholder]="
                    editando()?.conexion?.tieneLlave
                      ? 'Guardada (' + (editando()?.conexion?.cuentaServicio ?? '') + '): pegue otra solo para cambiarla'
                      : 'Pegue el contenido del archivo .json o cárguelo'
                  "
                ></textarea>
              </mat-form-field>
              <div class="cargar">
                <button mat-stroked-button type="button" (click)="archivo.click()">
                  <mat-icon>upload_file</mat-icon> Cargar archivo .json
                </button>
                <input #archivo type="file" accept=".json,application/json" hidden (change)="leerArchivo($event)" />
                @if (editando()?.conexion?.cuentaServicio; as cs) {
                  <span class="cs"><mat-icon>verified_user</mat-icon> {{ cs }}</span>
                }
              </div>
              <ol class="guia pasos">
                <li>
                  En Google Cloud active la API de Gmail, cree una cuenta de servicio y descargue una
                  llave JSON.
                </li>
                <li>
                  En la consola de administración de Google: Seguridad → Controles de API →
                  <strong>Delegación de todo el dominio</strong> → agregue el id de cliente de la
                  cuenta de servicio con el alcance <code>https://www.googleapis.com/auth/gmail.send</code>.
                </li>
                <li>El remitente debe ser un usuario (o alias) del dominio de Google Workspace.</li>
              </ol>
            }
          }
          @if (estado(); as est) {
            <p class="limite">
              <mat-icon>attach_file</mat-icon>
              Adjuntos hasta {{ est.limitesMb[f.proveedor] }} MB por correo con este proveedor.
            </p>
          }

          <div class="botones">
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
            <button mat-button type="button" (click)="cerrar()">Cancelar</button>
          </div>
        </form>

        @if (editando(); as c) {
          <section class="caja-prueba" id="prueba">
            <h3><mat-icon>send</mat-icon> Correo de prueba</h3>
            <p class="ayuda">Guarde los cambios antes de probar: la prueba usa lo guardado.</p>
            <form class="fila" (ngSubmit)="probar(c)">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Enviar a</mat-label>
                <input matInput erpAtajo="P" name="para" type="email" [(ngModel)]="para" placeholder="usted@empresa.com" />
              </mat-form-field>
              <button mat-stroked-button type="submit" [disabled]="ocupado() || !para">
                <mat-icon>outgoing_mail</mat-icon> Enviar prueba
              </button>
            </form>
            @if (resultado(); as r) {
              <div class="resultado" [class.ok]="r.ok" [class.mal]="!r.ok" role="status">
                <mat-icon>{{ r.ok ? 'mark_email_read' : 'report' }}</mat-icon>
                {{ r.mensaje }}
              </div>
            }
          </section>
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      padding: 1rem 1.25rem 2rem;
    }
    .cabecera {
      display: flex;
      align-items: flex-start;
      gap: 1rem;
    }
    .titulo {
      flex: 1;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.35rem;
    }
    .titulo p {
      margin: 0.2rem 0 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .aviso.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .bloque {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    h2 {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
    }
    .ayuda {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 1rem;
      padding: 1.25rem;
      border: 1px dashed var(--mat-sys-outline);
      background: var(--mat-sys-surface-container-low);
    }
    .vacio > mat-icon {
      font-size: 2.2rem;
      width: 2.2rem;
      height: 2.2rem;
      color: var(--mat-sys-primary);
    }
    .vacio div {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(21rem, 1fr));
      gap: 0.85rem;
    }
    .tarjeta {
      --marca: #546e7a;
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 0.9rem 1rem 0.4rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 4px solid var(--marca);
      background: var(--mat-sys-surface-container-lowest);
      cursor: pointer;
      transition:
        box-shadow 0.15s,
        transform 0.15s;
    }
    .tarjeta:hover,
    .tarjeta:focus-visible,
    .tarjeta.elegida {
      box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
      transform: translateY(-1px);
      outline: none;
    }
    .tarjeta.elegida {
      border-color: var(--marca);
    }
    .tarjeta.inactiva {
      opacity: 0.65;
    }
    .graph,
    .opcion.graph {
      --marca: #0078d4;
    }
    .google,
    .opcion.google {
      --marca: #1a73e8;
    }
    .smtp,
    .opcion.smtp {
      --marca: #546e7a;
    }
    .arriba {
      display: flex;
      align-items: center;
      gap: 0.65rem;
    }
    .logo mat-icon {
      font-size: 1.3rem;
      width: 1.3rem;
      height: 1.3rem;
    }
    .logo {
      display: inline-grid;
      place-items: center;
      flex: none;
      width: 2.4rem;
      height: 2.4rem;
      border-radius: 50%;
      font-weight: 700;
      font-size: 0.95rem;
      color: #fff;
      background: var(--marca);
    }
    .nombres {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    h3 {
      margin: 0;
      font-size: 1rem;
    }
    .proveedor {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .sello {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      padding: 0.15rem 0.5rem;
      font-size: 0.75rem;
      font-weight: 600;
      white-space: nowrap;
    }
    .sello mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .sello.defecto {
      background: #fff4d6;
      color: #7a5300;
    }
    .sello.apagada {
      background: var(--mat-sys-surface-container-high);
    }
    .remitente,
    .prueba {
      display: flex;
      align-items: flex-start;
      gap: 0.4rem;
      font-size: 0.88rem;
      word-break: break-word;
    }
    .remitente mat-icon,
    .prueba mat-icon {
      flex: none;
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .prueba {
      color: var(--mat-sys-on-surface-variant);
    }
    .prueba.ok,
    .prueba.ok mat-icon {
      color: #1b7f3b;
    }
    .prueba.mal,
    .prueba.mal mat-icon {
      color: var(--mat-sys-error);
    }
    .error-prueba {
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .envia {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.3rem;
    }
    .rotulo {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
      margin-right: 0.2rem;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.78rem;
      background: color-mix(in srgb, var(--marca) 12%, transparent);
      border-left: 3px solid var(--marca);
    }
    .chip.suave {
      background: var(--mat-sys-surface-container);
      border-left-color: var(--mat-sys-outline-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      margin: 0 -0.5rem;
      padding-top: 0.2rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .espacio {
      flex: 1;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .usos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(27rem, 1fr));
      gap: 0.4rem 1.25rem;
    }
    .uso {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.3rem 0.6rem;
      border-left: 3px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .uso.propia {
      border-left-color: var(--mat-sys-primary);
    }
    .uso > mat-icon {
      color: var(--mat-sys-on-surface-variant);
    }
    .nombre-tipo {
      flex: 1;
      font-size: 0.9rem;
    }
    .uso mat-form-field {
      width: 15rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.4rem 0;
    }
    .formulario h3,
    .caja-prueba h3 {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0.4rem 0 0;
      font-size: 0.9rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .proveedores {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 0.5rem;
    }
    .opcion {
      --marca: #546e7a;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.25rem;
      padding: 0.75rem 0.5rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: center;
      cursor: pointer;
    }
    .opcion small {
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .opcion.activa {
      border: 2px solid var(--marca);
      background: color-mix(in srgb, var(--marca) 8%, transparent);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.6rem;
    }
    .fila mat-form-field {
      flex: 1 1 14rem;
    }
    .puerto {
      flex: 0 0 7rem !important;
    }
    .credencial {
      font-family: ui-monospace, monospace;
      font-size: 0.78rem;
    }
    .cargar {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .cs {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.82rem;
      color: #1b7f3b;
    }
    .guia {
      display: flex;
      gap: 0.5rem;
      margin: 0;
      padding: 0.7rem 0.9rem;
      font-size: 0.83rem;
      background: var(--mat-sys-surface-container-low);
      border-left: 3px solid var(--mat-sys-primary);
    }
    .guia.pasos {
      display: block;
      padding-left: 2rem;
    }
    .guia.pasos li + li {
      margin-top: 0.3rem;
    }
    .limite {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      margin: 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .botones {
      display: flex;
      gap: 0.5rem;
    }
    .caja-prueba {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      margin-top: 1rem;
      padding-top: 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .resultado {
      display: flex;
      align-items: flex-start;
      gap: 0.4rem;
      padding: 0.6rem 0.8rem;
      font-size: 0.88rem;
    }
    .resultado.ok {
      background: #e3f2e7;
      color: #14662f;
    }
    .resultado.mal {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class CuentasCorreo implements OnInit {
  private readonly api = inject(CorreoApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly proveedores = PROVEEDORES;
  protected readonly estado = signal<EstadoCorreo | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly panel = signal(false);
  protected readonly editando = signal<CuentaCorreo | null>(null);
  protected readonly resultado = signal<{ ok: boolean; mensaje: string } | null>(null);
  protected f: Formulario = { ...VACIO };
  protected para = '';

  protected readonly cuentaDefecto = computed(
    () => this.estado()?.cuentas.find((c) => c.porDefecto) ?? null,
  );

  ngOnInit(): void {
    void this.cargar();
  }

  protected siglas(p: ProveedorCorreo): string {
    return p === 'graph' ? 'MS' : p === 'google' ? 'G' : '';
  }

  protected nombreTipo(tipo: string): string {
    return this.estado()?.tipos.find((t) => t.tipo === tipo)?.nombre ?? tipo;
  }

  protected iconoTipo(tipo: string): string {
    const iconos: Record<string, string> = {
      factura: 'receipt_long',
      nota_credito: 'assignment_return',
      recibo_caja: 'point_of_sale',
      egreso: 'payments',
      orden_compra: 'shopping_cart',
      documento_soporte: 'description',
      pedido: 'inventory_2',
      presupuesto: 'request_quote',
      nomina: 'badge',
      general: 'campaign',
    };
    return iconos[tipo] ?? 'mail';
  }

  protected fecha(f: string | null): string {
    if (!f) return '';
    const [d, h] = f.split(' ');
    const [a, m, dd] = (d ?? '').split('-');
    return `${dd}/${m}/${a} ${(h ?? '').slice(0, 5)}`;
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const e = await this.api.estado();
      this.estado.set(e);
      const actual = this.editando();
      if (actual) this.editando.set(e.cuentas.find((c) => c.id === actual.id) ?? null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected nueva(): void {
    this.f = { ...VACIO };
    this.editando.set(null);
    this.resultado.set(null);
    this.panel.set(true);
  }

  protected editar(c: CuentaCorreo): void {
    const k = c.conexion;
    this.f = {
      ...VACIO,
      proveedor: c.proveedor,
      nombre: c.nombre,
      remitente: c.remitente,
      nombreRemitente: c.nombreRemitente,
      responderA: c.responderA,
      activa: c.activa,
      servidor: k.servidor ?? '',
      puerto: k.puerto || 587,
      seguridad: (k.seguridad as Formulario['seguridad']) || 'starttls',
      usuario: k.usuario ?? '',
      tenant: k.tenant ?? '',
      clienteId: k.clienteId ?? '',
    };
    this.para = this.para || '';
    this.resultado.set(null);
    this.editando.set(c);
    this.panel.set(true);
  }

  protected abrirPrueba(c: CuentaCorreo): void {
    this.editar(c);
    setTimeout(() => document.getElementById('prueba')?.scrollIntoView({ behavior: 'smooth' }), 50);
  }

  protected cerrar(): void {
    this.panel.set(false);
    this.editando.set(null);
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (this.panel() && !this.ocupado()) void this.guardar();
  }

  protected leerArchivo(e: Event): void {
    const input = e.target as HTMLInputElement;
    const archivo = input.files?.[0];
    if (!archivo) return;
    if (archivo.size > 20_000) {
      this.aviso.open('El archivo es demasiado grande para ser una llave JSON.', 'Cerrar', {
        duration: 6000,
      });
      return;
    }
    void archivo.text().then((t) => {
      this.f = { ...this.f, credencial: t };
      input.value = '';
    });
  }

  private cuerpo(): Record<string, unknown> {
    const f = this.f;
    const base = {
      proveedor: f.proveedor,
      nombre: f.nombre,
      remitente: f.remitente,
      nombreRemitente: f.nombreRemitente,
      responderA: f.responderA,
      activa: f.activa,
    };
    if (f.proveedor === 'smtp') {
      return {
        ...base,
        servidor: f.servidor,
        puerto: Number(f.puerto),
        seguridad: f.seguridad,
        usuario: f.usuario,
        clave: f.clave,
      };
    }
    if (f.proveedor === 'graph') {
      return { ...base, tenant: f.tenant, clienteId: f.clienteId, secreto: f.secreto };
    }
    return { ...base, credencial: f.credencial };
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const c = this.editando();
      const r = c ? await this.api.editar(c.id, this.cuerpo()) : await this.api.crear(this.cuerpo());
      this.aviso.open(r.mensaje, undefined, { duration: 4000 });
      this.f = { ...this.f, clave: '', secreto: '', credencial: '' };
      await this.cargar();
      // Una cuenta nueva queda abierta para probarla.
      if (!c && 'id' in r) {
        const nueva = this.estado()?.cuentas.find((x) => x.id === r.id);
        if (nueva) this.abrirPrueba(nueva);
      }
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async probar(c: CuentaCorreo): Promise<void> {
    if (!this.para) return;
    this.ocupado.set(true);
    this.resultado.set(null);
    try {
      this.resultado.set(await this.api.probar(c.id, this.para));
      await this.cargar();
    } catch (e) {
      this.resultado.set({ ok: false, mensaje: mensajeDeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async marcarDefecto(c: CuentaCorreo): Promise<void> {
    await this.accion(() => this.api.porDefecto(c.id));
  }

  protected async eliminar(c: CuentaCorreo): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar la cuenta',
      mensaje: `Se elimina «${c.nombre}» (${c.remitente}). Los documentos que salían desde ella pasan a la cuenta por defecto.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    await this.accion(() => this.api.eliminar(c.id));
    if (this.editando()?.id === c.id) this.cerrar();
  }

  protected async asignar(tipo: string, idCuenta: number | null): Promise<void> {
    await this.accion(() => this.api.asignarUso(tipo, idCuenta));
  }

  private async accion(fn: () => Promise<{ mensaje: string }>): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      this.aviso.open(r.mensaje, undefined, { duration: 4000 });
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      await this.cargar();
    } finally {
      this.ocupado.set(false);
    }
  }
}
