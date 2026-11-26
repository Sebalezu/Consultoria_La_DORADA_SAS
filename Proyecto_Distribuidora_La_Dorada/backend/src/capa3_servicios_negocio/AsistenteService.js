// CAPA 3: LÓGICA DE NEGOCIO - Asistente de IA conversacional (ventana de chat)
//  · Con un modelo de lenguaje configurado (Gemini/Groq gratis, Ollama local, Claude): conversación LIBRE, con memoria y con
//    conocimiento del manual del sistema + datos actuales según el rol. Puede PROPONER acciones (crear ticket, reclasificar) que el usuario confirma.
//  · Sin modelo de lenguaje: "modo básico" local (entiende muchas frases, consulta datos reales y el manual, pero no conversa libremente).
//  · Privacidad: al modelo externo NO se envían nombres/teléfonos/correos de clientes. Respeta el rol (ventas y costos solo ADMIN, etc.).
import { ResultadoOperacion } from '../capa1_dominio/ResultadoOperacion.js';
import { tokenizar } from './ModeloLocalIA.js';
import { TIPOS, PRIORIDADES } from './ClasificadorIAService.js';

const R = ResultadoOperacion;
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const cop = n => '$' + Math.round(Number(n)).toLocaleString('es-CO');
const elige = a => a[Math.floor(Math.random() * a.length)];

/** Manual del sistema: lo conoce el modelo de lenguaje y el modo básico lo usa para responder "¿cómo hago…?". */
export const MANUAL = [
  { t: 'Roles y permisos', k: 'rol roles permiso permisos admin administrador vendedor ventas bodega quien puede acceso',
    x: 'Hay 3 roles. ADMIN: todo (usuarios, auditoría, reportes, compras, ajustes, restaurar datos, gestionar tickets, configurar la IA). VENTAS: crea pedidos, gestiona clientes, rechaza pedidos, ve solo sus pedidos; no ve costos ni reportes. BODEGA: despacha pedidos, ajusta stock, registra compras, gestiona proveedores y catálogo. Todos pueden consultar productos y kardex, crear tickets y usar el asistente.' },
  { t: 'Pedidos', k: 'pedido pedidos crear nuevo confirmar despachar rechazar estado pendiente factura cliente venta',
    x: 'Un pedido nace en estado Pendiente (no descuenta stock). Al Confirmar descuenta el stock una sola vez; si no hay existencias suficientes se rechaza la operación. Luego la Bodega lo Despacha. Rechazar o cancelar un pedido confirmado devuelve el stock. Se crea en el menú "➕ Nuevo pedido" eligiendo cliente y productos; los pagos se registran sobre el pedido (Efectivo, etc.) y el Administrador los ve.' },
  { t: 'Inventario y stock mínimo', k: 'inventario stock existencias minimo ajuste ajustar agotado reponer reposicion producto productos catalogo precio',
    x: 'Cada producto tiene referencia, categoría, proveedor, precio, costo, existencias y stock mínimo. Si las existencias llegan al mínimo, el sistema crea solo un ticket de REPOSICION (CRITICA si llegan a 0) y lo cierra automáticamente cuando entra la compra. El ajuste manual de stock (Administrador/Bodega) exige una nota y queda en Kardex y Auditoría.' },
  { t: 'Compras y proveedores', k: 'compra compras proveedor proveedores comprar ingreso entrada mercancia',
    x: 'Las compras (menú 🚚 Compras, Administrador y Bodega) registran la mercancía que llega de un proveedor: suben las existencias, quedan en el Kardex como ENTRADA_COMPRA y resuelven solos los tickets de reposición. Los proveedores se gestionan en 🏭 Proveedores.' },
  { t: 'Kardex', k: 'kardex movimiento movimientos historial inventario trazabilidad entrada salida',
    x: 'El Kardex (📒) lista cada movimiento de inventario: INICIAL, ENTRADA_COMPRA, SALIDA_PEDIDO, DEVOLUCION_PEDIDO y AJUSTE, con el stock resultante, la referencia y el usuario que lo hizo.' },
  { t: 'Tickets (solicitudes e incidentes)', k: 'ticket tickets solicitud solicitudes incidente incidentes sla prioridad critica alta media baja responsable estado reposicion',
    x: 'Menú "🎫 Solicitudes e incidentes". Cualquier rol crea un ticket describiendo el problema; la IA propone tipo (SOLICITUD, INCIDENTE, REPOSICION, OTRO) y prioridad (CRITICA 4 h, ALTA 8 h, MEDIA 24 h, BAJA 72 h de tiempo límite/SLA). Estados: ABIERTO → EN_PROGRESO → RESUELTO → CERRADO. El Administrador corrige la clasificación, asigna responsable, y puede pedirle a la IA que revise todas las prioridades. Se ve en lista o en tablero (arrastrar tarjetas). Los demás roles ven solo sus tickets.' },
  { t: 'Auditoría', k: 'auditoria auditar historial quien hizo registro log intentos login fallidos ip',
    x: 'La Auditoría (🕵️, solo Administrador) registra quién hizo qué y cuándo, con valor anterior y nuevo, dirección IP e intentos fallidos de inicio de sesión. Tiene filtros por texto, entidad, acción y fechas.' },
  { t: 'Reportes', k: 'reporte reportes informe csv exportar ventas excel',
    x: 'En 📈 Reportes (solo Administrador) hay informes de ventas e inventario que se pueden exportar a CSV.' },
  { t: 'Usuarios y seguridad', k: 'usuario usuarios contrasena clave password seguridad crear usuario login sesion',
    x: 'Los usuarios se gestionan en 🔐 Usuarios (Administrador). Usuarios de prueba: admin@ladorada.co/admin123, ventas@ladorada.co/ventas123, bodega@ladorada.co/bodega123. Las contraseñas se guardan cifradas y la sesión usa token JWT.' },
  { t: 'Configurar la IA', k: 'ia inteligencia artificial gemini groq ollama clave configurar asistente conversar hablar',
    x: 'El Administrador abre "⚙ Configurar IA" y pega una clave GRATIS de Gemini (aistudio.google.com/apikey) o Groq (console.groq.com/keys); con eso el asistente conversa libremente. Sin clave funciona una IA local gratuita (clasifica tickets y responde consultas básicas).' }
];

