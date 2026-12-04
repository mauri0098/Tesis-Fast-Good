// ============================================================================
// fechas.js — Días hábiles y fechas locales (compartido)
// Lo usan pedidoCombos.js (fecha de entrega del cliente en la web), ListarPedidos.js
// (pedidos a producir hoy), otras pantallas del panel y server.js. Todo trabaja con la fecha LOCAL: nunca usar
// toISOString(), que convierte a UTC y en Argentina cambia de día a las 21 h.
// 25/10: acá están también las reglas de la fecha de entrega (las usan la web y el servidor, así son las mismas):
//   HORA_CORTE, primeraFechaEntrega y (30/11) diaDeProduccion.
//
// (30/11) LAS REGLAS NUEVAS (para TODO pedido de cliente, sea de heladera o con personalizado):
//   1. Se pide un día, al día siguiente se PRODUCE (se cocina lo personalizado y se arma) y al otro se ENTREGA.
//      Ej: se pide el martes → se produce el miércoles → se entrega el jueves.
//   2. Corte a las 18 h: lo pedido desde las 18:00 cuenta como pedido al día siguiente.
//   3. Se entrega de MARTES a SÁBADO (domingos, lunes y feriados no). Por eso viernes, sábado y domingo → martes.
//   Los pedidos a cocina (Producción, para la heladera) no siguen estas reglas: se piden cuando se quiera.
// ============================================================================

// ── Las reglas de la fecha de entrega (25/10: antes estaban repetidas en server.js y en pedidoCombos.js) ──
// (30/11) Corte a las 18 (antes 21, y solo para la heladera): un pedido hecho desde las 18:00 (hora de Argentina)
// cuenta como hecho al día siguiente.
const HORA_CORTE = 18;
// La zona horaria de la cocina: "hoy" y la hora del corte salen de acá, sin importar la hora de la compu del
// cliente ni la del servidor (Render corre en UTC: a las 21 h de Argentina, para él ya es mañana)
const ZONA_ARGENTINA = 'America/Argentina/Cordoba';

const FERIADOS = [
  // '2026-01-01', // Año Nuevo
  // '2026-03-03', // Carnaval
  // '2026-03-04', // Carnaval
  // '2026-03-24', // Día de la Memoria
  // '2026-04-02', // Malvinas
  // '2026-04-03', // Viernes Santo
  // '2026-05-01', // Día del Trabajador
  // '2026-05-25', // Día de la Patria
  // '2026-06-15', // Paso a la Inmortalidad del Gral. Belgrano
  // '2026-07-09', // Día de la Independencia
  // '2026-08-17', // Paso a la Inmortalidad del Gral. San Martín
  // '2026-10-12', // Día del Respeto a la Diversidad Cultural
  // '2026-11-23', // Día de la Soberanía Nacional
  // '2026-12-08', // Inmaculada Concepción
  // '2026-12-25', // Navidad
];

