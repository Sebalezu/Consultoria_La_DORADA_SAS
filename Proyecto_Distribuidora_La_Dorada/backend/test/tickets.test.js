// Pruebas de los módulos nuevos: tickets con IA, alertas de stock mínimo, auditoría ampliada y CORS por perfiles
import test from 'node:test';
import assert from 'node:assert/strict';
import { StorageDriver } from '../src/capa2_persistencia/Database.js';
import { crearContenedor } from '../src/capa4_api/contenedor.js';
import { crearApp } from '../src/capa4_api/app.js';
import { origenesPermitidos } from '../src/capa4_api/seguridadConfig.js';
import { ClasificadorIAService } from '../src/capa3_servicios_negocio/ClasificadorIAService.js';

const driver = await StorageDriver.crear({ connectionString: process.env.TEST_DATABASE_URL || 'postgresql://postgres:cuesta2016@localhost:5432/la_dorada_test' });
await driver.restaurarSemilla();
const cont = crearContenedor(driver);
await cont.tickets.barrido();
const server = crearApp(cont).listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
const tokens = {};
const api = async (m, ruta, body, rol = 'ADMIN', extra = {}) => {
  const r = await fetch(base + ruta, { method: m, headers: { 'Content-Type': 'application/json', ...(tokens[rol] ? { Authorization: 'Bearer ' + tokens[rol] } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
test.before(async () => {
  for (const [rol, email, pw] of [['ADMIN', 'admin@ladorada.co', 'admin123'], ['VENTAS', 'ventas@ladorada.co', 'ventas123'], ['BODEGA', 'bodega@ladorada.co', 'bodega123']])
    tokens[rol] = (await api('POST', '/auth/login', { email, password: pw }, null)).body.datos.token;
});
test.after(async () => { server.close(); await driver.cerrar(); });

test('barrido inicial crea ticket de reposición automático para ASEO-002 (8 <= mínimo 10), sin duplicarse', async () => {
  await cont.tickets.barrido();
  const l = (await api('GET', '/tickets?estado=ACTIVOS')).body.datos.filter(t => t.tipo === 'REPOSICION');
  assert.equal(l.length, 1);
  assert.match(l[0].titulo, /ASEO-002/);
  assert.equal(l[0].origen, 'AUTOMATICO');
  assert.equal(l[0].responsable_rol, 'ADMIN');
});

test('crear ticket: la IA local gratuita clasifica sin claves y asigna SLA por prioridad', async () => {
  const r = await api('POST', '/tickets', { titulo: 'Urgente: se agotó el detergente', descripcion: 'No quedan unidades en bodega' }, 'BODEGA');
  assert.equal(r.status, 201);
  assert.equal(r.body.datos.tipo, 'REPOSICION');
  assert.equal(r.body.datos.prioridad, 'ALTA');
  assert.equal(r.body.datos.origen, 'IA');
  assert.match(r.body.datos.ia_justificacion, /IA local/);
  assert.equal(r.body.datos.sla_horas, 8);
});

test('validaciones del ticket', async () => {
  assert.equal((await api('POST', '/tickets', { titulo: 'ab' }, 'VENTAS')).status, 400);
  assert.equal((await api('POST', '/tickets', { titulo: 'Algo', productoId: 999 }, 'VENTAS')).status, 404);
});

test('IA: clasifica con JSON del modelo y enmascara datos personales de clientes', async () => {
  let enviado = '';
  const c = new ClasificadorIAService({
    ticketRepo: cont.tickets.ticketRepo,
    env: { ANTHROPIC_API_KEY: 'x' },
    fetchFn: async (_u, o) => { enviado = JSON.parse(o.body).messages[0].content; return { ok: true, json: async () => ({ content: [{ type: 'text', text: '{"tipo":"INCIDENTE","prioridad":"CRITICA","justificacion":"No se puede vender"}' }] }) }; }
  });
  const r = await c.clasificar('Falla el sistema', 'Tienda La Esquina, correo laesquina@correo.co tel 3001112233 no puede comprar');
  assert.deepEqual([r.origen, r.tipo, r.prioridad], ['IA', 'INCIDENTE', 'CRITICA']);
  assert.ok(!/Esquina|@|3001112233/.test(enviado), 'no debe viajar información personal: ' + enviado);
  assert.match(enviado, /\[CLIENTE\]/);
});

test('IA: si falla el modelo externo, responde la IA local; con AI_PROVIDER=none quedan las reglas', async () => {
  for (const fetchFn of [async () => { throw new Error('sin red'); }, async () => ({ ok: true, json: async () => ({ content: [{ text: 'no soy json' }] }) }), async () => ({ ok: false, status: 500 })]) {
    const c = new ClasificadorIAService({ ticketRepo: cont.tickets.ticketRepo, env: { ANTHROPIC_API_KEY: 'x' }, fetchFn });
    const r = await c.clasificar('El sistema no funciona', 'error al facturar');
    assert.equal(r.origen, 'IA'); assert.equal(r.tipo, 'INCIDENTE'); assert.match(r.justificacion, /IA local/);
  }
  const sin = new ClasificadorIAService({ ticketRepo: cont.tickets.ticketRepo, env: { AI_PROVIDER: 'none' } });
  assert.equal((await sin.clasificar('El sistema no funciona', 'error')).origen, 'REGLAS');
});

test('Administrador corrige la IA; solo ADMIN puede; el indicador de IA lo refleja', async () => {
  const t = await cont.tickets.ticketRepo.crear({ titulo: 'x ticket ia', descripcion: '', tipo: 'OTRO', prioridad: 'BAJA', creadorId: 2, responsableId: 1, origen: 'IA', iaTipo: 'OTRO', iaPrioridad: 'BAJA', slaHoras: 72 });
  assert.equal((await api('PUT', `/tickets/${t.id}/clasificacion`, { tipo: 'INCIDENTE', prioridad: 'ALTA' }, 'VENTAS')).status, 403);
  const r = await api('PUT', `/tickets/${t.id}/clasificacion`, { tipo: 'INCIDENTE', prioridad: 'ALTA' });
  assert.equal(r.status, 200); assert.equal(r.body.datos.corregido_ia, 1); assert.equal(r.body.datos.sla_horas, 8);
  const ind = (await api('GET', '/tickets/indicadores')).body.datos;
  assert.ok(ind.clasificacionesIA >= 2); assert.ok(ind.iaSinCorreccionPct < 100); // hay al menos una corregida
  assert.equal((await api('GET', '/tickets/indicadores', null, 'VENTAS')).status, 403);
});

test('estados: transiciones válidas, permisos y resolución con indicadores', async () => {
  const t = (await api('POST', '/tickets', { titulo: 'Necesito cambiar un precio', descripcion: 'por favor' }, 'VENTAS')).body.datos;
  // VENTAS (creador, no responsable) no puede cambiar estado
  assert.equal((await api('POST', `/tickets/${t.id}/estado`, { estado: 'EN_PROGRESO' }, 'VENTAS')).status, 403);
  assert.equal((await api('POST', `/tickets/${t.id}/estado`, { estado: 'EN_PROGRESO' })).status, 200);
  assert.equal((await api('POST', `/tickets/${t.id}/estado`, { estado: 'EN_PROGRESO' })).status, 409);
  // asignar a VENTAS => ya puede resolver
  assert.equal((await api('POST', `/tickets/${t.id}/asignar`, { responsableId: 2 })).status, 200);
  assert.equal((await api('POST', `/tickets/${t.id}/estado`, { estado: 'RESUELTO', nota: 'Listo' }, 'VENTAS')).status, 200);
  const det = (await api('GET', `/tickets/${t.id}`, null, 'VENTAS')).body.datos;
  assert.equal(det.comentarios.length, 1); assert.ok(det.resuelto);
  const ind = (await api('GET', '/tickets/indicadores')).body.datos;
  assert.ok(ind.resueltos >= 1); assert.equal(ind.dentroSlaPct, 100); assert.ok(ind.tiempoPromedioResolucionHoras !== null);
});

test('visibilidad: BODEGA no ve tickets ajenos', async () => {
  const t = (await api('POST', '/tickets', { titulo: 'Ticket privado de ventas' }, 'VENTAS')).body.datos;
  assert.equal((await api('GET', `/tickets/${t.id}`, null, 'BODEGA')).status, 403);
  assert.ok(!(await api('GET', '/tickets', null, 'BODEGA')).body.datos.some(x => x.id === t.id));
});

test('alertas de stock: baja del mínimo => ticket; llega a 0 => CRITICA; compra => se resuelve solo', async () => {
  const activo = async () => (await api('GET', '/tickets')).body.datos.find(t => t.tipo === 'REPOSICION' && /ASEO-003/.test(t.titulo) && ['ABIERTO', 'EN_PROGRESO'].includes(t.estado));
  assert.equal(await activo(), undefined);
  await api('POST', '/productos/3/ajuste', { existencias: 9, nota: 'conteo' }, 'BODEGA'); // mínimo 10
  let rep = await activo(); assert.ok(rep); assert.equal(rep.prioridad, 'MEDIA');
  await api('POST', '/productos/3/ajuste', { existencias: 0, nota: 'conteo' }, 'BODEGA');
  const rep2 = await activo(); assert.equal(rep2.id, rep.id); assert.equal(rep2.prioridad, 'CRITICA'); assert.equal(rep2.sla_horas, 4);
  const c = await api('POST', '/compras', { proveedorId: 2, items: [{ productoId: 3, cantidad: 50, costoUnitario: 3900 }] }, 'BODEGA');
  assert.equal(c.status, 201);
  assert.equal(await activo(), undefined);
  const resuelto = (await api('GET', `/tickets/${rep.id}`)).body.datos;
  assert.equal(resuelto.estado, 'RESUELTO'); assert.match(resuelto.comentarios[0].texto, /automáticamente/);
});

test('un pedido que deja el producto bajo el mínimo genera el ticket de reposición', async () => {
  const r = await api('POST', '/pedidos', { clienteId: 1, items: [{ productoId: 4, cantidad: 9 }], confirmarInmediatamente: true }, 'VENTAS'); // 14 -> 5, mínimo 6
  assert.equal(r.status, 201);
  const t = (await api('GET', '/tickets')).body.datos.find(t => /ASEO-004/.test(t.titulo) && t.estado === 'ABIERTO');
  assert.ok(t);
});

test('auditoría: valor anterior/nuevo, IP, filtros, login fallido e indicadores', async () => {
  await api('POST', '/auth/login', { email: 'admin@ladorada.co', password: 'mal' }, null);
  const a = (await api('GET', '/auditoria?accion=AJUSTAR_STOCK')).body;
  assert.ok(a.length >= 2); assert.equal(a[0].valor_nuevo, '0'); assert.equal(a[0].valor_anterior, '9'); assert.ok(a[0].ip);
  const f = (await api('GET', '/auditoria?accion=LOGIN_FALLIDO')).body; assert.ok(f.length >= 1);
  const t = (await api('GET', '/auditoria?entidad=ticket&buscar=ASEO-003')).body; assert.ok(t.length >= 1);
  const hoy = new Date().toISOString().slice(0, 10);
  assert.ok((await api('GET', `/auditoria?desde=${hoy}&hasta=${hoy}`)).body.length > 0);
  const ind = (await api('GET', '/auditoria/indicadores')).body;
  assert.equal(ind.pedidosConUsuarioPct, 100); assert.ok(ind.loginsFallidos24h >= 1);
  assert.equal((await api('GET', '/auditoria/indicadores', null, 'VENTAS')).status, 403);
});

test('CORS: sin comodín; solo orígenes de la lista blanca', async () => {
  const ok = await api('GET', '/salud', null, null, { Origin: 'http://localhost:4200' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:4200');
  const mal = await api('GET', '/salud', null, null, { Origin: 'https://sitio-malo.com' });
  assert.equal(mal.headers.get('access-control-allow-origin'), null);
  assert.equal(origenesPermitidos({ APP_PROFILE: 'prod', CORS_ORIGINS: 'https://x.co, *' }).join(), 'https://x.co');
  assert.equal(origenesPermitidos({ APP_PROFILE: 'prod' }).length, 0);
  assert.ok(origenesPermitidos({ APP_PROFILE: 'dev', CORS_ORIGINS: 'https://abc.ngrok.app/' }).includes('https://abc.ngrok.app'));
});

test('IA local: clasifica frases típicas y aprende de las correcciones del Administrador', async () => {
  const c = new ClasificadorIAService({ ticketRepo: cont.tickets.ticketRepo, env: {} });
  assert.equal(c.proveedor(), 'local');
  const casos = [
    ['No podemos vender, el sistema está caído', 'INCIDENTE', 'CRITICA'],
    ['Se acabó el jabón en barra', 'REPOSICION', null],
    ['Por favor crear un cliente nuevo', 'SOLICITUD', null],
    ['Sugerencia para mejorar el color de la pantalla', 'OTRO', 'BAJA'],
    ['Urgente: cliente esperando, se agotó el cloro', 'REPOSICION', 'ALTA']
  ];
  for (const [txt, tipo, prio] of casos) {
    const r = await c.clasificarLocal(txt);
    assert.equal(r.tipo, tipo, txt); if (prio) assert.equal(r.prioridad, prio, txt);
  }
  // aprendizaje: una frase rara que el Administrador corrige a INCIDENTE/CRITICA pasa a clasificarse así
  const rara = 'zumbido extraño en la balanza electrónica';
  const antes = await c.clasificarLocal(rara);
  const t = await cont.tickets.ticketRepo.crear({ titulo: rara, descripcion: '', tipo: 'OTRO', prioridad: 'BAJA', creadorId: 2, responsableId: 1, origen: 'IA', iaTipo: 'OTRO', iaPrioridad: 'BAJA', slaHoras: 72 });
  await api('PUT', `/tickets/${t.id}/clasificacion`, { tipo: 'INCIDENTE', prioridad: 'CRITICA' });
  const despues = await c.clasificarLocal('zumbido extraño en la balanza');
  assert.deepEqual([despues.tipo, despues.prioridad], ['INCIDENTE', 'CRITICA']);
  assert.match(despues.justificacion, /aprendió/);
  assert.ok(antes.tipo !== 'INCIDENTE' || antes.prioridad !== 'CRITICA');
});

test('asistente (ventana de IA): responde con datos reales y respeta el rol', async () => {
  const preg = async (m, rol = 'ADMIN') => (await api('POST', '/asistente', { mensaje: m }, rol)).body.datos.respuesta;
  assert.match(await preg('¿Qué productos están bajo el mínimo?'), /ASEO-002/);
  assert.match(await preg('¿cuántas unidades hay de jabón en barra?'), /ASEO-002.*uds/);
  assert.match(await preg('ventas de hoy y del mes'), /Hoy:/);
  assert.match(await preg('ventas de hoy', 'VENTAS'), /solo las puede consultar el Administrador/);
  assert.match(await preg('clasifica: se acabó el detergente urgente'), /REPOSICION/);
  assert.match(await preg('mis tickets', 'BODEGA'), /ticket|Tickets/i);
  assert.match(await preg('hola'), /¿En qué te ayudo\?/);
  assert.equal((await api('POST', '/asistente', { mensaje: '' })).status, 400);
  const e = (await api('GET', '/asistente/estado')).body.datos; assert.equal(e.proveedor, 'local');
});

const crearTk = (titulo, descripcion = '', rol = 'VENTAS') => api('POST', '/tickets', { titulo, descripcion }, rol).then(r => r.body.datos);

test('prioridad BAJA: consultas, dudas y «no es urgente» ya no salen como ALTA', async () => {
  for (const [txt, desc] of [['Duda sobre cómo exportar un reporte', ''], ['Cambiar el color del botón', 'no es urgente, cuando tengan tiempo'], ['Sugerencia para mejorar el menú', 'solo una idea']]) {
    const t = await crearTk(txt, desc); assert.equal(t.prioridad, 'BAJA', txt); assert.equal(t.sla_horas, 72);
  }
});

test('sugerencia previa de la IA al crear un ticket', async () => {
  const r = await api('POST', '/tickets/sugerencia', { titulo: 'No podemos facturar, el sistema está caído' }, 'VENTAS');
  assert.equal(r.status, 200); assert.equal(r.body.datos.prioridad, 'CRITICA'); assert.equal(r.body.datos.slaHoras, 4);
  assert.equal((await api('POST', '/tickets/sugerencia', { titulo: 'ab' }, 'VENTAS')).status, 400);
});

test('revisión de prioridades por la IA: vista previa, aplicar (solo ADMIN) e historial', async () => {
  // ticket mal priorizado a propósito (consulta puesta en CRITICA)
  const t = await cont.tickets.ticketRepo.crear({ titulo: 'Pregunta sobre el manual de uso', descripcion: 'sin prisa', tipo: 'OTRO', prioridad: 'CRITICA', creadorId: 2, responsableId: 1, origen: 'MANUAL', slaHoras: 4 });
  assert.equal((await api('POST', '/tickets/revision-ia', null, 'VENTAS')).status, 403);
  const rev = (await api('POST', '/tickets/revision-ia')).body.datos;
  const mio = rev.find(x => x.id === t.id);
  assert.ok(mio && mio.cambia); assert.equal(mio.sugerido.prioridad, 'BAJA');
  assert.ok(!rev.some(x => /Reponer ASEO/.test(x.titulo)), 'no reclasifica las alertas automáticas de stock');
  const ap = await api('POST', '/tickets/revision-ia/aplicar', { cambios: [{ id: t.id, tipo: mio.sugerido.tipo, prioridad: 'BAJA', motivo: mio.motivo }] });
  assert.equal(ap.body.datos.actualizados, 1);
  const det = (await api('GET', `/tickets/${t.id}`)).body.datos;
  assert.equal(det.prioridad, 'BAJA'); assert.equal(det.sla_horas, 72); assert.equal(det.corregido_ia, 0);
  assert.ok(det.historial.some(h => h.accion === 'REVISION_IA' && h.valor_anterior === 'OTRO/CRITICA'));
  assert.equal((await api('POST', '/tickets/revision-ia/aplicar', { cambios: [{ id: t.id, tipo: 'OTRO', prioridad: 'ALTA' }] }, 'VENTAS')).status, 403);
});

test('ticket vencido sube una prioridad en la revisión', async () => {
  const r = await cont.clasificador.revisarTicket({ titulo: 'Necesito cambiar un precio', descripcion: '', vencido: true });
  assert.equal(r.prioridad, 'ALTA'); assert.match(r.motivo, /SLA/);
});

test('asistente en modo básico: revisa prioridades y propone aplicarlas (solo ADMIN)', async () => {
  const t = await cont.tickets.ticketRepo.crear({ titulo: 'Duda sobre el kardex', descripcion: 'sin afán', tipo: 'OTRO', prioridad: 'ALTA', creadorId: 2, responsableId: 1, origen: 'MANUAL', slaHoras: 8 });
  const r = (await api('POST', '/asistente', { mensaje: 'revisa los tickets y dime si la prioridad es correcta' })).body.datos;
  assert.match(r.respuesta, /críticos.*altos.*medios.*bajos/s); assert.match(r.respuesta, new RegExp(t.codigo));
  assert.equal(r.acciones[0].tipo, 'aplicar_revision');
  const v = (await api('POST', '/asistente', { mensaje: 'revisa las prioridades de los tickets' }, 'VENTAS')).body.datos;
  assert.deepEqual(v.acciones, []); assert.match(v.respuesta, /Solo el Administrador/);
  const c = (await api('POST', '/asistente', { mensaje: 'crea un ticket: se dañó la balanza de la bodega' }, 'BODEGA')).body.datos;
  assert.equal(c.acciones[0].tipo, 'crear_ticket');
});

test('asistente en modo básico: manual del sistema y memoria de la conversación', async () => {
  const man = (await api('POST', '/asistente', { mensaje: '¿cómo funciona el stock mínimo?' })).body.datos.respuesta;
  assert.match(man, /REPOSICION/);
  const h = [{ de: 'yo', texto: '¿cuánto hay de jabón en barra?' }, { de: 'ia', texto: 'ok' }];
  assert.match((await api('POST', '/asistente', { mensaje: '¿y cuánto vale ese?', historial: h })).body.datos.respuesta, /ASEO-002.*precio/);
});

test('asistente con modelo de lenguaje: conversación con historial, contexto por rol, acciones validadas y respaldo', async () => {
  const llamadas = [];
  const antes = { extra: cont.clasificador.extra, fetchFn: cont.clasificador.fetchFn };
  cont.clasificador.extra = { GEMINI_API_KEY: 'k'.repeat(30), AI_PROVIDER: 'gemini' };
  cont.clasificador.fetchFn = async (url, o) => {
    const b = JSON.parse(o.body); llamadas.push({ url, headers: o.headers, b });
    const ultimo = b.contents.at(-1).parts[0].text;
    const txt = /reclasifica/.test(ultimo)
      ? 'Te propongo bajar ese ticket.\nACCION: {"tipo":"reclasificar","codigo":"TCK-1","tipoTicket":"OTRO","prioridad":"BAJA"}\nACCION: {"tipo":"reclasificar","codigo":"TCK-9999","tipoTicket":"OTRO","prioridad":"BAJA"}\nACCION: {"tipo":"crear_ticket","titulo":"Revisar balanza","descripcion":"x"}'
      : 'Claro, aquí estoy. Hay stock de jabón.';
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: txt }] } }] }) };
  };
  try {
    assert.equal(cont.clasificador.proveedor(), 'gemini'); assert.equal((await api('GET', '/asistente/estado')).body.datos.conversacionLibre, true);
    const h = [{ de: 'yo', texto: 'hola' }, { de: 'ia', texto: '¡Hola!' }];
    const r = (await api('POST', '/asistente', { mensaje: 'cuéntame del jabón de Tienda La Esquina', historial: h })).body.datos;
    assert.equal(r.fuente, 'gemini'); assert.match(r.respuesta, /Claro/);
    const l = llamadas[0];
    assert.equal(l.headers['x-goog-api-key'], 'k'.repeat(30)); assert.ok(!l.url.includes('k'.repeat(30)), 'la clave no va en la URL');
    assert.deepEqual(l.b.contents.map(c => c.role), ['user', 'model', 'user']);              // historial enviado
    const sis = l.b.systemInstruction.parts[0].text;
    assert.match(sis, /MANUAL DEL SISTEMA/); assert.match(sis, /ASEO-002/); assert.match(sis, /ventas/);     // ADMIN ve ventas
    assert.ok(!/Esquina/.test(l.b.contents.at(-1).parts[0].text), 'nombres de clientes enmascarados');
    // el vendedor no recibe ventas ni costos
    await api('POST', '/asistente', { mensaje: 'hola' }, 'VENTAS');
    const sisV = llamadas.at(-1).b.systemInstruction.parts[0].text;
    assert.ok(!/"ventas":/.test(sisV) && !/"costo"/.test(sisV) && !/auditoriaReciente/.test(sisV));
    // acciones: solo las válidas y según el rol
    const ids = (await api('GET', '/tickets')).body.datos; const primero = ids.find(t => t.codigo === 'TCK-1');
    const a = (await api('POST', '/asistente', { mensaje: 'reclasifica el 1' })).body.datos;
    assert.ok(!/ACCION/.test(a.respuesta));
    assert.deepEqual(a.acciones.map(x => x.tipo), primero ? ['reclasificar', 'crear_ticket'] : ['crear_ticket']);
    const av = (await api('POST', '/asistente', { mensaje: 'reclasifica el 1' }, 'VENTAS')).body.datos;
    assert.deepEqual(av.acciones.map(x => x.tipo), ['crear_ticket']);
    // si el modelo falla, responde el modo básico
    cont.clasificador.fetchFn = async () => { throw new Error('sin red'); };
    const f = (await api('POST', '/asistente', { mensaje: 'pedidos pendientes' })).body.datos;
    assert.equal(f.fuente, 'local'); assert.match(f.respuesta, /modo básico/);
  } finally { Object.assign(cont.clasificador, antes); }
});

