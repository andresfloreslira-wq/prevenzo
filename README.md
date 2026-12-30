# Sistema HSEQ

Sistema de gestión para prevencionistas de riesgos: hallazgos con plan de acción, personas con semáforo de documentos, charlas y AST con firma en pantalla, inspecciones con checklist, mapa de riesgo de la faena e informes en PDF y Excel. Funciona en el computador y en el celular, y permite registrar sin señal.

No necesita instalar paquetes: solo Node.js 22.13 o superior (aquí se probó con Node 24).

## Cómo partir

```bash
npm run seed     # carga datos de ejemplo y usuarios de prueba (una sola vez)
npm start        # abre el sistema en http://localhost:3000
```

Las claves de los usuarios de prueba quedan en `data/credenciales-demo.txt`. Para ver cada rol, entra con el usuario que corresponda:

| Usuario | Rol | Qué puede hacer |
|---|---|---|
| admin@demo.hseq.cl | Administrador | Todo, incluida la gestión de usuarios |
| prevencion@demo.hseq.cl | Prevencionista | Todo, menos gestionar usuarios; verifica y cierra hallazgos |
| gerencia@demo.hseq.cl | Gerencia | Solo consulta: indicadores e informes |
| munoz@, rojas@, araya@, soto@demo.hseq.cl | Supervisor | Crea hallazgos, charlas e inspecciones; avanza sus acciones |
| mandante@demo.hseq.cl | Mandante | Solo lectura de las obras que se le asignen |

## Empezar con tu empresa real

1. Borra la carpeta `data/` (elimina los datos de ejemplo).
2. Crea tu organización y tu usuario administrador:
   ```bash
   npm run init-org -- --org "Mi Empresa SpA" --rut 76123456-7 --email yo@miempresa.cl --name "Mi Nombre"
   ```
   Tu clave queda en `data/credenciales-admin.txt`. Cámbiala en Configuración → Mi cuenta.
3. Entra y crea tus obras en Configuración → Obras.
4. Carga los trabajadores y sus documentos con Personas → Importar CSV.
5. Crea los usuarios (supervisores, gerencia, mandantes) en Configuración → Usuarios.

## Cómo se alimenta

| Dato | Cómo entra | Quién |
|---|---|---|
| Obras, usuarios, plazos, metas, plantillas | Configuración | Administrador / prevencionista |
| Trabajadores | Personas → Agregar, o Importar CSV | Prevencionista |
| Documentos de trabajadores | Ficha del trabajador (archivo y vencimiento) o CSV | Prevencionista |
| Entrega de EPP | Ficha del trabajador, con firma | Prevencionista |
| Hallazgos | Hallazgos → Nuevo, o automáticos desde una inspección | Supervisores y prevencionista |
| Charlas y AST | Charlas y AST → Nuevo registro, con firma de cada asistente | Supervisores y prevencionista |
| Inspecciones | Inspecciones → Nueva (realizar o programar) | Supervisores y prevencionista |

**Formato del CSV** (separado por coma o punto y coma; el RUT se valida):

```csv
rut;nombre;cargo;obra
12345678-5;Luis Contreras;Soldador;Montaje Línea 220 kV
```
Para documentos: `rut;tipo;vence;emite`, con fechas como `31-12-2026` o `2026-12-31`.

## Usarlo desde el celular en la obra

Por defecto el servidor solo responde en tu propio equipo. Para abrirlo desde el celular en la misma red:

```bash
set HOST=0.0.0.0 && npm start
```
Luego abre `http://<IP-de-tu-PC>:3000` en el celular. Para instalarlo como aplicación y usar el modo sin señal, el navegador exige una dirección segura (HTTPS), así que el siguiente paso es publicarlo en un servidor con HTTPS. Con `HSEQ_COOKIE_SECURE=1` la sesión se marca solo para HTTPS.

**Sin señal:** hallazgos, charlas con firmas e inspecciones se guardan en el teléfono y se envían solos al volver la conexión. Cada registro lleva un identificador propio, por lo que reenviarlo nunca lo duplica. Los cambios de estado de un hallazgo sí necesitan conexión.

