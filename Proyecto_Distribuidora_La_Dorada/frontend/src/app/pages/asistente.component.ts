import { Component, ElementRef, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';

interface Accion { tipo: string; etiqueta: string; hecho?: boolean; [k: string]: any; }
interface Mensaje { de: 'yo' | 'ia'; texto: string; fuente?: string; acciones?: Accion[]; }

@Component({
  selector: 'app-asistente',
  imports: [FormsModule, RouterLink],
  template: `
  <div class="encabezado-pagina"><div><h2>🤖 Dorada IA</h2>
    <p>Conversa con la asistente: conoce el inventario, los pedidos, los tickets y cómo funciona el sistema. {{ modo() }}
      @if (!libre() && auth.puede('configurarIA')) { <a routerLink="/ia">⚙ Conectar una IA gratis para conversar libremente →</a> }</p></div>
    <div class="acciones">
      @if (soportaVoz) { <button class="btn" [class.btn-primario]="voz()" (click)="voz.set(!voz()); callar()">{{ voz() ? '🔊 Voz activada' : '🔇 Leer en voz alta' }}</button> }
      <button class="btn" (click)="limpiar()">Nueva conversación</button></div></div>

  <div class="chat">
    <div class="chat-msgs" #lista>
      @for (m of msgs(); track $index) {
        <div class="burbuja {{ m.de }}"><span [innerHTML]="html(m.texto)"></span>
          @if (m.acciones?.length) {
            <div class="acciones-chat">@for (a of m.acciones; track $index) {
              <button class="btn btn-chico btn-primario" [disabled]="a.hecho" (click)="ejecutar(a)">{{ a.hecho ? '✔ Hecho' : '✅ ' + a.etiqueta }}</button> }</div>
          }
          @if (m.fuente) { <small>{{ m.fuente === 'local' ? '🤖 modo básico' : '✨ ' + m.fuente }}</small> }
        </div>
      }
      @if (pensando()) { <div class="burbuja ia">Escribiendo…</div> }
    </div>
    <div class="chat-sugerencias">
      @for (s of sugerencias; track s) { <button (click)="enviar(s)">{{ s }}</button> }
    </div>
    <div class="chat-entrada">
      @if (soportaVoz) { <button class="btn btn-mic" [class.on]="escuchando()" (click)="mic()" title="Hablar">🎤</button> }
      <input type="text" [(ngModel)]="texto" (keydown.enter)="enviar()" maxlength="800" placeholder="Escríbele o háblale… (ej.: revisa los tickets y dime si las prioridades están bien)" [disabled]="pensando()">
      <button class="btn btn-primario" (click)="enviar()" [disabled]="pensando() || !texto.trim()">Enviar</button>
    </div>
  </div>`
})
export class AsistenteComponent implements OnInit, OnDestroy {
  private api = inject(Api);
  auth = inject(Auth);
  @ViewChild('lista') lista?: ElementRef<HTMLElement>;
  msgs = signal<Mensaje[]>([]); pensando = signal(false); modo = signal(''); libre = signal(false);
  escuchando = signal(false); voz = signal(false); texto = '';
  private rec: any = null;
  private SR: any = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  soportaVoz = !!this.SR;
  sugerencias = ['Revisa los tickets y dime si las prioridades están bien', '¿Qué productos están bajo el mínimo?', 'Pedidos pendientes', '¿Cómo se registra una compra?', 'Resumen del día'];

  async ngOnInit() {
    try { const e = await this.api.datos('/asistente/estado'); this.libre.set(!!e.conversacionLibre); this.modo.set(e.conversacionLibre ? '· ✨ ' + e.descripcion + '.' : ''); } catch { /* sin estado */ }
    this.limpiar();
  }
  ngOnDestroy() { this.callar(); try { this.rec?.stop(); } catch { /* nada */ } }

  limpiar() {
    this.callar();
    this.msgs.set([{ de: 'ia', texto: `¡Hola ${this.auth.usuario()?.nombre ?? ''}! Soy **Dorada IA**. Pregúntame lo que necesites del negocio: stock, pedidos, tickets, o cómo hacer algo en el sistema. También puedo revisar las prioridades de los tickets. ${this.soportaVoz ? 'Puedes escribirme o hablarme con el 🎤.' : ''}` }]);
  }
  /** Convierte **negritas** y escapa HTML (Angular además sanea el resultado). */
  html(t: string) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); }

  async enviar(t?: string) {
    const q = (t ?? this.texto).trim();
    if (!q || this.pensando()) return;
    this.texto = '';
    const historial = this.msgs().slice(-12).map(m => ({ de: m.de, texto: m.texto }));
    this.msgs.update(l => [...l, { de: 'yo', texto: q }]);
    this.pensando.set(true); this.baja();
    const r = await this.api.post('/asistente', { mensaje: q, historial }, true);
    this.pensando.set(false);
    const d = r?.datos;
    this.responder(d ? d.respuesta : 'No pude responder en este momento. Intenta de nuevo.', d?.fuente, d?.acciones);
  }
  private responder(texto: string, fuente?: string, acciones?: Accion[]) {
    this.msgs.update(l => [...l, { de: 'ia', texto, fuente, acciones }]);
    this.baja(); this.hablar(texto);
  }

  async ejecutar(a: Accion) {
    let r = null;
    if (a.tipo === 'crear_ticket') r = await this.api.post('/tickets', { titulo: a['titulo'], descripcion: a['descripcion'] });
    else if (a.tipo === 'reclasificar') r = await this.api.put(`/tickets/${a['ticketId']}/clasificacion`, { tipo: a['tipoTicket'], prioridad: a['prioridad'] });
    else if (a.tipo === 'aplicar_revision') r = await this.api.post('/tickets/revision-ia/aplicar', { cambios: a['cambios'] });
    if (r) { a.hecho = true; this.msgs.update(l => [...l]); this.responder('✅ ' + r.mensaje); }
  }

  // ---- Voz (Web Speech API del navegador: gratis, sin servidores) ----
  mic() {
    if (this.escuchando()) { this.rec?.stop(); return; }
    this.callar();
    this.rec = new this.SR();
    this.rec.lang = 'es-CO'; this.rec.interimResults = false; this.rec.maxAlternatives = 1;
    this.rec.onstart = () => this.escuchando.set(true);
    this.rec.onend = () => this.escuchando.set(false);
    this.rec.onerror = () => this.escuchando.set(false);
    this.rec.onresult = (e: any) => { const t = e.results?.[0]?.[0]?.transcript; if (t) this.enviar(t); };
    try { this.rec.start(); } catch { this.escuchando.set(false); }
  }
  private hablar(texto: string) {
    if (!this.voz() || !('speechSynthesis' in window)) return;
    this.callar();
    const limpio = texto.replace(/\*\*/g, '').replace(/[•↳→]/g, ',').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').slice(0, 600);
    const u = new SpeechSynthesisUtterance(limpio); u.lang = 'es-CO'; u.rate = 1.05;
    speechSynthesis.speak(u);
  }
  callar() { if ('speechSynthesis' in window) speechSynthesis.cancel(); }
  private baja() { setTimeout(() => { const el = this.lista?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }, 30); }
}
