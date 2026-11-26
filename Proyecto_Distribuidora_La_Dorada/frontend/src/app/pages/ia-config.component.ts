import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';

@Component({
  selector: 'app-ia-config',
  imports: [FormsModule],
  template: `
  <div class="encabezado-pagina"><div><h2>⚙ Configurar la IA</h2>
    <p>Con una clave gratuita, Dorada IA conversa libremente, entiende cualquier pregunta y revisa tus tickets. Sin clave sigue funcionando la IA local (modo básico).</p></div></div>

  @if (c(); as cfg) {
    <div class="tarjeta-ia">
      <h4>Estado actual</h4>
      <p><strong>{{ cfg.descripcion }}</strong> · Conversación libre: <strong>{{ cfg.conversacionLibre ? '✅ activada' : '❌ no (modo básico)' }}</strong></p>
      <div class="acciones"><button class="btn" [disabled]="probando()" (click)="probar()">{{ probando() ? 'Probando…' : '🔌 Probar conexión' }}</button>
        <button class="btn" (click)="usar('local')">Volver a la IA local</button></div>
      @if (prueba(); as p) { <p class="sugerencia">{{ p.ok ? '✅ ' : '❌ ' }}{{ p.ok ? 'Conexión correcta con ' + p.proveedor + (p.ms ? ' (' + p.ms + ' ms)' : '') + ': ' + p.respuesta : p.proveedor + ' respondió con un problema: ' + p.error }}</p> }
    </div>

    <div class="tarjeta-ia">
      <h4>⭐ Gemini de Google — gratis (recomendado)</h4>
      <ol><li>Entra a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con tu cuenta de Google.</li>
        <li>Pulsa <em>Create API key</em> y copia la clave.</li><li>Pégala aquí y pulsa <em>Guardar y usar</em>.</li></ol>
      <div class="form-fila">
        <div class="campo"><label>Clave {{ cfg.gemini.clave ? '(guardada: ' + cfg.gemini.clave + ')' : '' }}</label><input type="password" [(ngModel)]="f.gemini" placeholder="AIza…" autocomplete="off"></div>
        <div class="campo"><label>Modelo</label><input [(ngModel)]="m.gemini"></div>
        <div class="campo"><button class="btn btn-primario" (click)="guardar('gemini')">Guardar y usar</button>
          @if (cfg.gemini.clave) { <button class="btn" (click)="quitar('gemini')">Quitar</button> }</div>
      </div>
    </div>

    <div class="tarjeta-ia">
      <h4>⚡ Groq — capa gratuita (muy rápido)</h4>
      <ol><li>Entra a <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a> y crea una clave.</li><li>Pégala aquí y guarda.</li></ol>
      <div class="form-fila">
        <div class="campo"><label>Clave {{ cfg.groq.clave ? '(guardada: ' + cfg.groq.clave + ')' : '' }}</label><input type="password" [(ngModel)]="f.groq" placeholder="gsk_…" autocomplete="off"></div>
        <div class="campo"><label>Modelo</label><input [(ngModel)]="m.groq"></div>
        <div class="campo"><button class="btn btn-primario" (click)="guardar('groq')">Guardar y usar</button>
          @if (cfg.groq.clave) { <button class="btn" (click)="quitar('groq')">Quitar</button> }</div>
      </div>
    </div>

    <div class="tarjeta-ia">
      <h4>💻 Ollama — gratis y local (sin internet)</h4>
      <ol><li>Instala Ollama desde <a href="https://ollama.com" target="_blank" rel="noopener">ollama.com</a> y en una terminal ejecuta <code>ollama pull llama3.2</code>.</li><li>Deja la dirección y pulsa guardar.</li></ol>
      <div class="form-fila">
        <div class="campo"><label>Dirección</label><input [(ngModel)]="f.ollama" placeholder="http://localhost:11434"></div>
        <div class="campo"><label>Modelo</label><input [(ngModel)]="m.ollama"></div>
        <div class="campo"><button class="btn btn-primario" (click)="guardar('ollama')">Guardar y usar</button></div>
      </div>
    </div>

    <div class="tarjeta-ia">
      <h4>Claude de Anthropic — de pago</h4>
      <div class="form-fila">
        <div class="campo"><label>Clave {{ cfg.anthropic.clave ? '(guardada: ' + cfg.anthropic.clave + ')' : '' }}</label><input type="password" [(ngModel)]="f.anthropic" placeholder="sk-ant-…" autocomplete="off"></div>
        <div class="campo"><label>Modelo</label><input [(ngModel)]="m.anthropic"></div>
        <div class="campo"><button class="btn btn-primario" (click)="guardar('anthropic')">Guardar y usar</button>
          @if (cfg.anthropic.clave) { <button class="btn" (click)="quitar('anthropic')">Quitar</button> }</div>
      </div>
    </div>
    <p class="sub">Las claves se guardan en tu base de datos local y nunca se muestran completas. A la IA externa no se le envían nombres, teléfonos ni correos de clientes. Los modelos gratuitos tienen límites de uso y pueden cambiar; si uno falla, escribe otro nombre de modelo en el recuadro.</p>
  }`
})
export class IaConfigComponent implements OnInit {
  private api = inject(Api);
  c = signal<any>(null); prueba = signal<any>(null); probando = signal(false);
  f = { gemini: '', groq: '', anthropic: '', ollama: '' };
  m = { gemini: '', groq: '', anthropic: '', ollama: '' };

  async ngOnInit() { await this.cargar(); }
  private async cargar() {
    const c = await this.api.datos('/ia/config'); this.c.set(c);
    this.m = { gemini: c.gemini.modelo, groq: c.groq.modelo, anthropic: c.anthropic.modelo, ollama: c.ollama.modelo };
    this.f.ollama = c.ollama.url || 'http://localhost:11434';
  }
  private async enviar(body: any) {
    const r = await this.api.put('/ia/config', body);
    if (r) { this.f.gemini = this.f.groq = this.f.anthropic = ''; this.prueba.set(null); await this.cargar(); }
    return r;
  }
  async guardar(p: 'gemini' | 'groq' | 'anthropic' | 'ollama') {
    const body: any = { proveedor: p === 'groq' ? 'openai' : p, modelo: this.m[p] };
    if (p === 'gemini') body.geminiKey = this.f.gemini;
    if (p === 'groq') body.groqKey = this.f.groq;
    if (p === 'anthropic') body.anthropicKey = this.f.anthropic;
    if (p === 'ollama') body.ollamaUrl = this.f.ollama;
    if (await this.enviar(body)) await this.probar();
  }
  usar(proveedor: string) { return this.enviar({ proveedor }); }
  quitar(p: string) { return this.enviar({ quitar: p, proveedor: 'auto' }); }
  async probar() {
    this.probando.set(true);
    const r = await this.api.post('/ia/probar', {}, true);
    this.probando.set(false);
    this.prueba.set(r?.datos ?? null);
  }
}