test('proveedores OpenAI-compatible (Groq) y Ollama: formato de la petición', async () => {
  const visto = [];
  const mk = env => new ClasificadorIAService({ ticketRepo: cont.tickets.ticketRepo, env, fetchFn: async (u, o) => { visto.push({ u, h: o.headers, b: JSON.parse(o.body) }); return { ok: true, json: async () => ({ choices: [{ message: { content: 'hola groq' } }], message: { content: 'hola ollama' } }) }; } });
  const g = mk({ GROQ_API_KEY: 'g'.repeat(30) });
  assert.equal(g.proveedor(), 'openai');
  assert.equal(await g.completar('sis', [{ role: 'assistant', content: 'x' }, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }]), 'hola groq');
  assert.match(visto[0].u, /groq\.com\/openai\/v1\/chat\/completions/); assert.equal(visto[0].h.authorization, 'Bearer ' + 'g'.repeat(30));
  assert.deepEqual(visto[0].b.messages.map(m => m.role), ['system', 'user']); assert.match(visto[0].b.messages[1].content, /a\nb/);
  const o = mk({ OLLAMA_URL: 'http://localhost:11434/' });
  assert.equal(await o.completar('sis', 'hola'), 'hola ollama'); assert.equal(visto[1].u, 'http://localhost:11434/api/chat');
});

