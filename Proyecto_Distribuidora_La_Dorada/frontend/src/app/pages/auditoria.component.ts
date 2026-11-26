import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { FechaPipe } from '../shared/pipes';

@Component({
  selector: 'app-auditoria',
  imports: [FormsModule, FechaPipe],
  template: `
  <div class="encabezado-pagina"><div><h2>Auditoría</h2><p>Registro de quién hizo qué y cuándo, con valor anterior y nuevo y dirección IP (últimos 300 eventos).</p></div>
    <button class="btn" (click)="cargar()">↻ Actualizar</button></div>

  @if (ind(); as i) {
    <div class="kpis">
      <div class="kpi verde"><small>Pedidos con usuario asociado</small><strong>{{ i.pedidosConUsuarioPct }}%</strong><span>meta 100%</span></div>
      <div class="kpi verde"><small>Movimientos de inventario con usuario</small><strong>{{ i.movimientosConUsuarioPct }}%</strong><span>meta 100%</span></div>
      <div class="kpi azul"><small>Eventos registrados</small><strong>{{ i.totalEventos }}</strong><span>{{ i.eventosConUsuarioPct }}% con usuario</span></div>
      <div class="kpi rojo"><small>Inicios de sesión fallidos (24 h)</small><strong>{{ i.loginsFallidos24h }}</strong><span>posibles accesos no autorizados</span></div>
    </div>
  }

  <div class="filtros">
    <input type="search" placeholder="Buscar en detalle, usuario o código…" [(ngModel)]="f.buscar" (ngModelChange)="cargar()">
    <select [(ngModel)]="f.entidad" (ngModelChange)="cargar()"><option value="">Todas las entidades</option>
      @for (e of entidades; track e) { <option>{{ e }}</option> }</select>
    <select [(ngModel)]="f.accion" (ngModelChange)="cargar()"><option value="">Todas las acciones</option>
      @for (a of acciones(); track a) { <option>{{ a }}</option> }</select>
    <input type="date" [(ngModel)]="f.desde" (ngModelChange)="cargar()" title="Desde">
    <input type="date" [(ngModel)]="f.hasta" (ngModelChange)="cargar()" title="Hasta">
  </div>
  <div class="tabla-wrap"><table>
    <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Entidad</th><th>Detalle</th><th>Anterior → Nuevo</th><th>IP</th></tr></thead>
    <tbody>
      @for (a of filas(); track a.id) {
        <tr><td>{{ a.fecha | fecha }}</td><td>{{ a.usuario_nombre || 'Sistema' }}</td>
          <td><span class="insignia" [class.agotado]="a.accion === 'LOGIN_FALLIDO'">{{ a.accion }}</span></td>
          <td>{{ a.entidad }} {{ a.entidad_id }}</td><td>{{ a.detalle }}</td>
          <td>@if (a.valor_anterior != null || a.valor_nuevo != null) { {{ a.valor_anterior ?? '—' }} → {{ a.valor_nuevo ?? '—' }} } @else { — }</td>
          <td><small class="sub">{{ a.ip || '—' }}</small></td></tr>
      } @empty { <tr><td colspan="7" class="vacio">Sin eventos.</td></tr> }
    </tbody></table></div>`
})
export class AuditoriaComponent implements OnInit {
  private api = inject(Api);
  filas = signal<any[]>([]); ind = signal<any>(null); acciones = signal<string[]>([]);
  f = { entidad: '', accion: '', desde: '', hasta: '', buscar: '' };
  entidades = ['pedido', 'producto', 'compra', 'cliente', 'proveedor', 'categoría', 'usuario', 'ticket', 'sistema'];
  async ngOnInit() { await this.cargar(); }
  async cargar() {
    this.filas.set(await this.api.get('/auditoria', this.f));
    this.ind.set(await this.api.get('/auditoria/indicadores'));
    this.acciones.set(await this.api.get('/auditoria/acciones'));
  }
}
