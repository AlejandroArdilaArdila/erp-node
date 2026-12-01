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
    MatTabsModule,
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
  template: `
    @let n = idNumero();
    @if (n === null) {
      <erp-ficha-tercero [id]="'nuevo'" (creado)="creado.emit($event)" />
    } @else {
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
    :host {
      display: block;
    }
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
      overflow: visible;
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

  /** Hay cambios sin guardar en alguna pestaña. */
  sucio(): boolean {
    return [this.ficha(), this.contactos(), this.cliente(), this.proveedor(), this.cuentas()].some(
      (p) => p?.sucio() ?? false,
    );
  }
}
