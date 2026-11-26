# Checklist de hardening — La Dorada S.A.S. (Estrategia 3, Fase 1)

Hecho en el código
- [x] CORS sin comodín: lista blanca por perfil (`APP_PROFILE=dev|prod`, `CORS_ORIGINS`).
- [x] Cabeceras de seguridad (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), sin `X-Powered-By`.
- [x] Perfil `prod` exige `JWT_SECRET` (el servidor no arranca sin él).
- [x] Auditoría con IP, valores anterior/nuevo e intentos de login fallidos.
- [x] Datos personales de clientes enmascarados antes de enviar texto a la IA.

Antes de pasar a producción (manual)
- [ ] `APP_PROFILE=prod` y `CORS_ORIGINS=https://su-dominio` (solo orígenes autorizados).
- [ ] `JWT_SECRET` largo y aleatorio; cambiar contraseñas de prueba y la de PostgreSQL.
- [ ] Servir detrás de HTTPS; no dejar el túnel ngrok abierto.
- [ ] Restringir el acceso a PostgreSQL (no exponer el puerto 5432).

Fase 2 (recomendada, no implementada): política de tratamiento de datos personales (Ley 1581 de 2012), aviso y consentimiento, enmascaramiento por rol, respaldos automáticos y prueba de restauración, responsable de TI.