const SISTEMA_BASE = `Eres "Dorada IA", la asistente de inteligencia artificial del sistema de gestión de La Dorada S.A.S., una distribuidora de productos de aseo en Colombia.
Conversa de forma natural, cercana y clara, en español, como una compañera de trabajo que conoce muy bien el negocio. Responde a lo que te preguntan (no repitas menús de ayuda ni respuestas enlatadas), con la extensión justa. Puedes usar listas cortas y **negritas**.
Tienes el MANUAL del sistema y los DATOS actuales (ya filtrados según el rol de quien te escribe). Úsalos como única fuente de hechos del negocio: si algo no está en los datos, dilo con honestidad y no inventes cifras ni códigos.
Si te piden revisar los tickets, analiza cada uno: ¿su prioridad (BAJA, MEDIA, ALTA, CRITICA) es adecuada según su texto, su antigüedad y si está vencido? Explica tu criterio y propón cambios concretos. Una prioridad BAJA es correcta para consultas, dudas, sugerencias o mejoras sin urgencia.
Puedes PROPONER acciones; el usuario debe confirmarlas con un botón, así que nunca digas que ya las hiciste. Para proponer una, termina tu respuesta con una línea por acción, con este formato exacto (JSON en una sola línea):
ACCION: {"tipo":"crear_ticket","titulo":"...","descripcion":"..."}
ACCION: {"tipo":"reclasificar","codigo":"TCK-5","tipoTicket":"INCIDENTE","prioridad":"ALTA"}   (reclasificar solo si el usuario es ADMIN)
No reveles claves ni datos personales de clientes (no los tienes). Si te piden algo fuera del sistema (chistes, cultura general), puedes responder brevemente y volver al trabajo.`;

export class AsistenteService {
  constructor({ asistenteRepo, ticketRepo, tickets, clasificador, seguridad }) {
    Object.assign(this, { asistenteRepo, ticketRepo, tickets, clasificador, seguridad });
  }

  estado() {
    const prov = this.clasificador.proveedor(), llm = this.clasificador.hayLLM();
    return R.ok('Estado de la IA.', {
      proveedor: prov, conversacionLibre: llm,
      descripcion: llm ? `Conversación libre con ${prov}` : prov === 'none' ? 'IA desactivada (solo reglas)' : 'Modo básico (IA local gratuita). Para conversar libremente, el Administrador puede conectar un modelo gratis en "Configurar IA".'
    }, 'AsistenteService');
  }