test('Configurar IA: solo ADMIN, guarda clave sin exponerla, prueba conexión y audita', async () => {
  assert.equal((await api('GET', '/ia/config', null, 'VENTAS')).status, 403);
  assert.equal((await api('PUT', '/ia/config', { geminiKey: 'x'.repeat(30) }, 'BODEGA')).status, 403);
  assert.equal((await api('PUT', '/ia/config', { geminiKey: 'corta' })).status, 400);
  assert.equal((await api('PUT', '/ia/config', { proveedor: 'inventado' })).status, 400);
  const antes = cont.clasificador.fetchFn;
  cont.clasificador.fetchFn = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) });
  try {
    const clave = 'AIzaSy' + 'a'.repeat(30) + 'WXYZ';
    const g = await api('PUT', '/ia/config', { geminiKey: clave, proveedor: 'auto' });
    assert.equal(g.status, 200); assert.equal(g.body.datos.activo, 'gemini'); assert.equal(g.body.datos.conversacionLibre, true);
    assert.ok(!JSON.stringify(g.body).includes(clave)); assert.match(g.body.datos.gemini.clave, /WXYZ$/);
    assert.ok(!JSON.stringify((await api('GET', '/auditoria?accion=CONFIGURAR_IA')).body).includes(clave));
    const p = (await api('POST', '/ia/probar')).body.datos; assert.equal(p.ok, true); assert.equal(p.respuesta, 'OK');
    cont.clasificador.fetchFn = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid' } }) });
    const mal = (await api('POST', '/ia/probar')).body.datos; assert.equal(mal.ok, false); assert.match(mal.error, /API key not valid/);
    // persistencia: se recarga desde la base
    cont.clasificador.extra = {}; await cont.iaConfig.cargar(); assert.equal(cont.clasificador.proveedor(), 'gemini');
    const q = await api('PUT', '/ia/config', { quitar: 'gemini', proveedor: 'local' });
    assert.equal(q.body.datos.activo, 'local'); assert.equal(q.body.datos.gemini.clave, '');
  } finally { cont.clasificador.fetchFn = antes; }
  assert.equal(cont.clasificador.proveedor(), 'local');
});