## Fotos con GPS, fecha, hora y autor

Cada foto de un hallazgo (también las de inspecciones y las de cierre) guarda la fecha y hora de la toma, quién la tomó y las coordenadas GPS del teléfono. Esos datos quedan además impresos en una franja al pie de la propia imagen, así la evidencia se sostiene aunque la foto se comparta sola. Se ven bajo cada foto en el hallazgo, en el mapa y en el informe de hallazgos.

## Mapa de riesgo

Menú **Mapa de riesgo**. Reúne los hallazgos por zona sobre el mapa real de la faena (OpenStreetMap):

- **Calor por zonas**: dónde se concentra el riesgo; un crítico pesa el triple que uno leve.
- **Pines por hallazgo**: al tocar uno se abre la foto tomada en terreno con su GPS, su fecha y su autor, y desde ahí el hallazgo completo.
- **Comparación por zona y mes** (1, 3, 6 o 12 meses) con la tendencia del mes actual contra el anterior, para ver si el riesgo baja. También se descarga en Excel desde Informes.

Para que el mapa quede centrado, marca la ubicación de cada obra en Configuración → Obras → Ubicación (buscando la dirección, con el GPS del teléfono o tocando el mapa). La **zona** del hallazgo (campo "Área o zona") es la que agrupa: usa siempre los mismos nombres; el formulario sugiere los ya usados. Un hallazgo sin GPS pero con zona conocida se ubica en el centro de su zona. Sin internet, el mapa sigue mostrando pines y calor sobre una grilla.

## Módulos por empresa

Desde el panel **Plataforma** (cuenta superadmin) se elige qué módulos tiene cada empresa: Mapa de riesgo, Accidentes e índices, Avisos por correo y WhatsApp, Matriz IPER, Permisos de trabajo y Formatos propios. El núcleo (hallazgos, personas, charlas, inspecciones e informes) siempre está.

- **Accidentes e índices**: registro de accidentes del trabajo, de trayecto e incidentes; investigación con causas y acciones correctivas; horas hombre por obra y mes; índices de frecuencia y gravedad, tasas de accidentabilidad y siniestralidad.
- **Matriz IPER**: peligros y riesgos por obra con método P × C (1-2-4), jerarquía de controles, riesgo residual, acciones y exportación.
- **Permisos de trabajo**: altura, caliente, espacio confinado (con mediciones de gases), eléctrico, excavación e izaje; verificaciones, firmas, aprobación y cierre. No se aprueba si un ejecutante tiene vencido el documento que exige el trabajo.
- **Formatos propios**: la empresa (o la plataforma) sube su Word (.docx) — registro de asistencia, AST o inspección. Prevenzo detecta los campos, las casillas y las tablas de asistentes o de checklist; se revisan tocando las celdas en la vista previa. Cada charla o inspección se descarga sobre ese formato en Word (idéntico al original) o en vista para guardar como PDF. Para formatos poco comunes hay detección con IA si el servidor tiene la variable `HSEQ_ANTHROPIC_API_KEY`.