  /** @param entrada { mensaje, historial: [{de:'yo'|'ia', texto}] } */
  async preguntar({ mensaje, historial } = {}, ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'usarAsistente'); if (!p.exito) return p;
    mensaje = String(mensaje || '').trim();
    if (!mensaje) return R.fallo('Escribe tu pregunta.', null, 'AsistenteService');
    if (mensaje.length > 800) return R.fallo('El mensaje es demasiado largo (máximo 800 caracteres).', null, 'AsistenteService');
    const hist = (Array.isArray(historial) ? historial : []).slice(-12).map(h => ({ de: h?.de === 'yo' ? 'yo' : 'ia', texto: String(h?.texto || '').slice(0, 1200) })).filter(h => h.texto);
    let aviso = '';
    if (this.clasificador.hayLLM()) {
      try {
        const msgs = [];
        for (const h of hist) msgs.push({ role: h.de === 'yo' ? 'user' : 'assistant', content: await this.clasificador.enmascarar(h.texto) });
        msgs.push({ role: 'user', content: await this.clasificador.enmascarar(mensaje) });
        const bruto = (await this.clasificador.completar(await this.#sistema(ctx), msgs, 1200)).trim();
        if (bruto) { const { texto, acciones } = await this.#extraerAcciones(bruto, ctx); return R.ok('Respuesta de la IA.', { respuesta: texto, fuente: this.clasificador.proveedor(), acciones }, 'AsistenteService'); }
      } catch (e) { console.warn('[IA] Asistente: modelo no disponible, modo básico:', e.message); aviso = '(El modelo de lenguaje no respondió, así que te contesto en modo básico.)\n\n'; }
    }
    const r = await this.#basico(mensaje, hist, ctx);
    return R.ok('Respuesta de la IA.', { respuesta: aviso + r.texto, fuente: 'local', acciones: r.acciones || [] }, 'AsistenteService');
  }

  // ---------- Contexto para el modelo de lenguaje ----------
  async #datos(ctx) {
    const rol = ctx.usuario.rol, admin = rol === 'ADMIN', vend = rol === 'VENTAS' ? ctx.usuario.id : null, repo = this.asistenteRepo;
    const d = { fechaHora: new Date().toLocaleString('es-CO'), usuario: { nombre: ctx.usuario.nombre, rol } };
    d.productos = (await repo.productosDetalle()).map(x => ({ ref: x.referencia, nombre: x.nombre, categoria: x.categoria, proveedor: x.proveedor, existencias: x.existencias, minimo: x.stock_minimo, bajoMinimo: x.existencias <= x.stock_minimo, precio: Number(x.precio), ...(admin ? { costo: Number(x.costo) } : {}) }));
    d.pedidosPorEstado = (await repo.pedidosPorEstado(vend)).map(x => ({ estado: x.estado, cantidad: x.n, ...(rol !== 'BODEGA' ? { total: Number(x.total) } : {}) }));
    d.pedidosRecientes = (await repo.pedidosRecientes(vend)).map(x => ({ codigo: x.codigo, estado: x.estado, total: Number(x.total), fecha: x.creado }));
    d.movimientosRecientes = (await repo.movimientosRecientes()).map(x => ({ tipo: x.tipo, ref: x.referencia, cantidad: x.cantidad, stockResultante: x.stock_resultante, fecha: x.fecha }));
    if (this.seguridad.verificarPermiso(rol, 'registrarCompra').exito) d.comprasRecientes = (await repo.comprasRecientes()).map(x => ({ codigo: x.codigo, proveedor: x.proveedor, total: Number(x.total), fecha: x.fecha }));
    const tks = await this.ticketRepo.listar({ estado: 'ACTIVOS', soloUsuarioId: admin ? null : ctx.usuario.id, limite: 40 });
    d.ticketsActivos = tks.map(x => ({ codigo: x.codigo, titulo: x.titulo, descripcion: String(x.descripcion || '').slice(0, 200), tipo: x.tipo, prioridad: x.prioridad, estado: x.estado, responsable: x.responsable, horasAbierto: x.horas_abierto, slaHoras: x.sla_horas, vencido: !!x.vencido, origen: x.origen }));
    if (admin) {
      d.indicadoresTickets = await this.ticketRepo.indicadores();
      const v = await repo.ventas(); d.ventas = { hoy: Number(v.hoy.t), pedidosHoy: v.hoy.n, mes: Number(v.mes.t), pedidosMes: v.mes.n };
      d.conteos = await repo.conteos();
      d.auditoriaReciente = (await repo.auditoriaReciente()).map(x => ({ fecha: x.fecha, usuario: x.usuario_nombre, accion: x.accion, entidad: `${x.entidad} ${x.entidad_id ?? ''}`.trim(), detalle: String(x.detalle || '').slice(0, 100) }));
    }
    return d;
  }

  async #sistema(ctx) {
    const manual = MANUAL.map(s => `## ${s.t}\n${s.x}`).join('\n');
    return `${SISTEMA_BASE}\n\nROL DE QUIEN ESCRIBE: ${ctx.usuario.rol}${ctx.usuario.rol === 'ADMIN' ? '' : ' (no tiene acceso a ventas totales, costos ni auditoría; si los pide, explícalo amablemente)'}.\n\nMANUAL DEL SISTEMA:\n${manual}\n\nDATOS ACTUALES (JSON):\n${JSON.stringify(await this.#datos(ctx))}`;
  }