test('estadísticas gráficas de tickets: series completas, coherentes y solo para ADMIN', async () => {
  assert.equal((await api('GET', '/tickets/estadisticas', null, 'VENTAS')).status, 403);
  const r = await api('GET', '/tickets/estadisticas?dias=30'); assert.equal(r.status, 200);
  const d = r.body.datos;
  assert.equal(d.dias, 30); assert.equal(d.porDia.length, 30); assert.equal(d.porMes.length, 6);
  assert.deepEqual(d.porEstado.map(x => x.estado), ['ABIERTO', 'EN_PROGRESO', 'RESUELTO', 'CERRADO']);
  assert.deepEqual(d.porPrioridad.map(x => x.prioridad), ['CRITICA', 'ALTA', 'MEDIA', 'BAJA']);
  assert.equal(d.porEstado.reduce((a, x) => a + x.n, 0), d.totales.total);
  assert.equal(d.porPrioridad.reduce((a, x) => a + x.total, 0), d.totales.total);
  assert.equal(d.porTipo.reduce((a, x) => a + x.n, 0), d.totales.total);
  assert.equal(d.porDia.reduce((a, x) => a + x.creados, 0), d.totales.total, 'todos se crearon hoy en la prueba');
  assert.equal(d.porMes.at(-1).n, d.totales.total);
  assert.ok(d.porPrioridad.find(x => x.prioridad === 'BAJA').total >= 1, 'hay tickets BAJA en las pruebas');
  assert.ok(d.tiempoPorPrioridad.every(x => x.sla > 0) && d.tiempoPorPrioridad.some(x => x.horas !== null));
  assert.equal(d.cargaResponsable.reduce((a, x) => a + x.activos, 0), d.totales.activos);
  assert.ok(d.sla.dentro + d.sla.fuera === d.totales.resueltos);
  assert.equal(d.ia.sinCorreccion + d.ia.corregidos, d.ia.total);
  assert.equal((await api('GET', '/tickets/estadisticas?dias=999')).body.datos.dias, 14);
});