// Date → 'YYYY-MM-DD' con la fecha local
function fechaLocalISO(fecha) {
  const yyyy = fecha.getFullYear();
  const mm   = String(fecha.getMonth() + 1).padStart(2, '0');
  const dd   = String(fecha.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// 'YYYY-MM-DD' → Date a medianoche LOCAL (new Date('YYYY-MM-DD') la toma como UTC)
function parseFechaLocal(texto) {
  const [y, m, d] = texto.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Timestamp de la base (ej. fecha_pedido '2026-09-28T20:06:11+00:00') → Date.
// Si viniera sin zona horaria se toma como UTC (la base guarda en UTC); new Date() solo
// lo tomaría como hora local. Después, getDate()/getDay() dan el día en hora de Argentina.
function fechaDeTimestamp(texto) {
  const tieneZona = /(Z|[+-]\d\d:?\d\d)$/.test(texto);
  return new Date(tieneZona ? texto : texto + 'Z');
}

// esDiaHabil → ¿ese día se ENTREGA? (30/11: martes a sábado; antes, lunes a viernes). Saltea los FERIADOS.
// Se sigue llamando "hábil" porque lo usan muchas pantallas: quiere decir "día de entrega".
// getDay(): 0 = domingo, 1 = lunes … 6 = sábado. Ej: martes → true · sábado → true · lunes → false · domingo → false
function esDiaHabil(fecha) {
  const dia = fecha.getDay();
  const esDomingoOLunes = dia === 0 || dia === 1;
  // ¿es domingo o lunes? SÍ: dom 06/12, lun 07/12 → no se entrega · NO: mar 08/12 a sáb 12/12
  if (esDomingoOLunes) {
    return false;
  }
  return !FERIADOS.includes(fechaLocalISO(fecha));
}

// Avanza `cantidad` días hábiles desde `desde` (sin contar el propio día)
function sumarDiasHabiles(desde, cantidad) {
  const d = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate());
  let contados = 0;
  while (contados < cantidad) {
    d.setDate(d.getDate() + 1);
    if (esDiaHabil(d)) contados++;
  }
  return d;
}

// El próximo día hábil después de `desde` (por defecto, hoy)
function proximoDiaHabil(desde = new Date()) {
  return sumarDiasHabiles(desde, 1);
}

// El último día de ENTREGA antes de `fecha` (sin contar el propio día). Ej: martes 08/12 → sábado 05/12.
// (30/11) Lo usa la flecha ‹ de Armado. Para el día de producción de un pedido va diaDeProduccion (abajo).
function diaHabilAnterior(fecha) {
  const d = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  do { d.setDate(d.getDate() - 1); } while (!esDiaHabil(d));
  return d;
}

// ─────────────────────────────────────────────────────────────────────────────
// diaDeProduccion → (30/11) el día en que se PRODUCE un pedido: el día anterior a su entrega
// ENTRADA: fechaEntrega (Date)
// SALIDA:  el día de producción (Date, a medianoche). Ese día se cocina lo personalizado y se arma el pedido.
// Ej: entrega jueves 03/12 → miércoles 02/12 · entrega sábado 05/12 → viernes 04/12 · entrega martes 08/12 → lunes 07/12
// Si el día anterior es domingo o feriado, va uno más para atrás (el domingo no se produce).
// La usan primeraFechaEntrega (acá), Cocina, Reportes, Consultar Pedidos y Armado.
// ─────────────────────────────────────────────────────────────────────────────
function diaDeProduccion(fechaEntrega) {
  const d = new Date(fechaEntrega.getFullYear(), fechaEntrega.getMonth(), fechaEntrega.getDate() - 1);
  // mientras sea domingo o feriado, un día más para atrás. Ej: (si el lunes 07/12 fuera feriado) → sábado 05/12
  while (d.getDay() === 0 || FERIADOS.includes(fechaLocalISO(d))) {
    d.setDate(d.getDate() - 1);
  }
  return d;
}

// Date → "16/10/2026" (fecha local)
function fechaDDMMAAAA(fecha) {
  const dd = String(fecha.getDate()).padStart(2, '0');
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${fecha.getFullYear()}`;
}

// Date → "28/09/2026 22:05" (fecha y hora locales)
function fechaHoraDDMMAAAA(fecha) {
  const hh = String(fecha.getHours()).padStart(2, '0');
  const mi = String(fecha.getMinutes()).padStart(2, '0');
  return `${fechaDDMMAAAA(fecha)} ${hh}:${mi}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// primeraFechaEntrega → la primera fecha de entrega que se puede elegir (25/10; 30/11: con las reglas nuevas)
// ENTRADA: hayPersonalizado (30/11: ya no cambia la cuenta, todo pedido tiene su día de producción; queda para no
//          tocar a los que la llaman) y ahora (el momento; por defecto, ahora mismo). Del momento se saca el día y la
//          hora DE ARGENTINA.
// SALIDA:  { fecha, pasoElCorte }. fecha: la primera fecha (Date, a medianoche) · pasoElCorte: true si ya eran las 18
//          o más (para avisarle al cliente por qué cuenta como pedido de mañana)
// Ej: martes 01/12 10:00 → { jueves 03/12, false } (se produce el miércoles)
//     martes 01/12 19:00 → { viernes 04/12, true } (cuenta como miércoles: se produce el jueves)
//     viernes 04/12, sábado 05/12 o domingo 06/12 → { martes 08/12 } (se produce el lunes 07/12)
//     lunes 30/11 10:00 → { miércoles 02/12, false } (el lunes se pide, pero no se entrega)
// La usan el servidor (POST /api/pedidos-combos y Cargar pedido, que son los que mandan) y la web.
// ─────────────────────────────────────────────────────────────────────────────
function primeraFechaEntrega(hayPersonalizado, ahora = new Date()) {
  // 1. El día y la hora de Argentina en ese momento. formatToParts los da por separado:
  //    Ej: [{ type: 'year', value: '2026' }, { type: 'month', value: '10' }, …, { type: 'hour', value: '21' }]
  //    hourCycle 'h23' = las horas de 0 a 23 (a la medianoche da "00", no "24")
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_ARGENTINA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(ahora);
  const valor = tipo => Number(partes.find(parte => parte.type === tipo).value);   // find = la parte de ese tipo
  const hoy = new Date(valor('year'), valor('month') - 1, valor('day'));           // hoy en Argentina, a medianoche
  const hora = valor('hour');                                                       // la hora en Argentina (0 a 23)

  // 2. ¿Pasó el corte? (30/11: para todo pedido) Desde las 18 cuenta como pedido de mañana
  const pasoElCorte = hora >= HORA_CORTE;

  // 3. El día del pedido: hoy, o mañana si pasó el corte (new Date con día + 1: el día siguiente)
  let diaDelPedido = hoy;
  // ¿pasó las 18? SÍ: martes 19:00 → cuenta como miércoles · NO: martes 10:00 → martes
  if (pasoElCorte) {
    diaDelPedido = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
  }

  // 4. La primera entrega: el primer día de entrega cuyo día de producción viene DESPUÉS del día del pedido.
  //    Se prueba desde el próximo día de entrega, y si su producción cae el mismo día del pedido (o antes), el siguiente.
  //    Ej: pedido viernes 04/12 → sábado 05/12 (su producción, el viernes, es el mismo día: no) → martes 08/12 (lunes: sí)
  //    Las fechas se comparan como texto 'AAAA-MM-DD' (ese orden de texto es el mismo que el de las fechas)
  const textoDiaDelPedido = fechaLocalISO(diaDelPedido);
  let fecha = proximoDiaHabil(diaDelPedido);
  while (fechaLocalISO(diaDeProduccion(fecha)) <= textoDiaDelPedido) {
    fecha = proximoDiaHabil(fecha);
  }
  return { fecha: fecha, pasoElCorte: pasoElCorte };
}

// En el servidor (Node) se reutiliza este mismo archivo para validar la fecha de entrega
// (POST /api/pedidos-combos). En el navegador `module` no existe y esto no hace nada.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FERIADOS, fechaLocalISO, parseFechaLocal, esDiaHabil, sumarDiasHabiles, proximoDiaHabil, diaHabilAnterior, fechaDDMMAAAA,
    HORA_CORTE, primeraFechaEntrega,   // 25/10
    diaDeProduccion                    // 30/11
  };
}