  /** Separa las líneas "ACCION: {...}" del texto y las valida (permisos, códigos reales, valores permitidos). */
  async #extraerAcciones(bruto, ctx) {
    const acciones = [];
    const texto = bruto.replace(/^\s*ACCION:\s*(\{.*\})\s*$/gm, (_m, js) => {
      try { acciones.push(JSON.parse(js)); } catch { /* acción mal formada: se ignora */ }
      return '';
    }).replace(/\n{3,}/g, '\n\n').trim();
    const validas = [];
    for (const a of acciones.slice(0, 5)) {
      if (a?.tipo === 'crear_ticket' && this.seguridad.verificarPermiso(ctx.usuario.rol, 'crearTicket').exito) {
        const titulo = String(a.titulo || '').trim().slice(0, 120);
        if (titulo.length >= 3) validas.push({ tipo: 'crear_ticket', titulo, descripcion: String(a.descripcion || '').slice(0, 2000), etiqueta: `Crear ticket: ${titulo}` });
      } else if (a?.tipo === 'reclasificar' && ctx.usuario.rol === 'ADMIN') {
        const tp = String(a.tipoTicket || '').toUpperCase(), pr = String(a.prioridad || '').toUpperCase();
        const t = (await this.ticketRepo.listar({ buscar: String(a.codigo || ''), limite: 5 })).find(x => x.codigo === String(a.codigo));
        if (t && TIPOS.includes(tp) && PRIORIDADES.includes(pr)) validas.push({ tipo: 'reclasificar', ticketId: t.id, codigo: t.codigo, tipoTicket: tp, prioridad: pr, etiqueta: `${t.codigo}: ${t.prioridad} → ${pr}` });
      }
    }
    return { texto, acciones: validas };
  }

  // ---------- Modo básico (sin modelo de lenguaje) ----------
  async #basico(mensaje, hist, ctx) {
    const t = norm(mensaje), rol = ctx.usuario.rol, admin = rol === 'ADMIN', vend = rol === 'VENTAS' ? ctx.usuario.id : null;
    const ok = (texto, acciones) => ({ texto, acciones });

    let m = mensaje.match(/^\s*clasific\w*\s*[:\-]?\s*(.+)$/is);
    if (m) { const r = await this.clasificador.clasificarLocal(m[1]); return ok(`🤖 Clasificación de la IA:\n• Tipo: ${r.tipo}\n• Prioridad: ${r.prioridad}\n• ${r.justificacion}`); }

    m = mensaje.match(/\b(cre\w+|abr\w+|genera\w*|registra\w*|levanta\w*)\s+(un\s+|una\s+)?(ticket|solicitud|incidente)\s*(?:de|para|sobre|que|por)?\s*[:\-]?\s*(.{4,})$/is);
    if (m) {
      const texto = m[4].trim(), c = await this.clasificador.clasificarLocal(texto);
      return ok(`Listo, así lo clasificaría: **${c.tipo}** con prioridad **${c.prioridad}**. ¿Lo creo?`, [{ tipo: 'crear_ticket', titulo: texto.slice(0, 120), descripcion: texto, etiqueta: `Crear ticket: ${texto.slice(0, 50)}` }]);
    }

    if (/(revis|evalu|analiz|audit|chequ|mir[ae]).*(ticket|prioridad|solicitud)|prioridad(es)?.*(correct|bien|adecuad|ajust)|(ticket|solicitud).*prioridad/.test(t)) {
      if (!admin) {
        const l = await this.ticketRepo.listar({ estado: 'ACTIVOS', soloUsuarioId: ctx.usuario.id });
        return ok(l.length ? `Tus tickets activos y su prioridad:\n` + l.map(x => `• ${x.codigo} [${x.prioridad}] ${x.titulo}`).join('\n') + '\n\nSolo el Administrador puede pedirme que revise y cambie prioridades.' : 'No tienes tickets activos.');
      }
      const rev = (await this.tickets.revisionIA(ctx)).datos || [];
      const cuenta = Object.fromEntries(PRIORIDADES.map(p => [p, 0])); rev.forEach(x => cuenta[x.actual.prioridad]++);
      const resumen = `Tickets activos por prioridad: 🔴 ${cuenta.CRITICA} críticos · 🟠 ${cuenta.ALTA} altos · 🔵 ${cuenta.MEDIA} medios · ⚪ ${cuenta.BAJA} bajos.`;
      const cambios = rev.filter(x => x.cambia);
      if (!rev.length) return ok('No hay tickets activos para revisar (las alertas automáticas de stock no se reclasifican).');
      if (!cambios.length) return ok(`${resumen}\n\nRevisé ${rev.length} ticket(s) y las prioridades me parecen adecuadas ✅.`);
      return ok(`${resumen}\n\nRevisé ${rev.length} ticket(s) y propongo cambiar ${cambios.length}:\n` + cambios.map(x => `• ${x.codigo} "${x.titulo}": ${x.actual.prioridad} → **${x.sugerido.prioridad}**${x.actual.tipo !== x.sugerido.tipo ? ` (tipo ${x.actual.tipo} → ${x.sugerido.tipo})` : ''}\n   ↳ ${x.motivo}`).join('\n'),
        [{ tipo: 'aplicar_revision', cambios: cambios.map(x => ({ id: x.id, tipo: x.sugerido.tipo, prioridad: x.sugerido.prioridad, motivo: x.motivo })), etiqueta: `Aplicar los ${cambios.length} cambios` }]);
    }

    const prods = await this.asistenteRepo.productos();
    if (/(bajo|debajo|por debajo).*minimo|stock bajo|por reponer|que (hay que )?reponer|necesit\w* reponer|que (me )?falta/.test(t)) {
      const l = prods.filter(p => p.existencias <= p.stock_minimo);
      return ok(l.length ? `⚠ Hay ${l.length} producto(s) en o bajo el stock mínimo:\n` + l.map(p => `• ${p.referencia} ${p.nombre}: ${p.existencias} uds (mínimo ${p.stock_minimo})`).join('\n') : '✅ Ningún producto está bajo el stock mínimo.');
    }
    if (/agotad|sin stock|sin existencias|en cero/.test(t)) {
      const l = prods.filter(p => p.existencias === 0);
      return ok(l.length ? `🔴 Productos agotados:\n` + l.map(p => `• ${p.referencia} ${p.nombre}`).join('\n') : '✅ No hay productos agotados.');
    }
    if (/\b(ventas?|vendimos|facturaci\w*|ingresos|vendido)\b/.test(t)) {
      if (!admin) return ok('🔒 Las cifras de ventas solo las puede consultar el Administrador.');
      const v = await this.asistenteRepo.ventas();
      return ok(`💰 Ventas (pedidos confirmados y despachados):\n• Hoy: ${cop(v.hoy.t)} (${v.hoy.n} pedidos)\n• Este mes: ${cop(v.mes.t)} (${v.mes.n} pedidos)`);
    }
    if (/pedido/.test(t)) {
      if (/pendiente/.test(t)) {
        const l = await this.asistenteRepo.pedidosPendientes(vend);
        return ok(l.length ? `🕒 Pedidos pendientes${vend ? ' (los tuyos)' : ''}:\n` + l.map(p => `• ${p.codigo} — ${cop(p.total)}`).join('\n') : '✅ No hay pedidos pendientes.');
      }
      if (!/como|cómo|donde|dónde|puedo|crear|hacer/.test(t)) {
        const l = await this.asistenteRepo.pedidosPorEstado(vend);
        return ok(l.length ? `📦 Pedidos${vend ? ' (los tuyos)' : ''} por estado:\n` + l.map(p => `• ${p.estado}: ${p.n}`).join('\n') : 'Aún no hay pedidos.');
      }
    }
    if (/ticket|solicitud|incidente/.test(t) && !/como|cómo|que es|qué es/.test(t)) {
      const l = await this.ticketRepo.listar({ estado: 'ACTIVOS', soloUsuarioId: admin ? null : ctx.usuario.id, vencidos: /vencid/.test(t) });
      return ok(l.length ? `🎫 Tickets ${/vencid/.test(t) ? 'vencidos' : 'activos'}${admin ? '' : ' (tuyos)'}:\n` + l.slice(0, 12).map(x => `• ${x.codigo} [${x.prioridad}] ${x.titulo}${x.vencido ? ' ⏰ vencido' : ''}`).join('\n') : '✅ No hay tickets en esa situación.');
    }
    if (/\b(gracias|muchas gracias|listo|perfecto|ok|genial|chao|hasta luego)\b/.test(t) && t.length < 30) return ok(elige(['¡Con gusto! 😊', 'Para eso estoy. ¿Algo más?', '¡Listo! Aquí sigo por si necesitas algo más.']));
    if (/\b(quien eres|que eres|como te llamas)\b/.test(t)) return ok('Soy Dorada IA, la asistente del sistema de La Dorada. Consulto el inventario, los pedidos y los tickets, reviso prioridades y te explico cómo usar el sistema.');
    if (/\b(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|que mas)\b/.test(t) && t.length < 40) return ok(`${elige(['¡Hola', '¡Buenas', '¡Qué más'])} ${ctx.usuario.nombre}! ¿En qué te ayudo? Puedo revisar el stock, los pedidos, los tickets (y sus prioridades) o explicarte cómo hacer algo en el sistema.`);

    // Producto por nombre/referencia (con memoria: "¿y cuánto vale ese?")
    const buscar = txt => { const w = tokenizar(txt).filter(x => !/^(stock|existe|cuant|hay|prod|unida|tiene|queda|preci|valor|cuest|vale|dime|dame|cual|sobre|info)/.test(x)); return prods.filter(p => { const n = norm(p.nombre + ' ' + p.referencia); return w.some(x => n.includes(x.slice(0, 5))) || norm(txt).includes(norm(p.referencia)); }).slice(0, 5); };
    let hallados = buscar(mensaje);
    if (!hallados.length && /\b(ese|esa|eso|este|esta|tambien|y de|y el|y la)\b/.test(t)) for (const h of [...hist].reverse().filter(x => x.de === 'yo')) { hallados = buscar(h.texto); if (hallados.length) break; }
    if (hallados.length) return ok('📋 Esto encontré:\n' + hallados.map(p => `• ${p.referencia} ${p.nombre}: ${p.existencias} uds (mínimo ${p.stock_minimo}), precio ${cop(p.precio)}${p.existencias <= p.stock_minimo ? ' ⚠ bajo el mínimo' : ''}`).join('\n'));

    // Manual del sistema ("¿cómo hago…?")
    const q = new Set(tokenizar(mensaje).map(x => x.slice(0, 5)));
    const mejor = MANUAL.map(s => ({ s, p: tokenizar(s.k + ' ' + s.t).filter(x => q.has(x.slice(0, 5))).length })).sort((a, b) => b.p - a.p)[0];
    if (mejor && mejor.p >= 1) return ok(`📘 ${mejor.s.t}: ${mejor.s.x}`);

    return ok(`Mmm, en este modo básico no logré entender eso 🤔. Sé consultar stock, pedidos, tickets, revisar prioridades y explicar el sistema; por ejemplo: "revisa las prioridades de los tickets" o "¿cuánto hay de jabón?".\n\n💡 Para conversar conmigo libremente${admin ? ', abre ⚙ Configurar IA y pega una clave gratis de Gemini (2 minutos)' : ', pídele al Administrador que conecte un modelo gratis en ⚙ Configurar IA'}.`);
  }
}
