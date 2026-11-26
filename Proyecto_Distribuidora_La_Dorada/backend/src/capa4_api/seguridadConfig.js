// CAPA 4: API - Configuración de seguridad por perfiles (Documento 01 Oportunidad 3 / Documento 02 Estrategia 3, Fase 1)
// Perfil 'dev' (por defecto) o 'prod', según APP_PROFILE (o NODE_ENV=production).
// CORS con LISTA BLANCA de orígenes: ya no se usa el comodín "*".
//   dev : localhost/127.0.0.1 (puertos 3000 y 4200) + los orígenes de CORS_ORIGINS (p. ej. el túnel ngrok de pruebas).
//   prod: SOLO los orígenes de CORS_ORIGINS (separados por coma).
// Las peticiones del mismo origen (la app Angular servida por este mismo servidor) no necesitan CORS.
export function perfil(env = process.env) {
  const p = String(env.APP_PROFILE || (env.NODE_ENV === 'production' ? 'prod' : 'dev')).toLowerCase();
  return p === 'prod' ? 'prod' : 'dev';
}

export function origenesPermitidos(env = process.env) {
  const extra = String(env.CORS_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean).filter(o => o !== '*');
  const locales = ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:4200', 'http://127.0.0.1:4200'];
  return perfil(env) === 'prod' ? extra : [...locales, ...extra];
}

export function opcionesCors(env = process.env) {
  const lista = origenesPermitidos(env);
  return {
    origin: (origen, cb) => cb(null, !origen || lista.includes(origen)), // sin cabecera Origin = mismo origen / herramientas
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600
  };
}

/** Cabeceras de seguridad básicas (checklist de hardening). */
export function cabecerasSeguridad(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.removeHeader('X-Powered-By');
  next();
}
