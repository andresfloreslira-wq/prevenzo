# Modelo PostgreSQL (referencia para producción)

El sistema actual usa SQLite (`server/schema.sql`) para que funcione sin instalar nada. Esta carpeta guarda el modelo equivalente para PostgreSQL, pensado para cuando haya varios clientes en un servidor:

- `001_schema_gestion.sql`: tablas, tipos, vistas (semáforo, hallazgos vencidos, indicadores por obra) y aislamiento por organización con RLS.
- `002_seed_demo.sql`: datos de demostración equivalentes a `npm run seed`.

Para probarlo necesitas PostgreSQL 15 o superior:

```bash
psql postgresql://usuario:clave@localhost:5432/hseq -f 001_schema_gestion.sql
psql postgresql://usuario:clave@localhost:5432/hseq -f 002_seed_demo.sql
```

Diferencias respecto del SQLite actual: aquí un usuario puede pertenecer a varias organizaciones, hay tabla de firmas independiente, bitácora de notificaciones y el login se delega a un proveedor externo (`users.auth_id`). Migrar implica reemplazar `server/db.js` y las consultas por un cliente PostgreSQL; las reglas de negocio de `server/lib/rules.js` no cambian.