## Sistema de gestión integrado (ISO 9001 · 14001 · 45001)
Módulo `sgi`. Pestañas:
- **Ruta de implementación**: 11 pasos alineados a la estructura de alto nivel (cláusulas 4 a 10 + certificación). Cada paso explica qué pide la norma, cómo hacerlo en Prevenzo y qué revisará el auditor. El avance por norma se calcula solo con los datos del sistema (registros, documentos, charlas, inspecciones, IPER, permisos, accidentes) y con tareas manuales.
- **Registros**: FODA, partes interesadas, riesgos y oportunidades, requisitos legales, aspectos ambientales, objetivos y metas, competencias, comunicaciones, proveedores, gestión del cambio, emergencias, auditorías, revisión por la dirección (con entradas automáticas), no conformidades y participación. Cada uno trae explicación, ejemplos editables, cálculos (nivel, significancia, avance) y un corrector que marca lo que un auditor observaría. Las no conformidades y riesgos pueden crear acciones en Hallazgos.
- **Documentos**: plantillas editables (política, alcance, procedimientos, plan de emergencia, Ley Karin…), subida de PDF/Word/Excel con clasificación automática (código, tipo, cláusula y carpeta), versiones, aprobación por gerencia, toma de conocimiento, descarga en Word o PDF, listado maestro y exportación en carpetas lista para Google Drive o SharePoint.
- **Participación**: enlace y código QR para que la operación envíe sugerencias, reportes de peligro e ideas de metas sin cuenta (puede ser anónimo). Llegan como aviso a prevención.
- **Asistente IA**: conversa, orienta, corrige y propone metas y documentos con los datos reales de la empresa; las propuestas se agregan con un clic. La clave de Anthropic se ingresa y se prueba en **Plataforma → 🤖 Inteligencia artificial** (se guarda cifrada) o con la variable `HSEQ_ANTHROPIC_API_KEY`; sin clave funciona un orientador con reglas. Modelo configurable con `HSEQ_AI_MODEL`.

## Cuentas y contraseñas
- Al crear un usuario (desde la empresa o desde Plataforma) le llega un **correo de bienvenida** desde el correo de la plataforma, con un enlace para crear su contraseña (72 horas) y el manual.
- **¿Olvidaste tu contraseña?** en el ingreso envía un enlace de 1 hora, de un solo uso.
- Las claves temporales obligan a crear una propia al entrar.
- Correo de la plataforma: variables `HSEQ_MAIL_HOST`, `HSEQ_MAIL_PORT`, `HSEQ_MAIL_USER`, `HSEQ_MAIL_PASS` (y opcionales `HSEQ_MAIL_FROM`, `HSEQ_MAIL_NAME`), más `HSEQ_APP_URL`. Si una empresa no configuró su propio correo de avisos, sus avisos salen también por aquí.
- Manuales: `/manuales/usuario.html` y `/manuales/superadmin.html`.

## Informes

Informes → abre el informe en una pestaña nueva. Usa "Imprimir o guardar como PDF" para obtener el PDF con tu logo (súbelo en Configuración → Mi cuenta), las fotos y las firmas. "Descargar Excel" baja una planilla .xlsx real (hallazgos con coordenadas, nómina, informe mensual y riesgo por zona). Agregando `format=csv` a la dirección del informe se obtiene el CSV de antes.

## Pruebas

```bash
npm test
```
41 pruebas automáticas: reglas de negocio, RUT, CSV, claves, inicio de sesión, permisos por rol, aislamiento entre empresas, idempotencia, firmas, importación, informes, Excel, mapa de riesgo, metadatos de fotos y actualización de bases existentes.

## Actualizar una instalación existente

Al iniciar, el sistema agrega solo las columnas nuevas (ubicación de obras y datos de cada foto) sin borrar nada. Los datos de demostración antiguos no traen coordenadas: para ver el mapa de ejemplo, borra `data/` y vuelve a correr `npm run seed`.

## Qué todavía no incluye

- Marcado de fotos (círculos, flechas) a mano sobre la imagen.
- Índices de frecuencia y gravedad: requieren registrar accidentes y horas trabajadas (módulo de incidentes).
- Avisos automáticos por correo o WhatsApp cuando una acción está por vencer (hoy se ven en Inicio).
- PDF generado en el servidor: hoy el PDF sale desde el navegador ("Imprimir o guardar como PDF").
- Matriz IPER, permisos de trabajo y módulo de calidad y medio ambiente.

## Estructura

```
server/   API y reglas de negocio (Node + SQLite)
web/      Aplicación web (sin dependencias)
test/     Pruebas automáticas
db/       Modelo PostgreSQL para producción (ver db/README.md)
data/     Base de datos y archivos subidos (no se versiona)
```

Respaldo: copia la carpeta `data/` completa (base de datos y archivos subidos).
