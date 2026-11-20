// Texto del contrato de suscripción de Prevenzo, términos y condiciones y anexo de datos personales.
// Se arma con los datos de cada cliente y se congela (con su huella SHA-256) al enviarlo a firma.
// Es un modelo de referencia: conviene que un abogado lo revise antes de usarlo.
import { esc } from './report-html.js';

export { rut as fmtRut };
export const TERMS_VERSION = 'TyC v1.1 · 15-10-2026';

const uf = (n) => `${Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
const date = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${Number(d)} de ${MES[Number(m) - 1]} de ${y}`;
};
const p = (s) => `<p>${s}</p>`;
// 76543210-3 → 76.543.210-3
const rut = (v) => { const m = /^(\d+)-?([\dkK])$/.exec(String(v ?? '').replace(/\./g, '').trim()); return m ? `${m[1].replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${m[2].toUpperCase()}` : String(v ?? ''); };
const clause = (n, title, body) => `<section class="cl"><h3>${n}. ${title}</h3>${body}</section>`;

export function contractBody(c) {
  const pr = c.provider;
  const cl = c.client;
  const plan = c.plan;
  const mode = plan.billing ?? 'mensual';
  const commit = mode === 'anual_mensual' ? (plan.commit_pct ?? 5) : 0;
  const final = Math.round(plan.price_uf * (1 - (plan.discount_pct ?? 0) / 100) * (1 - commit / 100) * 100) / 100;
  const setupFinal = Math.round((plan.setup_uf ?? 0) * (1 - (plan.setup_discount_pct ?? 0) / 100) * 100) / 100;
  const anual = mode === 'anual';
  const months = mode === 'mensual' ? (plan.term_months ?? 1) : Math.max(12, plan.term_months ?? 12);
  const city = pr.city || 'Santiago';

  const parties = `<p>En ${esc(city)}, a la fecha de la última firma electrónica indicada en la constancia de firma de este documento, comparecen:</p>
  <p><b>${esc(pr.name)}</b>, RUT ${esc(rut(pr.rut))}, con domicilio en ${esc(pr.address)}, representada por don(ña) ${esc(pr.rep_name)}, RUT ${esc(rut(pr.rep_rut))}, correo ${esc(pr.email)}, en adelante <b>"el Proveedor"</b>; y</p>
  <p><b>${esc(cl.name)}</b>, RUT ${esc(rut(cl.rut))}${cl.giro ? `, giro ${esc(cl.giro)}` : ''}, con domicilio en ${esc(cl.address)}, representada por don(ña) ${esc(cl.rep_name)}, RUT ${esc(rut(cl.rep_rut))}, correo ${esc(cl.rep_email)}, en adelante <b>"el Cliente"</b>.</p>
  <p>Ambas partes, en adelante "las Partes", acuerdan el siguiente contrato de suscripción y prestación de servicios.</p>`;

  const planTable = `<table class="ct"><tbody>
    <tr><th>Plan</th><td>${esc(plan.name)}</td></tr>
    <tr><th>Módulos incluidos</th><td>Núcleo (hallazgos, personas, charlas y AST, inspecciones e informes)${plan.modules?.length ? ` y: ${plan.modules.map(esc).join(', ')}` : ''}</td></tr>
    <tr><th>Límites</th><td>${plan.max_workers ? `Hasta ${plan.max_workers} trabajadores` : 'Trabajadores sin límite'} · ${plan.max_sites ? `${plan.max_sites} obras o centros de trabajo` : 'obras sin límite'} · ${plan.max_users ? `${plan.max_users} usuarios` : 'usuarios sin límite'}</td></tr>
    <tr><th>Precio mensual de lista</th><td>${uf(plan.price_uf)} + IVA</td></tr>
    ${plan.discount_pct ? `<tr><th>Descuento</th><td>${plan.discount_pct}%${plan.discount_label ? ` (${esc(plan.discount_label)})` : ''}</td></tr>` : ''}
    ${plan.coupon ? `<tr><th>Código de descuento</th><td><b>${esc(plan.coupon.code)}</b>: ${esc(plan.coupon.offer)}${plan.coupon.months ? '. Terminado ese plazo, la mensualidad vuelve sola al precio indicado en este cuadro' : ''}. No se suma con otros descuentos: se aplica el que más ahorre en cada mensualidad.</td></tr>` : ''}
    ${commit ? `<tr><th>Descuento por compromiso anual</th><td>${commit}%</td></tr>` : ''}
    <tr><th>Precio mensual a pagar</th><td><b>${uf(final)} + IVA</b></td></tr>
    <tr><th>Modalidad</th><td>${anual ? `<b>Anual adelantado</b>: ${plan.annual_months ?? 11} meses de precio por 12 meses de servicio (${uf(final * (plan.annual_months ?? 11))} + IVA por año, pagado al inicio de cada período)` : mode === 'anual_mensual' ? `<b>Anual con pago mensual</b>: compromiso de 12 meses, pagado en 12 cuotas mensuales anticipadas de ${uf(final)} + IVA` : '<b>Mensual sin permanencia</b>: pago mensual anticipado'}</td></tr>
    <tr><th>Implementación (pago único)</th><td>${plan.setup_uf ? `${uf(plan.setup_uf)} + IVA${plan.setup_discount_pct ? ` con ${plan.setup_discount_pct}% de descuento: <b>${uf(setupFinal)} + IVA</b>` : ''}` : 'Sin costo'}</td></tr>
    <tr><th>Inicio del servicio</th><td>${date(plan.start_date)}</td></tr>
    <tr><th>Plazo inicial</th><td>${months === 1 ? '1 mes' : `${months} meses`}, con renovación automática por períodos iguales</td></tr>
  </tbody></table>`;

  const promo = plan.promo_conditions ? `<p><b>Condiciones de la promoción de lanzamiento.</b> ${esc(plan.promo_conditions)}</p>` : '';


  const sumRows = [
    ['Qué contratas', `Uso de Prevenzo, plan ${esc(plan.name)}, con soporte, respaldos y actualizaciones.`],
    ['Cuánto pagas', `${uf(final)} + IVA al mes${anual ? ` (anual adelantado: ${uf(final * (plan.annual_months ?? 11))} + IVA)` : ''}${plan.setup_uf ? ` · implementación ${uf(setupFinal)} + IVA, una vez` : ''}. Se factura en pesos según la UF del día.`],
    ['Permanencia', mode === 'mensual' ? 'Ninguna: terminas cuando quieras avisando 15 días antes del siguiente cobro.' : mode === 'anual_mensual' ? `12 meses con ${commit}% de descuento. Si terminas antes, sin multa: solo devuelves ese descuento de los meses usados.` : '12 meses pagados por adelantado.'],
    ...(c.online ? [['Retracto', '10 días desde que contratas, sin expresar causa.']] : []),
    ['Si no pagas', 'Te avisamos; a los 15 días del vencimiento la cuenta puede quedar en solo lectura y a los 30, suspendida, sin borrar tus datos. Al pagar vuelve todo.'],
    ['Tus datos', 'Son tuyos. Los tratamos solo para prestarte el servicio, con seguridad, y te los devolvemos al terminar.'],
    ['Cambios', 'El precio y las condiciones solo cambian si tú lo aceptas.'],
  ];
  const summaryBox = `<section class="sum"><h2>Resumen en simple</h2><table>${sumRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table><p>Este resumen ayuda a leer el contrato; en caso de duda prevalece el texto completo de las cláusulas.</p></section>`;

  const clauses = [
    clause(1, 'Objeto', p(`El Proveedor otorga al Cliente una licencia de uso no exclusiva, intransferible y temporal de la plataforma web y móvil <b>Prevenzo</b> (app.prevenzo.cl), un software como servicio para la gestión de seguridad y salud en el trabajo, medio ambiente y calidad, junto con los servicios de implementación, soporte, alojamiento y respaldo descritos en este contrato. El Cliente no adquiere la propiedad del software, sino el derecho a usarlo mientras el contrato esté vigente y al día en sus pagos.`)),
    clause(2, 'Plan contratado', planTable + promo + (c.extra_scope ? p(`<b>Alcance adicional acordado:</b> ${esc(c.extra_scope)}`) : '')),
    clause(3, 'Implementación', p('La implementación comprende: creación de la empresa en la plataforma, carga inicial de obras, trabajadores y usuarios a partir de planillas entregadas por el Cliente, configuración de módulos y formularios, y capacitación en línea a los usuarios clave. El Cliente entregará la información necesaria dentro de los 10 días hábiles siguientes a la firma. Los plazos de implementación se cuentan desde que el Proveedor recibe esa información completa.')),
    clause(4, 'Precio, facturación y pago', [
      p('Los precios se expresan en Unidades de Fomento (UF) más IVA y se facturan en pesos chilenos según el valor de la UF del día de emisión de la factura electrónica.'),
      p(`El Cliente pagará cada factura dentro de los ${c.payment_days ?? 30} días corridos siguientes a su emisión, mediante transferencia a la cuenta que el Proveedor indique por escrito o con el medio de pago en línea habilitado en la plataforma (incluido el cargo automático a tarjeta si el Cliente lo activa). La implementación se factura a la firma de este contrato.`),
      p('Si una factura no se paga a su vencimiento, el Proveedor avisará al Cliente por correo. Si la deuda persiste 15 días corridos desde el vencimiento, la cuenta podrá quedar en modo de solo lectura (se puede consultar y descargar toda la información, pero no registrar), y si persiste 30 días, el Proveedor podrá suspender el acceso hasta el pago. Nada de esto implica la pérdida de datos, y el acceso se restablece apenas se paga.'),
      p('Los precios podrán ajustarse una vez al año, en cada renovación, avisando al Cliente con al menos 30 días de anticipación. Si el Cliente no acepta el ajuste, podrá poner término al contrato al vencimiento del período en curso.'),
    ].join('')),
    clause(5, 'Vigencia, renovación y término', [
      p(`El contrato rige desde la última firma y el servicio se presta desde la fecha de inicio indicada. El plazo inicial es de ${months === 1 ? 'un mes' : `${months} meses`} y se renueva automáticamente por períodos iguales, salvo que una de las Partes avise por escrito su decisión de no renovar con al menos ${months === 1 ? '15' : '30'} días de anticipación al vencimiento.`),
      p('Cualquiera de las Partes podrá poner término anticipado si la otra incumple gravemente sus obligaciones y no corrige el incumplimiento dentro de 15 días corridos desde que se le notifica por escrito.'),
      mode === 'mensual' ? p('En la modalidad mensual el Cliente puede terminar en cualquier momento avisando con 15 días de anticipación al siguiente cobro, sin multa. No se devuelven el mes en curso ya pagado ni la implementación.')
        : mode === 'anual_mensual' ? p(`En la modalidad anual con pago mensual, el descuento de ${commit}% se otorga a cambio del compromiso de 12 meses. El Cliente puede terminar antes de completar el año, sin multa, avisando con 30 días de anticipación; en ese caso solo reintegra el descuento por compromiso recibido en los meses ya usados (la diferencia con el precio mensual sin ese descuento). No se devuelve la implementación.`)
        : p('En la modalidad anual adelantada, si el Cliente termina anticipadamente sin causa imputable al Proveedor, no se devuelve el monto pagado del período en curso ni la implementación.'),
      c.online ? p(`<b>Derecho a retracto.</b> Por haberse contratado en línea, el Cliente puede retractarse dentro de los <b>10 días</b> siguientes a la contratación, sin expresar causa, avisando a ${esc(pr.email)} o cancelando desde la plataforma. Durante el período de prueba gratuita no se cobra nada; si ya hubiese pagado, se le devuelve íntegramente.`) : '',
    ].join('')),
    clause(6, 'Nivel de servicio y soporte', [
      p('El Proveedor procurará una disponibilidad mensual de la plataforma de al menos <b>99,0%</b>, sin contar las mantenciones programadas avisadas con 48 horas de anticipación y realizadas preferentemente fuera del horario hábil, ni las interrupciones causadas por terceros (proveedores de internet, energía o telefonía del Cliente) o por fuerza mayor.'),
      p('Si la disponibilidad de un mes es menor a 99,0%, el Cliente tendrá derecho, a solicitud suya, a un descuento en la factura siguiente del 5% del cargo mensual por cada punto porcentual de disponibilidad bajo esa meta, con un tope de 30% del cargo mensual. Este descuento es la única compensación por indisponibilidad.'),
      p('El Proveedor mide permanentemente la velocidad de la plataforma con este estándar de referencia: respuesta típica de hasta 0,5 segundos y respuesta en el peor caso (95% de las solicitudes) de hasta 1,5 segundos.'),
      p('Soporte: por correo y WhatsApp, de lunes a viernes de 9:00 a 18:00 horas, excepto festivos. Tiempos de primera respuesta: incidentes que impiden usar la plataforma, 4 horas hábiles; consultas y otros incidentes, 2 días hábiles.'),
      p('Respaldos: la base de datos se respalda diariamente y los archivos se copian a un repositorio externo, conforme a la política de respaldo del Proveedor.'),
    ].join('')),
    clause(7, 'Obligaciones del Cliente', [
      p('El Cliente se obliga a: (a) usar la plataforma conforme a la ley, a este contrato y a sus Términos y Condiciones (Anexo A); (b) mantener la confidencialidad de las contraseñas de sus usuarios y avisar de inmediato cualquier uso no autorizado; (c) crear cuentas solo para personas autorizadas y desactivar a quienes dejen de estarlo; (d) verificar la exactitud de la información que ingresa; (e) contar con la base de licitud necesaria para ingresar datos personales de sus trabajadores y terceros, informándoles conforme a la ley; y (f) pagar el precio en la forma convenida.'),
    ].join('')),
    clause(8, 'Alcance en materia de prevención de riesgos', [
      p('Prevenzo es una herramienta de apoyo a la gestión. <b>No reemplaza</b> las obligaciones legales del Cliente como empleador (entre otras, las de la Ley N° 16.744, el Decreto Supremo N° 44 de 2023 del Ministerio del Trabajo y Previsión Social, la Ley N° 21.643 y los protocolos del Ministerio de Salud), ni el juicio profesional de sus expertos en prevención de riesgos, ni las funciones de su organismo administrador del seguro.'),
      p('Las plantillas, formularios, matrices, charlas, encuestas de aplicabilidad, indicadores y sugerencias del asistente de inteligencia artificial son referenciales: el Cliente debe revisarlos, adaptarlos a su realidad y aprobarlos bajo su responsabilidad. Las alertas y recordatorios son una ayuda y su falta de envío no exime al Cliente de cumplir sus plazos legales.'),
    ].join('')),
    clause(9, 'Propiedad de la información y propiedad intelectual', [
      p('Toda la información que el Cliente y sus usuarios ingresan a la plataforma (registros, fotos, documentos, firmas y datos de trabajadores) es de <b>propiedad del Cliente</b>. El Proveedor solo la trata para prestar el servicio y no la vende, cede ni usa para fines propios.'),
      p('El software, su código, diseño, marcas, manuales y plantillas son de propiedad del Proveedor o de sus licenciantes. El Cliente no podrá copiarlos, descompilarlos, revenderlos ni ponerlos a disposición de terceros fuera del uso permitido. Las mejoras que el Proveedor haga a la plataforma, aunque se inspiren en sugerencias del Cliente, son de propiedad del Proveedor.'),
      p('El Proveedor podrá usar estadísticas agregadas y anonimizadas de uso, que no permitan identificar al Cliente ni a ninguna persona, para mejorar el servicio.'),
    ].join('')),
    clause(10, 'Protección de datos personales', p('El Proveedor tratará los datos personales que el Cliente ingrese en calidad de <b>encargado de tratamiento</b> por cuenta del Cliente, que es el responsable, conforme a la Ley N° 19.628 sobre protección de la vida privada y, desde su entrada en vigencia, a la Ley N° 21.719. Las condiciones de ese tratamiento se regulan en el Anexo B, que forma parte de este contrato.')),
    clause(11, 'Confidencialidad', p('Las Partes mantendrán en reserva la información de la otra a la que accedan con ocasión de este contrato, y solo la usarán para cumplirlo. Esta obligación se extiende a sus trabajadores y colaboradores y dura hasta 3 años después de terminado el contrato. Se exceptúa la información que sea pública o que deba entregarse por orden de autoridad competente. La información de denuncias de la Ley N° 21.643 se trata con reserva reforzada y acceso restringido.')),
    clause(12, 'Limitación de responsabilidad', [
      p('El Proveedor responde por los daños directos que cause por incumplimiento de este contrato, con un límite total equivalente a lo efectivamente pagado por el Cliente en los 12 meses anteriores al hecho que origina el reclamo. El Proveedor no responde por lucro cesante, daño indirecto, multas o sanciones impuestas al Cliente por incumplir sus propias obligaciones legales, ni por decisiones tomadas con base en la información de la plataforma.'),
      p('Esta limitación no aplica en caso de dolo o culpa grave, ni a las infracciones a la confidencialidad o a la protección de datos personales imputables al Proveedor. Tampoco limita los derechos que la ley declara irrenunciables: si el Cliente tiene la calidad de consumidor o puede invocar la Ley N° 19.496 (incluido el Estatuto Pyme, Ley N° 20.416), conserva íntegramente esos derechos.'),
    ].join('')),
    clause(13, 'Término y devolución de la información', p('Al terminar el contrato por cualquier causa, el Cliente tendrá <b>30 días corridos</b> de acceso en modo de consulta para descargar su información (planillas Excel, informes, documentos y respaldo de archivos). Si lo solicita dentro de ese plazo, el Proveedor le entregará además una copia completa en formato digital. Vencido el plazo, el Proveedor eliminará la información del Cliente dentro de los 90 días siguientes, incluidos los respaldos, salvo lo que la ley le obligue a conservar, y lo certificará por escrito si el Cliente lo pide.')),
    clause(14, 'Cambios al contrato', [
      p('El precio, el plan contratado y las condiciones de este contrato y sus anexos <b>solo cambian con acuerdo del Cliente</b>, expresado por escrito o mediante firma o aceptación electrónica. El Proveedor no puede modificarlos por sí solo.'),
      p('El Proveedor mejora la plataforma continuamente; esas mejoras nunca eliminan ni reducen las funciones esenciales del plan contratado durante el período en curso. Si el Proveedor propone nuevas condiciones, las informará con al menos 30 días de anticipación y el Cliente podrá rechazarlas, manteniendo las vigentes hasta el término del período, o terminar el contrato sin costo y con devolución de lo pagado por adelantado no utilizado.'),
    ].join('')),
    clause(15, 'Firma electrónica y comunicaciones', [
      p('Las Partes acuerdan suscribir este contrato y sus anexos mediante <b>firma electrónica simple</b>, conforme a la Ley N° 19.799 sobre documentos electrónicos y firma electrónica, y reconocen que produce los mismos efectos que su firma en papel. La firma se acredita con la constancia de firma adjunta, que registra la identidad declarada, la verificación del correo electrónico del firmante mediante un código de un solo uso, la fecha y hora, la dirección IP y la huella digital (SHA-256) del documento firmado.'),
      p('Las comunicaciones entre las Partes se harán a los correos electrónicos indicados en la comparecencia o a los que cada Parte informe por escrito.'),
    ].join('')),
    c.declarations ? clause(16, 'Declaraciones especiales', p(esc(c.declarations))) : '',
    clause(c.declarations ? 17 : 16, 'Ley aplicable y domicilio', p(`Este contrato se rige por las leyes de la República de Chile. Para todos sus efectos las Partes fijan domicilio en la ciudad de ${esc(city)} y se someten a la competencia de sus tribunales ordinarios de justicia.`)),
  ].join('');

  const anexoA = `<section class="anx"><h2>Anexo A · Términos y condiciones de uso de Prevenzo <small>(${TERMS_VERSION})</small></h2>
    ${p('<b>1. Aceptación.</b> Estos términos rigen el uso de Prevenzo por el Cliente y por todas las personas a las que el Cliente da acceso ("usuarios"). Al usar la plataforma, cada usuario declara conocerlos.')}
    ${p('<b>2. Cuentas.</b> Cada cuenta es personal e intransferible. El usuario es responsable de la confidencialidad de su contraseña y de toda actividad realizada con su cuenta. Las firmas en pantalla registradas en la plataforma (charlas, inspecciones, permisos, actas) quedan asociadas al usuario o trabajador que las realiza, con su fecha, hora y ubicación cuando corresponda.')}
    ${p('<b>3. Uso permitido.</b> La plataforma debe usarse solo para la gestión de seguridad, salud, medio ambiente y calidad del Cliente. Está prohibido: ingresar información falsa o de terceros sin autorización; intentar acceder a datos de otras empresas; vulnerar o probar la seguridad del sistema sin autorización escrita; usar programas automatizados para extraer información; cargar archivos con código malicioso o contenido ilícito; y revender o compartir el acceso.')}
    ${p('<b>4. Contenido del usuario.</b> El usuario es responsable de la información, fotos y documentos que carga, y de contar con autorización para hacerlo. El Proveedor puede retirar contenido manifiestamente ilícito, avisando al Cliente.')}
    ${p('<b>5. Votaciones, denuncias y canales de participación.</b> Las votaciones del Comité Paritario se realizan con voto secreto y comprobante verificable. Las denuncias de la Ley N° 21.643 solo son visibles para las personas que el Cliente designa para gestionarlas. El Cliente es responsable de designar correctamente esos perfiles.')}
    ${p('<b>6. Inteligencia artificial.</b> Algunas funciones usan servicios de inteligencia artificial para sugerir textos, metas o lecturas de formularios. Sus resultados pueden contener errores y deben ser revisados por una persona antes de usarse.')}
    ${p('<b>7. Mensajería.</b> Los avisos por correo y WhatsApp se envían a los usuarios que lo autorizan en su perfil. La entrega depende de servicios de terceros y no está garantizada.')}
    ${p('<b>8. Disponibilidad y cambios.</b> La plataforma puede tener interrupciones por mantención o causas ajenas al Proveedor. El Proveedor mejora el servicio continuamente sin reducir las funciones esenciales del plan contratado.')}
    ${p('<b>9. Suspensión de usuarios.</b> El Proveedor puede suspender a un usuario que infrinja estos términos o ponga en riesgo la seguridad, avisando al administrador del Cliente.')}
    ${p('<b>10. Contacto.</b> Consultas y reclamos: ' + esc(pr.email) + '.')}
  </section>`;

  const anexoB = `<section class="anx"><h2>Anexo B · Tratamiento de datos personales por cuenta del Cliente</h2>
    ${p('<b>1. Roles.</b> El Cliente es el responsable de los datos personales que ingresa a Prevenzo. El Proveedor actúa como encargado y los trata solo siguiendo las instrucciones del Cliente, que son las contenidas en este contrato y las que el Cliente configure en la plataforma.')}
    ${p('<b>2. Datos y finalidad.</b> Datos de identificación y contacto de trabajadores, usuarios y terceros (nombre, RUT, cargo, teléfono, correo), firmas, fotografías, ubicación de registros en terreno, capacitaciones, exámenes y documentos de acreditación, accidentes y, cuando el Cliente lo usa, información de denuncias de la Ley N° 21.643 y de vigilancia de salud. Algunos de estos datos son sensibles (salud). La finalidad es exclusivamente la gestión de seguridad y salud en el trabajo y el cumplimiento normativo del Cliente.')}
    ${p('<b>3. Seguridad.</b> El Proveedor aplica medidas técnicas y organizativas razonables: conexión cifrada (HTTPS), contraseñas almacenadas con funciones de derivación seguras, separación lógica de la información de cada empresa, perfiles y permisos por rol, registro de actividad, respaldos diarios y acceso restringido al personal que lo necesita.')}
    ${p('<b>4. Subencargados y transferencias.</b> Para prestar el servicio el Proveedor usa estos proveedores: alojamiento del servidor y correo electrónico (Chile); procesamiento de pagos Flow (Chile, solo datos de facturación); almacenamiento de respaldos en la nube, mensajería WhatsApp (Meta) y, si el Cliente usa el asistente, inteligencia artificial (Anthropic), estos últimos con servidores que pueden estar fuera de Chile. Todos quedan sujetos a obligaciones de confidencialidad y seguridad equivalentes a las de este anexo. Las transferencias internacionales se hacen con las garantías que exige la ley. El Proveedor avisará al Cliente con 30 días de anticipación antes de incorporar un nuevo subencargado, y el Cliente podrá oponerse por motivos fundados.')}
    ${p('<b>4 bis. Datos sensibles y asistente de IA.</b> Los datos de salud, licencias médicas, vigilancia de salud y denuncias de la Ley N° 21.643 son datos sensibles: solo los ven los perfiles que el Cliente autoriza, no se envían al asistente de inteligencia artificial y no se usan para ningún fin distinto del servicio. La información del Cliente nunca se usa para entrenar modelos de inteligencia artificial ni se vende o cede a terceros. El uso del asistente es opcional.')}
    ${p('<b>5. Derechos de los titulares.</b> Los titulares tienen derecho de acceso, rectificación, supresión, oposición, portabilidad y bloqueo de sus datos. Si un titular ejerce estos derechos ante el Proveedor, este derivará la solicitud al Cliente dentro de 5 días hábiles y le prestará la colaboración necesaria para responderla dentro de los plazos legales, con las herramientas de la plataforma (incluida la exportación de datos).')}
    ${p('<b>6. Incidentes de seguridad.</b> El Proveedor avisará al Cliente sin demora indebida, y en lo posible dentro de 72 horas desde que tome conocimiento, cualquier incidente que afecte datos personales del Cliente, con la información disponible y las medidas adoptadas.')}
    ${p('<b>7. Revisión y cumplimiento.</b> El Proveedor pondrá a disposición del Cliente la información necesaria para demostrar el cumplimiento de este anexo y responderá sus consultas sobre seguridad dentro de 10 días hábiles. Este anexo se ajusta a la Ley N° 19.628 y, desde su entrada en vigencia, a la Ley N° 21.719 y a las instrucciones de la Agencia de Protección de Datos Personales.')}
    ${p('<b>8. Término.</b> Al terminar el contrato, los datos se devuelven y eliminan conforme a la cláusula de término y devolución de la información, y el Proveedor lo certifica por escrito si el Cliente lo pide.')}
  </section>`;

  return `<div class="doc">
    <h1>Contrato de suscripción y prestación de servicios Prevenzo</h1>
    <p class="num">N° ${esc(c.number)}</p>
    ${summaryBox}${parties}${clauses}${anexoA}${anexoB}
  </div>`;
}

