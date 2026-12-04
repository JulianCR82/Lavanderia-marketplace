# Panel web administrativo

Aplicación separada React + Vite + TypeScript, elegida por el usuario el
2026-12-01. Consultar las instrucciones raíz y los contratos de `docs/`.

- Organizar por capacidades en `src/features`; permisos, transiciones y auditoría
  pertenecen a la API NestJS, no al navegador.
- Mantener la identidad visual de `docs/brand.md` en un único archivo de estilos.
  Usar HTML semántico, labels, foco visible y confirmaciones de acciones sensibles.
- Usar las sesiones opacas existentes. Guardar el token solo en memoria de la
  pestaña; no usar URLs, localStorage, sessionStorage ni logs para credenciales.
  El backend valida PLATFORM_ADMIN en cada operación. La API controla expiración.
- `VITE_*` es público. Nunca copiar secretos de la API al panel. El proxy `/api`
  sirve para desarrollo; no sustituye configurar HTTPS y rutas en producción.
- Usar pnpm. Verificar `pnpm --dir apps/admin lint`, `test` y `build`.
  Las pruebas DOM no sustituyen revisión visual en navegador.
- No habilitar roles de administración en cuentas desde el panel ni implementar
  pagos, publicación o historias adicionales como efecto secundario.
