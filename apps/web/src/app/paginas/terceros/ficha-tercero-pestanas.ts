import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { DocumentosFicha, EventosFicha, NotasFicha } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SesionService } from '../../nucleo/sesion.service';
import { ClienteTercero } from './cliente-tercero';
import { ContactosTercero } from './contactos-tercero';
import { CuentasTercero } from './cuentas-tercero';
import { ProveedorTercero } from './proveedor-tercero';
import { FichaTercero } from './ficha-tercero';
import type { TerceroFicha } from './terceros-api';

/**
 * Ficha de tercero con las pestañas de Dolibarr (societe_prepare_head): Tercero, Contactos,
 * Cliente (si es cliente o potencial), Proveedor (si es proveedor), Métodos de pago, Notas,
 * Documentos y Eventos. Cada pestaña carga sus datos al abrirla.
 */
@Component({
  selector: 'erp-ficha-tercero-pestanas',
  imports: [
    MatIconModule,
    MatTabsModule,
    MatTooltipModule,
    ResumenFicha,
    FichaTercero,
    ContactosTercero,
    ClienteTercero,
    ProveedorTercero,
    CuentasTercero,
    NotasFicha,
    DocumentosFicha,
    EventosFicha,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @let n = idNumero();
    @if (n === null) {
      <erp-ficha-tercero [id]="'nuevo'" (creado)="creado.emit($event)" />
    } @else {
      @if (tercero(); as t) {
        <erp-resumen-ficha
          [titulo]="t.nombre"
          [detalle]="detalle(t)"
          [iniciales]="iniciales(t.nombre)"
          [inactivo]="!t.activo"
          tono="terciario"
          [documentos]="'/api/web/terceros/' + n"
        >
          <span class="chip" [class.activo]="t.activo">
            <mat-icon>{{ t.activo ? 'check_circle' : 'block' }}</mat-icon>
            {{ t.activo ? 'Abierto' : 'Cerrado' }}
          </span>
          @if (t.cliente === 1 || t.cliente === 3) {
            <span class="chip cliente">Cliente {{ t.codigoCliente }}</span>
          }
          @if (t.cliente === 2 || t.cliente === 3) {
            <span class="chip prospecto">Potencial</span>
          }
          @if (t.proveedor) {
            <span class="chip proveedor">Proveedor {{ t.codigoProveedor }}</span>
          }
          @if (t.porActualizar) {
            <span
              class="chip aviso"
              matTooltip="Creado en el POS con datos del consumidor final: revise ciudad y clasificación tributaria"
              ><mat-icon>warning</mat-icon> Por actualizar</span
            >
          }
        </erp-resumen-ficha>
      }
      <mat-tab-group
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
      >
        <mat-tab label="Tercero">
          <erp-ficha-tercero
            [id]="n"
            (cargado)="tercero.set($event)"
            (cambiado)="cambiado.emit($event)"
            (eliminado)="eliminado.emit($event)"
          />
        </mat-tab>
        @if (sesion.tiene('societe.contact.lire')) {
          <mat-tab label="Contactos">
            <ng-template matTabContent>
              <erp-contactos-tercero [idTercero]="n" [direccionTercero]="direccion()" />
            </ng-template>
          </mat-tab>
        }
        @if (esCliente()) {
          <mat-tab label="Cliente">
            <ng-template matTabContent>
              <erp-cliente-tercero [idTercero]="n" />
            </ng-template>
          </mat-tab>
        }
        @if (esProveedor()) {
          <mat-tab label="Proveedor">
            <ng-template matTabContent>
              <erp-proveedor-tercero [idTercero]="n" />
            </ng-template>
          </mat-tab>
        }
        <mat-tab label="Métodos de pago">
          <ng-template matTabContent>
            <erp-cuentas-tercero [idTercero]="n" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Notas">
          <ng-template matTabContent>
            <erp-notas-ficha
              [base]="'/api/web/terceros/' + n"
              ayudaPrivada="Solo para el equipo interno; no sale en documentos."
            />
          </ng-template>
        </mat-tab>
        <mat-tab label="Documentos">
          <ng-template matTabContent>
            <erp-documentos-ficha [base]="'/api/web/terceros/' + n" />
          </ng-template>
        </mat-tab>
        @if (sesion.tiene('agenda.myactions.read')) {
          <mat-tab label="Eventos">
            <ng-template matTabContent>
              <erp-eventos-ficha [base]="'/api/web/terceros/' + n" />
            </ng-template>
          </mat-tab>
        }
      </mat-tab-group>
    }
  `,
  styles: `
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
  `,
})
export class FichaTerceroPestanas {
  protected readonly sesion = inject(SesionService);

  /** Número del tercero o 'nuevo' (solo la pestaña Tercero). */
  readonly id = input.required<number | 'nuevo'>();
  readonly cambiado = output<TerceroFicha>();
  readonly creado = output<TerceroFicha>();
  readonly eliminado = output<number>();

  protected readonly pestana = signal(0);
  protected readonly tercero = signal<TerceroFicha | null>(null);
  private readonly ficha = viewChild(FichaTercero);
  private readonly contactos = viewChild(ContactosTercero);
  private readonly cliente = viewChild(ClienteTercero);
  private readonly proveedor = viewChild(ProveedorTercero);
  private readonly cuentas = viewChild(CuentasTercero);

  protected readonly idNumero = computed(() => {
    const id = this.id();
    return id === 'nuevo' ? null : id;
  });
  /** Dirección del tercero (para copiarla a un contacto). */
  protected readonly direccion = computed(() => {
    const t = this.tercero();
    return t
      ? {
          direccion: t.direccion,
          ciudad: t.ciudad,
          codigoPostal: t.codigoPostal,
          idPais: t.idPais || null,
          idDepartamento: t.idDepartamento,
        }
      : null;
  });
  protected readonly esCliente = computed(() => (this.tercero()?.cliente ?? 0) > 0);
  protected readonly esProveedor = computed(
    () => !!this.tercero()?.proveedor && this.sesion.tiene('fournisseur.lire'),
  );

  protected iniciales(nombre: string): string {
    const partes = nombre.trim().split(/\s+/).filter(Boolean);
    return ((partes[0]?.[0] ?? '?') + (partes[1]?.[0] ?? '')).toUpperCase();
  }

  protected detalle(t: TerceroFicha): string {
    const dv = t.dv !== null ? `-${t.dv}` : '';
    return `${t.tipoDocumento ?? 'Doc.'} ${t.documento ?? 'sin número'}${dv}${t.ciudad ? ` · ${t.ciudad}` : ''}`;
  }

  /** Hay cambios sin guardar en alguna pestaña. */
  sucio(): boolean {
    return [this.ficha(), this.contactos(), this.cliente(), this.proveedor(), this.cuentas()].some(
      (p) => p?.sucio() ?? false,
    );
  }
}