export const CONTRACT_CSS = `
.lh{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:4px solid #1c5a4c;padding:0 0 12px;margin:0 0 18px}
.lh .logo{height:62px;width:auto;display:block}
.lh-r{text-align:right;display:flex;flex-direction:column;font-size:12px;color:#5b6b66}.lh-r b{font-size:16px;color:#1c5a4c}
.lf{margin-top:28px;padding-top:10px;border-top:1px solid #dfe7e4;text-align:center;font-size:11px;color:#5b6b66}
@media print{.lh{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
:root{color-scheme:light}*{box-sizing:border-box}
body{font:13px/1.55 Georgia,"Times New Roman",serif;color:#17211e;margin:0;padding:28px;background:#fff}
.doc,.sigs,.cert{max-width:820px;margin:0 auto}
h1{font:700 21px/1.2 "Segoe UI",system-ui,sans-serif;text-transform:uppercase;text-align:center;margin:0 0 4px;color:#1c5a4c}
.num{text-align:center;color:#5b6b66;margin:0 0 18px;font-family:"Segoe UI",system-ui,sans-serif}
h2{font:700 15px "Segoe UI",system-ui,sans-serif;margin:26px 0 8px;color:#1c5a4c;border-top:2px solid #1c5a4c;padding-top:12px}
h2 small{font-weight:400;color:#5b6b66}
h3{font:700 13px "Segoe UI",system-ui,sans-serif;text-transform:uppercase;margin:16px 0 4px}
p{margin:0 0 8px;text-align:justify}
table.ct{border-collapse:collapse;width:100%;margin:6px 0 10px;font-family:"Segoe UI",system-ui,sans-serif;font-size:12px}
table.ct th{text-align:left;width:32%;background:#eef3f1;border:1px solid #d5dbd8;padding:6px 8px;font-weight:600}
table.ct td{border:1px solid #d5dbd8;padding:6px 8px}
.sigs{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:30px;font-family:"Segoe UI",system-ui,sans-serif;font-size:12px;page-break-inside:avoid}
.sigs div{border-top:1px solid #17211e;padding-top:6px;text-align:center;min-height:120px;display:flex;flex-direction:column;justify-content:flex-end}
.sigs img{max-height:70px;max-width:220px;margin:0 auto 4px}
.sigs .pend{color:#9a5b00}
.cert{margin-top:28px;border:2px solid #1c5a4c;border-radius:6px;padding:14px 16px;font:12px/1.5 "Segoe UI",system-ui,sans-serif;page-break-inside:avoid}
.cert h2{border:0;margin:0 0 8px;padding:0}
.cert table{border-collapse:collapse;width:100%}.cert td,.cert th{border-bottom:1px solid #e0e5e2;padding:4px 6px;text-align:left;vertical-align:top}
.cert th{width:30%;color:#5b6b66;font-weight:600}
.mono{font-family:Consolas,monospace;word-break:break-all;font-size:11px}
.bar{max-width:820px;margin:0 auto 16px}.bar button{padding:8px 14px;border:1px solid #1c5a4c;background:#1c5a4c;color:#fff;border-radius:4px;cursor:pointer;font:600 13px "Segoe UI",system-ui,sans-serif}
.sum{border:2px solid #1c5a4c;border-radius:8px;padding:10px 14px;margin:0 0 18px;font-family:"Segoe UI",system-ui,sans-serif;font-size:12.5px}
.sum h2{border:0;margin:0 0 6px;padding:0}.sum table{border-collapse:collapse;width:100%}.sum th{text-align:left;width:22%;padding:4px 6px;vertical-align:top;color:#1c5a4c}.sum td{padding:4px 6px;border-bottom:1px solid #e0e5e2}.sum p{font-size:11px;color:#5b6b66;margin:6px 0 0}
.draft{background:#fbe9c8;color:#7a4700;padding:8px 12px;border-radius:4px;max-width:820px;margin:0 auto 16px;font-family:"Segoe UI",system-ui,sans-serif}
@media print{.bar,.draft{display:none}body{padding:0}@page{size:A4;margin:16mm}}
`;
