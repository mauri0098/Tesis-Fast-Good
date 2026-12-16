require('dotenv').config();// credeceales secretas de supabase (URL Y CLAVE) en .env SIN ESTO EL SERVIDOR NO PUEDE HABLAR CON LA BASE DE DATOS

const express = require('express');// Framework para crear el servidor y manejar rutas
const cors = require('cors');// Middleware para permitir solicitudes desde el frontend (CORS)
const path = require('path');// Módulo para manejar rutas de archivos (para servir el frontend)
const helmet = require('helmet');// Headers de seguridad HTTP

const app = express();// Crear instancia del servidor Express

// Detrás del proxy del hosting la IP real del cliente llega en X-Forwarded-For: hace falta para que el
// límite de intentos cuente por cliente y no por la IP del proxy. Solo en producción: sin proxy,
// cualquiera podría inventar ese header y saltear el límite.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Headers de seguridad (X-Frame-Options, nosniff, HSTS, Referrer-Policy, etc.).
// La CSP queda desactivada por ahora: la que trae helmet por defecto bloquea los onclick y <script> inline.
app.use(helmet({ contentSecurityPolicy: false }));

// Qué sitios pueden llamar a la API: la lista y la regla están en backend/config/cors.js
const { opcionesCors } = require('./backend/config/cors');
app.use(cors(opcionesCors));
// Tamaño máximo del cuerpo: 6 MB solo para subir imágenes de recetas (base64, máx. 2MB + overhead); el resto, 100 KB
app.use('/api/productos/:id/imagen', express.json({ limit: '6mb' }));
app.use('/api/planes/:id/imagen', express.json({ limit: '6mb' }));       // la foto de un plan (Catálogo)
app.use('/api/combos/:id/imagen', express.json({ limit: '6mb' }));       // (13/11) la foto de un combo (Catálogo)
app.use(express.json({ limit: '100kb' }));

const supabase   = require('./backend/config/supabaseClient');// Cliente de Supabase para interactuar con la base de datos
const nodemailer = require('nodemailer');              // Envío de emails (recuperación de contraseña)
const bcrypt     = require('bcryptjs');                // Hash de contraseñas
const jwt        = require('jsonwebtoken');            // Tokens de autenticación
const crypto     = require('crypto');                  // Comparación segura del PIN de anulación
const fechas     = require('./frontend/compartido/fechas.js'); // Días hábiles y feriados (el mismo archivo que usa el frontend)

// La base común del servidor (backend/): se mudó de este archivo en el paso 2 del MVC
const { limiteLogin, limiteRegistro, limiteRecuperarPassword, limiteAnular, limitePedidos } = require('./backend/middlewares/limites');
const { leerToken, requireAuth, requireRol } = require('./backend/middlewares/auth');
const { manejadorErrores } = require('./backend/middlewares/manejadorErrores');
const { MENSAJE_ERROR_INTERNO, mensajeInterno, errorInterno } = require('./backend/utils/errores');
const { METODOS_PAGO, ESTADO_ANULADO, ESTADO_POR_ARMAR, OFFSET_ARGENTINA, BUCKET_IMAGENES_PRODUCTOS, EXTENSIONES_IMAGEN, TAMANIO_MAX_IMAGEN, ENTERO_MAXIMO_BASE } = require('./backend/utils/constantes');
const { leerFechaPara, leerPeriodo, leerIdPlan, revisarLargos } = require('./backend/utils/validaciones');
const { calcularFaltantes, unirConY, convertirACantidadBase, FACTOR_UNIDAD } = require('./backend/utils/cuentasInsumos');
const { platoVisibleParaCocinero } = require('./backend/utils/platosDelCocinero');
const { nombreDeUsuario, origenDeRenglonStock, armarMovimientos } = require('./backend/utils/listaMovimientos');

// Los MÓDULOS del MVC (backend/modulos/): cada uno trae sus rutas, controlador y modelo
const rutasCombos = require('./backend/modulos/combos/rutas.combos');
const rutasCatalogo = require('./backend/modulos/catalogo/rutas.catalogo');
const rutasPedidos = require('./backend/modulos/pedidos/rutas.pedidos');   // (26/11) las 2 rutas del panel de Cargar pedido

/* ======================================================
   INSUMOS DE LOS PEDIDOS (solo lo que cocina la cocina: cantidad − cantidad_de_heladera)
   - verificarStockPedido: al pasar a "En Preparación" (2). Solo lee: ¿alcanzan los insumos?
   - descontarStockPedido: al pasar a "Listo para Entregar" (3) o "Entregado" (4). Descuenta una sola vez,
     todo junto, con la función de la base descontar_insumos_pedido (sql/insumos_pedido.sql, paso H8 parada 3B).
   Las viandas de la heladera ya gastaron sus insumos cuando se produjeron: así no se descuentan dos veces.
   Las dos devuelven null si todo OK, o { status, error }:
     409 = falta un insumo (el mensaje dice cuál) · 500 = falló algo interno (el detalle va al log).
   27/10 (avisos de insumos): la cuenta de "qué falta" está en leerRecetasEInsumos + calcularFaltantes, y la usan
   verificarStockPedido, "Pedir a cocina" (POST /api/pedir-cocina/faltantes), "Para stock" (los pendientes) y "Hecho".
   Falta un insumo = lo que hace falta (receta × viandas) es más que su stock_actual.
   ====================================================== */

// ─────────────────────────────────────────────────────────────────────────────
// leerRecetasEInsumos → las recetas de unos platos y cuánto hay de cada insumo que usan (solo lee)
// ENTRADA: idsPlatos (los números de los platos)
// SALIDA:  { recetas: [{ id_producto, id_insumo, cantidad_necesaria }], insumoPorId: { id: { id, nombre, stock_actual, unidad_medida } } }
//          o { error } si falló la base (quien la llama lo manda al log y responde un mensaje simple)
// Ej: [7] → { recetas: [{ id_producto: 7, id_insumo: 3, cantidad_necesaria: 300 }], insumoPorId: { 3: { nombre: 'Harina', stock_actual: 400, … } } }
// Son 2 consultas para todos los platos juntos (así "Para stock" no pregunta una vez por plato).
// ─────────────────────────────────────────────────────────────────────────────
async function leerRecetasEInsumos(idsPlatos) {
  if (idsPlatos.length === 0) return { recetas: [], insumoPorId: {} };   // sin platos: nada que leer

  // 1. Las recetas de esos platos
  const { data: recetas, error: errRecetas } = await supabase     // pide a la base...
    .from('producto_insumo')                                      // ...las recetas...
    .select('id_producto, id_insumo, cantidad_necesaria')         // ...plato, insumo y cuánto lleva por vianda...
    .in('id_producto', idsPlatos);                                // ...de esos platos
  if (errRecetas) return { error: errRecetas };

  // 2. Cuánto hay de cada insumo que usan (los números sin repetir: Set = sin repetidos)
  const idsInsumos = [...new Set((recetas || []).map(renglon => renglon.id_insumo))];
  const consultaInsumos = idsInsumos.length > 0
    ? await supabase.from('insumos').select('id, nombre, stock_actual, unidad_medida').in('id', idsInsumos)
    : { data: [], error: null };                                  // sin recetas no se pregunta
  if (consultaInsumos.error) return { error: consultaInsumos.error };
  const insumoPorId = {};                                         // { id_insumo: el insumo }
  (consultaInsumos.data || []).forEach(insumo => { insumoPorId[insumo.id] = insumo; });

  return { recetas: recetas || [], insumoPorId: insumoPorId };
}

// ─────────────────────────────────────────────────────────────────────────────
// leerComprometido → lo que ya está pedido y todavía no gastó insumos (para el aviso de "Pedir a cocina")
// ENTRADA: nada
// SALIDA:  { porPlato: { id_producto: viandas } } o { error }
//          Suma: los pedidos a cocina sin "Hecho" + lo que cocina la cocina en los pedidos de clientes en 1 o 2
//          (cantidad − cantidad_de_heladera: sus insumos se descuentan recién al pasar a 6 "Por armar", cuando la
//          cocina terminó; (05/11) por eso el 6 no está en la lista: ya no está comprometido, ya se gastó)
// Ej: pedido a cocina de 10 fideos sin hacer + un pedido en 2 con 2 fideos "sin sal" → { 7: 12 }
// ─────────────────────────────────────────────────────────────────────────────
async function leerComprometido() {
  // 1. Los pedidos a cocina sin "Hecho"
  const { data: ordenes, error: errOrdenes } = await supabase
    .from('orden_produccion_detalles')
    .select('id_producto, cantidad')
    .eq('hecho', false);
  if (errOrdenes) return { error: errOrdenes };

  // 2. Los pedidos de clientes en 1 o 2, con sus platos
  const { data: pedidos, error: errPedidos } = await supabase
    .from('pedidos')
    .select('pedido_detalles ( id_producto, cantidad, cantidad_de_heladera )')
    .in('id_estado', [1, 2]);
  if (errPedidos) return { error: errPedidos };

  // 3. Todo junto, por plato. Primero los platos de todos los pedidos en una sola lista (concat las va juntando)
  //    Ej: [{ pedido_detalles: [a, b] }, { pedido_detalles: [c] }] → [a, b, c]
  let detalles = [];
  (pedidos || []).forEach(pedido => { detalles = detalles.concat(pedido.pedido_detalles || []); });
  const porPlato = {};                                            // { id_producto: viandas }
  (ordenes || []).forEach(orden => {                              // lo pedido a cocina...
    porPlato[orden.id_producto] = (porPlato[orden.id_producto] || 0) + Number(orden.cantidad || 0);
  });
  detalles.forEach(detalle => {                                   // ...y lo que cocina la cocina de los pedidos de clientes
    const deCocina = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera ?? 0);   // vacío cuenta como 0
    if (deCocina <= 0) return;                                    // (return = todo sale de la heladera: el siguiente)
    porPlato[detalle.id_producto] = (porPlato[detalle.id_producto] || 0) + deCocina;
  });
  return { porPlato: porPlato };
}

// ─────────────────────────────────────────────────────────────────────────────
// verificarStockPedido → ¿alcanzan los insumos de lo que cocina la cocina? Solo lee: no descuenta nada.
// ENTRADA: pedidoId (el número de pedido)
// SALIDA:  null si alcanza (o si no hay nada para cocinar) · { status: 409, error } si falta algún insumo (24/10: dice
//          TODOS los que faltan, con cuánto y su unidad) · { status: 500, error } si falló la base
// Ej: 8 fideos de heladera + 2 fideos "sin sal" (receta: 300 g de harina integral y 2 huevos) → la cocina
//     cocina 2 → hacen falta 600 g de harina y 4 huevos. Con Huevo en −35 →
//     { status: 409, error: 'Faltan 39 u de Huevo para las viandas personalizadas' }
// La usan cambiarEstadoPedido (al pasar a 2) y GET /api/pedidos/:id/verificar-stock.
// Es la misma cuenta que hace descontar_insumos_pedido en la base al pasar a 3 o 4.
// ─────────────────────────────────────────────────────────────────────────────
async function verificarStockPedido(pedidoId) {
  try {
    // 1. Los platos del pedido: cuántas viandas tiene cada uno y cuántas salieron de la heladera
    const { data: detalles, error: errDetalles } = await supabase  // pide a la base...
      .from('pedido_detalles')                                    // ...los platos de los pedidos...
      .select('id_producto, cantidad, cantidad_de_heladera')      // ...plato, viandas y viandas de heladera...
      .eq('id_pedido', pedidoId);                                 // ...de este pedido
    if (errDetalles) {                                            // si falló la base...
      console.error('ERROR REAL DEL SERVIDOR [pedido_detalles]:', errDetalles);  // ...el detalle al log
      return { status: 500, error: MENSAJE_ERROR_INTERNO };       // ...y un mensaje simple
    }

    // 2. Lo que cocina la cocina, por plato: cantidad − cantidad_de_heladera (vacío cuenta como 0).
    //    Ej: [8 fideos de heladera (8 − 8 = 0), 2 fideos "sin sal" (2 − 0 = 2)] → { 7: 2 }
    const aCocinarPorPlato = {};                                  // { id_producto: viandas que cocina la cocina }
    const idsPlatos = [];                                         // los platos que cocina la cocina, sin repetir
    (detalles || []).forEach(detalle => {                         // por cada plato del pedido...
      const aCocinar = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera ?? 0);  // ...lo que cocina la cocina
      if (aCocinar <= 0) return;                                  // (return = saltear este plato: todo sale de la heladera)
      const esNuevo = aCocinarPorPlato[detalle.id_producto] === undefined;  // ¿es la primera vez que aparece?
      if (esNuevo) idsPlatos.push(detalle.id_producto);           // la primera vez se anota
      aCocinarPorPlato[detalle.id_producto] = (aCocinarPorPlato[detalle.id_producto] || 0) + aCocinar;  // se suma
    });
    if (idsPlatos.length === 0) return null;                      // no hay nada para cocinar: alcanza

    // 3. Las recetas de esos platos y cuánto hay de cada insumo (27/10: leerRecetasEInsumos, la comparten los avisos de insumos)
    const datosInsumos = await leerRecetasEInsumos(idsPlatos);
    if (datosInsumos.error) {                                     // si falló la base...
      console.error('ERROR REAL DEL SERVIDOR [recetas / insumos]:', datosInsumos.error);
      return { status: 500, error: MENSAJE_ERROR_INTERNO };
    }

    // 4. TODOS los insumos que no alcanzan, en orden de número (27/10: calcularFaltantes, la misma cuenta de antes).
    //    Ej: harina 600 g (hay 400) y huevo 4 u (hay −35) → ['200 g de Harina', '39 u de Huevo']
    const faltantes = calcularFaltantes(aCocinarPorPlato, datosInsumos).map(faltante => faltante.texto);
    if (faltantes.length === 0) return null;                      // alcanza todo (o sin receta: no se gasta nada)

    // 5. El aviso: "Faltan 200 g de Carne y 39 u de Huevo para la vianda personalizada".
    //    "la vianda" si se cocina 1; si no, "las viandas".
    const lista = unirConY(faltantes);                            // ej: "200 g de Carne y 39 u de Huevo"
    let viandasACocinar = 0;                                      // cuántas viandas cocina la cocina en este pedido
    idsPlatos.forEach(idPlato => { viandasACocinar = viandasACocinar + aCocinarPorPlato[idPlato]; });
    const paraQue = viandasACocinar === 1 ? 'la vianda personalizada' : 'las viandas personalizadas';
    return { status: 409, error: 'Faltan ' + lista + ' para ' + paraQue };  // falta algo: 409 con el aviso
  } catch (error) {                                               // si algo falló de golpe...
    console.error('ERROR REAL DEL SERVIDOR en verificarStockPedido:', error);
    return { status: 500, error: MENSAJE_ERROR_INTERNO };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// descontarStockPedido → descuenta, una sola vez y todo junto, los insumos de lo que cocinó la cocina
// ENTRADA: pedidoId (el pedido que pasa a 3 o 4) e idUsuario (quién lo pasa: sale del token)
// SALIDA:  (03/12) { avisos: [...] } si salió bien (o si ya estaba descontado): avisos = los insumos que quedaron en
//          negativo (sql/insumos_pedido_negativo.sql; [] si alcanzó todo) · { status: 409, error } si el pedido no se
//          puede (anulado, no existe; o "Stock insuficiente" con la función vieja) · { status: 500, error } si falló la base.
//          Para saber si falló: ¿tiene status? (el que salió bien no lo tiene)
// Ej: 8 fideos de heladera + 2 "sin sal" al pasar a 3 → harina integral −600 g y huevo −4 u, con id_pedido
//     y el motivo de siempre ("Consumo por producción pedido #250"). Si después pasa a 4: no descuenta otra vez.
// La hace la base (descontar_insumos_pedido, sql/insumos_pedido.sql): candado al pedido y a los insumos,
// todo o nada. La usa cambiarEstadoPedido (al pasar a 3 o 4).
// ─────────────────────────────────────────────────────────────────────────────
async function descontarStockPedido(pedidoId, idUsuario) {
  try {
    const { data, error } = await supabase.rpc('descontar_insumos_pedido', {  // llama a la función de la base con...
      p_id_pedido:  pedidoId,                                     // ...el pedido...
      p_id_usuario: idUsuario                                     // ...y quién lo pasa (del token, nunca del body)
    });
    if (error) {                                                  // si falló la base...
      console.error('ERROR REAL DEL SERVIDOR [descontar_insumos_pedido]:', error);  // ...el detalle al log
      return { status: 500, error: MENSAJE_ERROR_INTERNO };       // ...y un mensaje simple
    }

    // ok: false = la base no descontó nada (falta un insumo, el pedido está anulado o no existe).
    // El mensaje es el de la base (?. = "si vino data, su error") o uno por si no mandó ninguno.
    if (!data || !data.ok) {
      return { status: 409, error: data?.error || 'No se pudieron descontar los insumos del pedido' };
    }

    return { avisos: data.avisos || [] };                         // descontó (o ya estaba descontado). (03/12) || []: la función vieja no manda avisos
  } catch (error) {                                               // si algo falló de golpe...
    console.error('ERROR REAL DEL SERVIDOR en descontarStockPedido:', error);
    return { status: 500, error: MENSAJE_ERROR_INTERNO };
  }
}

/* ======================================================
   API AUTENTICACIÓN
   ====================================================== */

// Los largos máximos de los datos de un usuario (16/12). Los usan registro, crear usuario y editar usuario
// con revisarLargos (backend/utils/validaciones.js). Cada renglón: [campo del body, nombre para el mensaje, máximo].
// Ej de uso: revisarLargos(req.body, LARGOS_USUARIO) → 'El nombre admite hasta 50 caracteres' o null
// La contraseña va hasta 72: bcrypt (lo que la guarda cifrada) solo mira los primeros 72 caracteres.
const LARGOS_USUARIO = [
  ['nombre',         'El nombre',             50],
  ['apellido',       'El apellido',           50],
  ['nombre_usuario', 'El nombre de usuario',  30],
  ['email',          'El email',             100],
  ['telefono',       'El teléfono',           30],
  ['direccion',      'La dirección',         200],
  ['contraseña',     'La contraseña',         72]
];

// POST /api/login → Validar credenciales de usuario
app.post('/api/login', limiteLogin, async (req, res) => {
  // Aceptar 'nombre', 'nombre_usuario', 'usuario' o 'email' desde el frontend
  const identificador = (
    req.body.nombre_usuario ||
    req.body.nombre ||
    req.body.usuario ||
    req.body.email ||
    ''
  ).trim();

  // Aceptar 'contraseña', 'contrasena' o 'password'
  const passwordPlano = req.body.contraseña || req.body.contrasena || req.body.password;

  // Validar que se envíen usuario y contraseña
  if (!identificador || !passwordPlano) {
    return res.status(400).json({ error: 'Usuario y contraseña son requeridos' });
  }

  // (16/12) Largos máximos: el usuario hasta 100 y la contraseña hasta 72 (bcrypt solo mira los primeros 72).
  // Protege: que nadie mande una contraseña de un millón de letras para hacer trabajar de más al servidor.
  const datosLoginInvalidos = identificador.length > 100 || typeof passwordPlano !== 'string' || passwordPlano.length > 72;
  // ¿el usuario o la contraseña son muy largos (o la contraseña no es texto)? SÍ: 1000 letras · NO: 'cele' y su clave
  if (datosLoginInvalidos) {
    return res.status(400).json({ error: 'Usuario o contraseña inválidos' });
  }

  try {
    // Buscar usuario por nombre_usuario, email o nombre (case-insensitive)
    let usuario = null;

    // 1. Buscar por nombre_usuario
    const { data: porNombreUsuario, error: errNombreUsuario } = await supabase
      .from('usuarios')
      .select('*')
      .ilike('nombre_usuario', identificador)
      .limit(1);

    if (errNombreUsuario) {
      console.error('Error al consultar por nombre_usuario:', errNombreUsuario.message);
    }
    usuario = porNombreUsuario?.[0];

    // 2. Si no se encontró, buscar por email
    if (!usuario) {
      const { data: porEmail, error: errEmail } = await supabase
        .from('usuarios')
        .select('*')
        .ilike('email', identificador)
        .limit(1);

      if (errEmail) {
        console.error('Error al consultar por email:', errEmail.message);
      }
      usuario = porEmail?.[0];
    }

    // 3. Si aún no se encontró, buscar por nombre
    if (!usuario) {
      const { data: porNombre, error: errNombre } = await supabase
        .from('usuarios')
        .select('*')
        .ilike('nombre', identificador)
        .limit(1);

      if (errNombre) {
        console.error('Error al consultar por nombre:', errNombre.message);
      }
      usuario = porNombre?.[0];
    }

    if (!usuario) {
      console.log('Login fallido'); // sin datos: el log no guarda emails ni dice si el usuario existe
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }

    // Obtener hash de contraseña (tolerante a 'contrasena' o 'contraseña')
    const hashDb = usuario.contrasena || usuario.contraseña;
    if (!hashDb) {
      console.error('El usuario no posee hash de contraseña en la base de datos');
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }

    // Validar contraseña con bcrypt
    const contrasenaValida = await bcrypt.compare(passwordPlano, hashDb);
    if (!contrasenaValida) {
      console.log('Login fallido'); // mismo texto que arriba: no se distingue "no existe" de "contraseña mal"
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }

    console.log('LOGIN EXITOSO para:', usuario.nombre_usuario || usuario.nombre);

    // Generar token JWT con id y rol del usuario, válido por 8 horas
    const token = jwt.sign(
      { id: usuario.id, rol: usuario.id_rol },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    // El login fue exitoso, devolver token y datos del usuario
    return res.json({
      mensaje: 'Login exitoso',
      token: token,
      usuario: {
        id: usuario.id,
        nombre: usuario.nombre || usuario.nombre_usuario,
        nombre_usuario: usuario.nombre_usuario,
        apellido: usuario.apellido || '',
        email: usuario.email,
        id_rol: usuario.id_rol,
        telefono: usuario.telefono || '',
        direccion: usuario.direccion || ''
      }
    });

  } catch (error) {
    console.error('Error en login:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// POST /api/register → Crear cuenta de usuario (rol 4)
app.post('/api/register', limiteRegistro, async (req, res) => {
  const { nombre, apellido, direccion, telefono, email, contraseña } = req.body;

  if (!nombre || !apellido || !email || !contraseña) {
    return res.status(400).json({ error: 'Nombre, apellido, email y contraseña son requeridos' });
  }

  // (16/12) Ningún texto pasa su largo máximo (LARGOS_USUARIO, más abajo)
  const largoMalRegistro = revisarLargos(req.body, LARGOS_USUARIO);
  // ¿algún texto es muy largo? SÍ: un nombre de 60 letras · NO: 'Ana'
  if (largoMalRegistro) {
    return res.status(400).json({ error: largoMalRegistro });
  }

  try {
    // Verificar si ya existe una cuenta con ese email
    const { data: existente } = await supabase
      .from('usuarios')
      .select('id')
      .ilike('email', email)
      .limit(1);

    if (existente && existente.length > 0) {
      return res.status(400).json({ error: 'Ya existe una cuenta con ese email' });
    }

    // Crear usuario con rol 4 (Usuario)
    const hashContrasenaReg = await bcrypt.hash(contraseña, 10);
    const { data: nuevoUsuario, error } = await supabase
      .from('usuarios')
      // Siempre rol 4 (Consumidor final): el registro es público, se ignora cualquier id_rol del body
      .insert([{ nombre, apellido, email, contrasena: hashContrasenaReg, telefono, direccion, id_rol: 4 }])
      .select()
      .single();

    if (error) return errorInterno(res, error);

    return res.json({
      mensaje: 'Cuenta creada exitosamente',
      usuario: { id: nuevoUsuario.id, nombre: nuevoUsuario.nombre, email: nuevoUsuario.email }
    });

  } catch (error) {
    console.error('Error en registro:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

/* ======================================================
   API TAREAS DE COCINA (filtradas por cocinero asignado)
   ====================================================== */

// GET /api/cocina/tareas?cocinero_id=UUID
// Si se pasa cocinero_id, devuelve los pedidos en estado 2 que tienen al menos un plato de ese
// cocinero (asignado al plato o, como respaldo, por su plan) sin marcar como listo.
// 25/10: también los platos que no tienen a NADIE (ni propio ni principal ni suplente del plan): los ven todos los
// cocineros, la misma regla que "Para stock" (platoVisibleParaCocinero). Antes no los veía nadie y el pedido se trababa.
// Cada detalle lleva es_mio: true/false y listo.
// Sin cocinero_id devuelve todos los pedidos en estado 2 con es_mio: true (modo admin/debug).
// Un cocinero (rol 2) ve siempre solo lo suyo: el cocinero sale del token y se ignora cocinero_id.
app.get('/api/cocina/tareas', requireAuth, requireRol(2, 6, 5, 1), async (req, res) => {
  const cocinero_id = req.usuario.rol === 2 ? req.usuario.id : req.query.cocinero_id;
  let idsPedidos = null;      // null = sin filtro por cocinero
  let misProductos = null;    // Set de id_producto del cocinero

  if (cocinero_id) {
    // 1. Platos del cocinero. El filtro se hace en JS para no armar el filtro de Supabase con texto del cliente.
    const { data: productos, error: errProductos } = await supabase
      .from('productos')
      .select('id, id_cocinero, planes ( id_cocinero, id_cocinero_suplente )');

    if (errProductos) return errorInterno(res, errProductos);

    misProductos = new Set(
      (productos || []).filter(p => platoVisibleParaCocinero(p, cocinero_id)).map(p => p.id)   // 25/10: los suyos y los de nadie
    );
    if (misProductos.size === 0) return res.json([]);

    // 2. Pedidos que tienen al menos un plato de ese cocinero todavía sin terminar
    //    (los pedidos donde ya marcó todos sus platos como listos no se le muestran)
    const { data: detalles, error: errDetalles } = await supabase
      .from('pedido_detalles')
      .select('id_pedido')
      .in('id_producto', [...misProductos])
      .eq('listo', false);

    if (errDetalles) return errorInterno(res, errDetalles);

    idsPedidos = [...new Set((detalles || []).map(d => d.id_pedido))];
    if (idsPedidos.length === 0) return res.json([]);
  }

  // 3. Traer pedidos en estado 2, con sus detalles
  let query = supabase
    .from('pedidos')
    .select(`
      id,
      fecha_pedido,
      fecha_entrega,
      cliente_nombre,
      observaciones,
      id_estado,
      pedido_detalles (
        id,
        id_producto,
        cantidad,
        precio_unitario,
        listo,
        personalizado,
        observaciones_plato,
        productos ( nombre, codigo_plato )
      )
    `)
    .eq('id_estado', 2)
    .order('fecha_pedido', { ascending: true });

  if (idsPedidos !== null) {
    query = query.in('id', idsPedidos);
  }

  const { data, error } = await query;
  if (error) return errorInterno(res, error);

  // 4. Marcar en cada detalle si el plato es del cocinero que consulta
  const resultado = (data || []).map(pedido => ({
    ...pedido,
    pedido_detalles: (pedido.pedido_detalles || []).map(det => ({
      ...det,
      es_mio: misProductos ? misProductos.has(det.id_producto) : true
    }))
  }));

  res.json(resultado);
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cocina/cocinados?fecha=AAAA-MM-DD → (09/12) los platos PERSONALIZADOS ya cocinados de los pedidos que se
//     cocinan ese día (para el Resumen del turno: salen tachados). Solo lee.
// ENTRADA: ?fecha opcional (sin fecha: hoy en Argentina). El usuario sale del token: un cocinero (rol 2) ve solo sus
//          platos y los que no tienen cocinero (platoVisibleParaCocinero), igual que en la tabla.
// SALIDA:  [{ id, id_pedido, codigo_plato, plato, observaciones_plato, cantidad }] · 400 fecha inválida · 500
// Ej: ?fecha=2026-12-09 → el pedido 252 se entrega el jueves 10 (se cocina el miércoles 9) y su D5 "sin sal" ya está
//     cocinado → [{ id: 1601, id_pedido: 252, codigo_plato: 'D5', plato: 'pollito teryaki…', observaciones_plato: 'sin sal', cantidad: 2 }]
// "Ese día" = el día de producción del pedido (diaDeProduccion: el anterior a la entrega, salteando domingo y feriados).
// La base no guarda la hora en que se cocinó: es "ya cocinado, de un pedido que se cocinaba ese día". No cuenta anulados.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/cocina/cocinados', requireAuth, requireRol(2, 6, 5, 1), async (req, res) => {
  // 1. LEER: el día (opcional) y quién mira (del token)
  let dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Cordoba' }).format(new Date());  // hoy, 'AAAA-MM-DD'
  const vinoFecha = req.query.fecha !== undefined;                // ¿pidieron otro día?
  const esCocinero = Number(req.usuario.rol) === 2;               // si el que mira es un cocinero

  // 2. REVISAR
  // ¿vino una fecha? SÍ: ?fecha=2026-12-08 · NO: sin nada (hoy)
  if (vinoFecha) {
    dia = leerFechaPara(req.query.fecha);                         // "AAAA-MM-DD" que exista de verdad (null si no)
  }
  // ¿la fecha es inválida? SÍ: ?fecha=2026-02-30 · NO: ?fecha=2026-12-08
  if (dia === null) {
    return res.status(400).json({ error: 'La fecha es inválida' });
  }

  // Las entregas que se cocinan ese día: se prueban los 7 días siguientes y quedan los que tienen ese día de producción.
  // Ej: dia sábado 05/12 → domingo 06 (no se entrega, pero su producción sería el sábado) y lunes 07 → entra; martes 08
  //     → su producción es el lunes 07 → no entra. Con los dos alcanza: un pedido nunca tiene entrega en domingo/lunes.
  const fechasEntrega = [];
  const diaElegido = fechas.parseFechaLocal(dia);                 // el día como fecha (a medianoche)
  [1, 2, 3, 4, 5, 6, 7].forEach(diasDespues => {
    const entrega = new Date(diaElegido.getFullYear(), diaElegido.getMonth(), diaElegido.getDate() + diasDespues);
    const seCocinaEseDia = fechas.fechaLocalISO(fechas.diaDeProduccion(entrega)) === dia;
    // ¿esa entrega se cocina el día elegido? SÍ: entrega jueves 10 → miércoles 9 · NO: entrega viernes 11 → jueves 10
    if (seCocinaEseDia) {
      fechasEntrega.push(fechas.fechaLocalISO(entrega));
    }
  });

  try {
    // 3. PEDIR: los platos personalizados ya cocinados de los pedidos (no anulados) con esas entregas
    const { data, error } = await supabase
      .from('pedido_detalles')
      .select(`
        id, id_pedido, cantidad, observaciones_plato,
        pedidos!inner ( fecha_entrega, id_estado ),
        productos ( nombre, codigo_plato, id_cocinero, planes ( id_cocinero, id_cocinero_suplente ) )
      `)                                                          // !inner = solo los platos cuyo pedido cumple los filtros
      .eq('personalizado', true)                                  // solo personalizados (los de heladera nacen "listos")
      .eq('listo', true)                                          // ya cocinados
      .in('pedidos.fecha_entrega', fechasEntrega)                 // de pedidos que se cocinan ese día
      .neq('pedidos.id_estado', 5)                                // sin los anulados
      .order('id_pedido', { ascending: true });

    // 4. RESPONDER
    if (error) return errorInterno(res, error);
    const resultado = [];
    (data || []).forEach(detalle => {                             // por cada plato cocinado...
      const loPuedeVer = Boolean(detalle.productos) && platoVisibleParaCocinero(detalle.productos, req.usuario.id);
      const ocultoAlCocinero = esCocinero && !loPuedeVer;         // un cocinero no ve los platos de otro cocinero
      // ¿es de otro cocinero? SÍ: lo cocinó Juan y mira Marta · NO: es suyo, no tiene a nadie, o mira el administrador
      if (ocultoAlCocinero) {
        return;                                                   // (return = saltear este plato y seguir)
      }
      let plato = null;                                           // el nombre del plato (null si no vino)
      let codigo = null;                                          // su código (ej: "D5")
      // ¿vino el plato? SÍ: casi siempre · NO: lo borraron de la base (no debería pasar)
      if (detalle.productos) {
        plato = detalle.productos.nombre;
        codigo = detalle.productos.codigo_plato;
      }
      resultado.push({
        id:                  detalle.id,                          // número del renglón
        id_pedido:           detalle.id_pedido,                   // número del pedido
        codigo_plato:        codigo,                              // ej: "D5"
        plato:               plato,                               // ej: "pollito teryaki con calabacin"
        observaciones_plato: detalle.observaciones_plato,         // ej: "sin sal"
        cantidad:            detalle.cantidad                     // cuántas viandas
      });
    });
    res.json(resultado);
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API SEGUIMIENTO (09/12) — pantalla "Seguimiento" del dueño: dónde está un pedido ahora y qué le pasó.
   Solo LEEN. Solo dueño (5) y administrador del sistema (6).
   ====================================================== */

// Los nombres de los estados (los mismos de la tabla estados), para no preguntarlos cada vez
const NOMBRES_ESTADO = { 1: 'Registrado', 2: 'En Preparación', 3: 'Listo para entregar', 4: 'Entregado', 5: 'Anulado', 6: 'Por armar' };
const ESTADOS_EN_CURSO = [1, 2, 6, 3];       // los que todavía no terminaron (ni entregados ni anulados)
const LARGO_MAXIMO_BUSQUEDA = 50;            // lo más largo que se puede buscar
const TOPE_SEGUIMIENTO = 200;                // cuántos pedidos manda la lista como mucho (la pantalla los muestra de a 15 por página)
// (09/12) Cuántos puntos de la barrita "Entró · Cocina · Armado · Entregado" están prendidos, según el estado.
// Ej: 6 Por armar → 2 (entró y ya se cocinó) · 3 Listo → 3 (ya se armó) · 5 Anulado → 0 (la barrita sale en rojo)
const AVANCE_POR_ESTADO = { 1: 1, 2: 1, 6: 2, 3: 3, 4: 4, 5: 0 };
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

// Fecha y hora de Argentina para mostrar. Ej: '2026-12-09T19:33:44+00:00' → "09/12 16:33"
// ("en-CA" da los números con dos cifras: '2026-12-09, 16:33'; de ahí se toman el día, el mes y la hora)
const RELOJ_ARGENTINA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Cordoba', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
});
const FORMATO_FECHA_HORA = {
  format(fecha) {
    const texto = RELOJ_ARGENTINA.format(fecha);                  // '2026-12-09, 16:33'
    return texto.slice(8, 10) + '/' + texto.slice(5, 7) + ' ' + texto.slice(12, 17);   // "09/12 16:33"
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/seguimiento/pedidos?buscar= → la lista de la izquierda de "Seguimiento"
// ENTRADA: ?buscar opcional. Sin nada: los pedidos EN CURSO (1, 2, 6 y 3), por fecha de entrega. Con un número: ese pedido.
//          Con texto: los pedidos cuyo cliente lo contiene (de cualquier estado), del más nuevo al más viejo.
// SALIDA:  [{ id, cliente, entrega, id_estado, estado }] (hasta 200; la pantalla los pagina) · 400 búsqueda inválida · 500
// Ej: ?buscar=tomás → [{ id: 252, cliente: 'PRUEBA H – Tomás (semana)', entrega: 'jue 10/12', id_estado: 3, estado: 'Listo para entregar' }]
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/seguimiento/pedidos', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. LEER: lo que se busca ('' si no vino nada)
  let buscar = '';
  const vinoBusqueda = req.query.buscar !== undefined;

  // 2. REVISAR
  // ¿vino una búsqueda? SÍ: ?buscar=tomás · NO: sin nada (los en curso)
  if (vinoBusqueda) {
    buscar = req.query.buscar;
  }
  // ¿no es un texto? SÍ: ?buscar=a&buscar=b (llega una lista) · NO: ?buscar=tomás
  if (typeof buscar !== 'string') {
    return res.status(400).json({ error: 'La búsqueda es inválida' });
  }
  buscar = buscar.trim();
  // ¿es demasiado larga? SÍ: 51 letras o más · NO: "tomás"
  if (buscar.length > LARGO_MAXIMO_BUSQUEDA) {
    return res.status(400).json({ error: 'La búsqueda es muy larga (hasta 50 letras)' });
  }
  const esNumero = /^\d+$/.test(buscar);                          // solo dígitos. Ej: "252" → sí · "tomás" → no
  const numeroPedido = Number(buscar);
  const numeroFueraDeRango = esNumero && numeroPedido > ENTERO_MAXIMO_BASE;
  // ¿el número es más grande de lo que entra en la base? SÍ: 99999999999 · NO: 252
  if (numeroFueraDeRango) {
    return res.status(400).json({ error: 'Número de pedido inválido' });
  }

  // 3. PEDIR: una consulta distinta según lo que se busca (cada una con su filtro de supabase, nunca texto pegado)
  let consulta = supabase
    .from('pedidos')
    .select('id, cliente_nombre, fecha_entrega, id_estado')
    .limit(TOPE_SEGUIMIENTO);
  // ¿qué se busca? SÍ nada: los que no terminaron, por entrega · un número: ese pedido · un texto: el cliente lo contiene
  if (buscar === '') {
    consulta = consulta.in('id_estado', ESTADOS_EN_CURSO).order('fecha_entrega', { ascending: true }).order('id', { ascending: true });
  } else if (esNumero) {
    consulta = consulta.eq('id', numeroPedido);
  } else {
    // % y _ son comodines de ilike: se escapan con \ para que se busquen tal cual. Ej: "50%" → "50\%"
    const textoEscapado = buscar.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    consulta = consulta.ilike('cliente_nombre', '%' + textoEscapado + '%').order('id', { ascending: false });
  }

  try {
    const { data, error } = await consulta;

    // 4. RESPONDER: una fila por pedido, lista para dibujar
    if (error) return errorInterno(res, error);
    const filas = [];
    (data || []).forEach(pedido => {
      let entrega = '—';                                          // sin fecha (no debería pasar)
      // ¿tiene fecha de entrega? SÍ: '2026-12-10' · NO: null
      if (pedido.fecha_entrega) {
        const diaSemana = DIAS_CORTOS[fechas.parseFechaLocal(pedido.fecha_entrega).getDay()];   // "jue"
        entrega = diaSemana + ' ' + pedido.fecha_entrega.slice(8, 10) + '/' + pedido.fecha_entrega.slice(5, 7);   // '2026-12-10' → "jue 10/12"
      }
      filas.push({
        id:        pedido.id,
        cliente:   pedido.cliente_nombre,
        entrega:   entrega,
        id_estado: pedido.id_estado,
        estado:    NOMBRES_ESTADO[pedido.id_estado] || 'Sin estado'
      });
    });
    res.json(filas);
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/seguimiento/pedidos/:id → el seguimiento de UN pedido (la ventana de "Seguimiento"), ya armado
// ENTRADA: el número de pedido en la dirección
// SALIDA:  { pedido: { id, cliente, id_estado, estado, avance, entrega, viandas_total, pago, observaciones },
//            etapas: [{ titulo, pasos: [{ etapa, fecha, titulo, quien, hecho }] }] } · 400 número inválido · 404 no existe · 500
//          · entrega, viandas_total y pago: los textos de las 3 cajitas de arriba (ej: "jue 10/12 · Delivery").
//          · avance: puntos prendidos de la barrita "Entró · Cocina · Armado · Entregado" (0 a 4; 0 = anulado).
//          · etapas: los pasos YA AGRUPADOS, en orden: "Pedido", "Cocina" (si tiene personalizados), "Armado y entrega".
//          · Un paso = un renglón: titulo ("Entró por la web"), quien (nombre de pila o ''), fecha ("16:33" si es el mismo
//            día que entró el pedido, "10/12 09:15" si es otro día, '' si la base no guarda cuándo) y hecho (false = en gris).
// Ej: /api/seguimiento/pedidos/252 → { pedido: { id: 252, cliente: 'Tomás', estado: 'Listo para entregar', avance: 3,
//       entrega: 'jue 10/12 · Delivery', viandas_total: '30 viandas · $453.000', pago: 'Efectivo · falta cobrar', … },
//     etapas: [{ titulo: 'Pedido', pasos: [{ fecha: '09/12 16:33', titulo: 'Entró por la web', quien: '', hecho: true }, …] }, …] }
// (09/12, más rápido) TODO sale de UNA sola consulta: el pedido con sus platos, sus movimientos de heladera y de insumos,
//   y los nombres de las personas (antes eran 4 consultas, una tras otra: 1,5 s → ahora 0,3 a 0,6 s).
// Lo que la base NO guarda (todavía): quién cambió cada estado y cuándo, y quién cocinó cada plato. Por eso esos pasos
// van sin hora; la hora de la cocina es la de "insumos descontados" (cuando se cocinó el último plato).
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/seguimiento/pedidos/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. LEER: el número de pedido
  const id = Number(req.params.id);

  // 2. REVISAR
  // ¿no es un entero válido? SÍ: "12abc" · NO: 252
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) {
    return res.status(400).json({ error: 'Número de pedido inválido' });
  }

  try {
    // 3. PEDIR: TODO en una sola consulta. "nombre:usuarios!columna" = trae el usuario de esa columna con ese nombre.
    //    Ej: armador:usuarios!armado_por ( nombre ) → { armador: { nombre: 'Mauricio' } }
    const { data: pedido, error } = await supabase
      .from('pedidos')
      .select(`
        id, id_usuario, id_estado, total, fecha_pedido, fecha_entrega, metodo_pago, pagado, transferencia_confirmada,
        cliente_nombre, tipo_entrega, observaciones, armado_en,
        creador:usuarios!id_usuario ( nombre ),
        armador:usuarios!armado_por ( nombre ),
        pedido_detalles (
          cantidad, personalizado, observaciones_plato, listo,
          productos (
            codigo_plato, nombre, id_cocinero,
            cocinero:usuarios!id_cocinero ( nombre ),
            planes ( principal:usuarios!id_cocinero ( nombre ), suplente:usuarios!id_cocinero_suplente ( nombre ) )
          )
        ),
        movimientos_viandas ( tipo, cantidad, fecha, usuarios ( nombre ), productos ( codigo_plato ) ),
        movimientos_stock ( cantidad, unidad, fecha, usuarios ( nombre ), insumos ( nombre ) )
      `)
      .eq('id', id)
      .maybeSingle();

    // 4. RESPONDER si no se puede
    if (error) return errorInterno(res, error);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

    // 5. ARMAR
    const anulado = pedido.id_estado === ESTADO_ANULADO;
    const detalles = pedido.pedido_detalles || [];
    // Los movimientos, del más viejo al más nuevo (sort compara de a dos: negativo = a va antes.
    // Ej: '2026-12-09T19:33' vs '2026-12-09T19:37' → negativo → el de 19:33 va primero)
    const viandas = (pedido.movimientos_viandas || []).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const insumos = (pedido.movimientos_stock || []).sort((a, b) => a.fecha.localeCompare(b.fecha));

    // La fecha de un paso: solo la hora si es el mismo día que entró el pedido. Ej: "09/12 16:37" → "16:37"
    const fechaEntro = FORMATO_FECHA_HORA.format(new Date(pedido.fecha_pedido));   // "09/12 16:33"
    const diaEntro = fechaEntro.slice(0, 5);                                       // "09/12"
    const horaOFecha = (fechaISO) => {
      const fecha = FORMATO_FECHA_HORA.format(new Date(fechaISO));
      // ¿es el mismo día que entró? SÍ: "09/12 16:37" → "16:37" · NO: "10/12 09:15" queda entero
      if (fecha.slice(0, 5) === diaEntro) {
        return fecha.slice(6);
      }
      return fecha;
    };

    // 5.1 Las 3 cajitas de arriba
    let viandasDelPedido = 0;
    detalles.forEach(detalle => { viandasDelPedido = viandasDelPedido + Number(detalle.cantidad); });
    let entrega = 'Sin fecha';
    // ¿tiene fecha de entrega? SÍ: '2026-12-10' · NO: null (no debería pasar)
    if (pedido.fecha_entrega) {
      const diaSemana = DIAS_CORTOS[fechas.parseFechaLocal(pedido.fecha_entrega).getDay()];        // "jue"
      entrega = diaSemana + ' ' + pedido.fecha_entrega.slice(8, 10) + '/' + pedido.fecha_entrega.slice(5, 7);  // "jue 10/12"
    }
    const estaPago = Boolean(pedido.pagado) || Boolean(pedido.transferencia_confirmada);
    let textoPago = 'falta cobrar';
    // ¿ya está pago? SÍ: pagado o transferencia confirmada · NO: sin cobrar
    if (estaPago) {
      textoPago = 'pagado';
    }

    const pasos = [];

    // 5.2 PEDIDO: entró (por la web, o lo cargó alguien en el panel)
    let tituloEntro = 'Entró por la web';
    let quienCargo = '';
    // ¿lo cargó alguien del panel? SÍ: no es "Consumidor Final" · NO: lo hizo el cliente en la web
    if (pedido.id_usuario !== ID_CONSUMIDOR_FINAL) {
      tituloEntro = 'Lo cargaron en el panel';
      quienCargo = pedido.creador?.nombre || '';                 // ?. = "si vino el usuario, su nombre"
    }
    pasos.push({ etapa: 'pedido', fecha: fechaEntro, titulo: tituloEntro, quien: quienCargo, hecho: true });

    // 5.3 PEDIDO: la heladera. Cada salida (o vuelta) en un renglón, con sus platos. Las del mismo momento van juntas.
    //     Ej: −17 D5 y −10 SG1 a las 16:33 → "Salieron 27 viandas de la heladera (17 D5, 10 SG1)"
    const gruposHeladera = {};                                    // { 'venta|2026-12-09T19:33…': { … } }
    const ordenHeladera = [];
    viandas.forEach(movimiento => {
      const clave = movimiento.tipo + '|' + movimiento.fecha;
      const esNuevo = gruposHeladera[clave] === undefined;
      // ¿es el primer plato de esa salida? SÍ: el D5 · NO: el SG1 de la misma salida
      if (esNuevo) {
        gruposHeladera[clave] = { tipo: movimiento.tipo, fecha: movimiento.fecha, quien: movimiento.usuarios?.nombre || '', total: 0, platos: [] };
        ordenHeladera.push(clave);
      }
      const cantidad = Math.abs(Number(movimiento.cantidad));     // las salidas vienen en negativo: −17 → 17
      gruposHeladera[clave].total = gruposHeladera[clave].total + cantidad;
      gruposHeladera[clave].platos.push(cantidad + ' ' + (movimiento.productos?.codigo_plato || '—'));
    });
    ordenHeladera.forEach(clave => {
      const grupo = gruposHeladera[clave];
      const platos = ' (' + grupo.platos.join(', ') + ')';
      let titulo = 'Volvieron ' + grupo.total + ' viandas a la heladera' + platos;
      let quien = grupo.quien;                                    // quién anuló
      // ¿salieron (venta)? SÍ: al crear el pedido (el "quién" es el mismo que lo cargó: no se repite) · NO: volvieron
      if (grupo.tipo === 'venta') {
        titulo = 'Salieron ' + grupo.total + ' viandas de la heladera' + platos;
        quien = '';
      }
      pasos.push({ etapa: 'pedido', fecha: horaOFecha(grupo.fecha), titulo: titulo, quien: quien, hecho: true });
    });

    // 5.4 PEDIDO: En Preparación (la base no guarda cuándo ni quién)
    pasos.push({ etapa: 'pedido', fecha: '', titulo: 'Pasó a En Preparación', quien: '', hecho: [2, 6, 3, 4].includes(pedido.id_estado) });

    // 5.5 COCINA: un renglón por plato personalizado (los de heladera no se cocinan), con quién lo cocina.
    //     Los iguales (mismo plato, mismo texto y los dos cocinados o los dos sin cocinar) van en UN renglón, sumados.
    //     Ej: 'D5 pollito teryaki "sin sal" ×2' · Marta  (si falta: '… ×2 · falta') · 9 combos con 10 "sin sal" → '×90'
    const platosCocina = {};                                      // { 'D5|sin sal|true': { titulo, cantidad, quien, hecho } }
    const ordenCocina = [];
    detalles.forEach(detalle => {
      // ¿sale de la heladera? SÍ: no se cocina · NO: es personalizado
      if (!detalle.personalizado) {
        return;                                                   // (return = saltear este plato y seguir)
      }
      const producto = detalle.productos || {};
      // Quién lo cocina: el cocinero del plato o, si no tiene, el principal de su plan (y su suplente)
      let cocinero = producto.cocinero?.nombre || '';
      const principal = producto.planes?.principal?.nombre || '';
      const suplente = producto.planes?.suplente?.nombre || '';
      const usaElDelPlan = !producto.id_cocinero;
      // ¿el plato no tiene cocinero propio? SÍ: lo cocina el del plan · NO: el suyo
      if (usaElDelPlan) {
        cocinero = principal;
      }
      const conSuplente = usaElDelPlan && suplente !== '';
      // ¿el plan tiene suplente? SÍ: "Marta / Juan" · NO: "Marta"
      if (conSuplente) {
        cocinero = cocinero + ' / ' + suplente;
      }
      // ¿no tiene a nadie? SÍ: lo puede cocinar cualquiera · NO: tiene cocinero
      if (cocinero === '') {
        cocinero = 'cualquier cocinero';
      }
      const nombrePlato = ((producto.codigo_plato || '') + ' ' + (producto.nombre || '—')).trim() + ' "' + (detalle.observaciones_plato || 'personalizado') + '"';
      const clave = nombrePlato + '|' + Boolean(detalle.listo);
      const esNuevo = platosCocina[clave] === undefined;
      // ¿es el primero con ese plato y ese texto? SÍ: el primer "sin sal" · NO: otro "sin sal" igual (se suma)
      if (esNuevo) {
        platosCocina[clave] = { nombre: nombrePlato, cantidad: 0, quien: cocinero, hecho: Boolean(detalle.listo) };
        ordenCocina.push(clave);
      }
      platosCocina[clave].cantidad = platosCocina[clave].cantidad + Number(detalle.cantidad);
    });
    ordenCocina.forEach(clave => {
      const plato = platosCocina[clave];
      let titulo = plato.nombre + ' ×' + plato.cantidad;
      // ¿falta cocinarlo? SÍ: todavía no tocaron "✓ Cocinado" · NO: ya está
      if (!plato.hecho) {
        titulo = titulo + ' · falta';
      }
      pasos.push({ etapa: 'cocina', fecha: '', titulo: titulo, quien: plato.quien, hecho: plato.hecho });
    });

    // 5.6 COCINA: los insumos descontados (= cuando se cocinó el último plato). Ej: "Insumos descontados: 360 g de pollo"
    // ¿se descontaron insumos? SÍ: tenía personalizados y ya se cocinaron · NO: todo de heladera, o falta cocinar
    if (insumos.length > 0) {
      const textoInsumos = [];
      insumos.forEach(movimiento => {
        textoInsumos.push(Number(movimiento.cantidad) + ' ' + (movimiento.unidad || '') + ' de ' + (movimiento.insumos?.nombre || '—'));
      });
      pasos.push({ etapa: 'cocina', fecha: horaOFecha(insumos[0].fecha), titulo: 'Insumos descontados: ' + textoInsumos.join(', '), quien: insumos[0].usuarios?.nombre || '', hecho: true });
    }

    // 5.7 ARMADO Y ENTREGA: el armado (al armarlo pasa a "Listo para entregar": es el mismo momento, va en un renglón)
    let fechaArmado = '';
    // ¿se sabe cuándo se armó? SÍ: tiene armado_en · NO: todavía no, o es un pedido viejo
    if (pedido.armado_en) {
      fechaArmado = horaOFecha(pedido.armado_en);
    }
    const yaEstaListo = Boolean(pedido.armado_en) || [3, 4].includes(pedido.id_estado);
    pasos.push({ etapa: 'entrega', fecha: fechaArmado, titulo: 'Armado y listo para entregar', quien: pedido.armador?.nombre || '', hecho: yaEstaListo });
    pasos.push({ etapa: 'entrega', fecha: '', titulo: 'Entregado', quien: '', hecho: pedido.id_estado === 4 });

    // 5.8 Si está anulado: lo que no llegó a pasar ya no va a pasar → se saca, y se agrega "Anulado"
    let pasosFinales = pasos;
    // ¿está anulado? SÍ: estado 5 · NO: cualquier otro
    if (anulado) {
      pasosFinales = pasos.filter(paso => paso.hecho);
      pasosFinales.push({ etapa: 'pedido', fecha: '', titulo: 'Anulado', quien: '', hecho: true });
    }

    // 5.9 Los pasos agrupados por etapa, en orden: la ventana dibuja el título de cada etapa y sus pasos abajo.
    //     Las que quedan vacías no se mandan. Ej: un pedido todo de heladera no tiene personalizados → no va "Cocina"
    const etapas = [
      { clave: 'pedido',  titulo: 'Pedido',           pasos: [] },
      { clave: 'cocina',  titulo: 'Cocina',           pasos: [] },
      { clave: 'entrega', titulo: 'Armado y entrega', pasos: [] }
    ];
    const etapaPorClave = {};                                     // { pedido: la etapa "Pedido", … }
    etapas.forEach(etapa => { etapaPorClave[etapa.clave] = etapa; });
    pasosFinales.forEach(paso => { etapaPorClave[paso.etapa].pasos.push(paso); });
    const etapasConPasos = etapas.filter(etapa => etapa.pasos.length > 0);

    // 6. RESPONDER
    res.json({
      pedido: {
        id:            pedido.id,
        cliente:       pedido.cliente_nombre,
        id_estado:     pedido.id_estado,
        estado:        NOMBRES_ESTADO[pedido.id_estado] || 'Sin estado',
        avance:        AVANCE_POR_ESTADO[pedido.id_estado] || 0,
        entrega:       entrega + ' · ' + (pedido.tipo_entrega || ''),                            // "jue 10/12 · Delivery"
        viandas_total: viandasDelPedido + ' viandas · $' + Number(pedido.total).toLocaleString('es-AR'),   // "30 viandas · $453.000"
        pago:          (pedido.metodo_pago || '') + ' · ' + textoPago,                           // "Efectivo · falta cobrar"
        observaciones: pedido.observaciones || ''
      },
      etapas: etapasConPasos
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API PEDIDOS
   ====================================================== */

// "Hoy" en Argentina como Date de calendario (medianoche local del servidor), para operar con fechas.js.
// El servidor puede correr en UTC: a las 22 h de Argentina, su "hoy" ya sería mañana.
function hoyArgentina() {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Cordoba' }).format(new Date()); // 'YYYY-MM-DD'
  return fechas.parseFechaLocal(iso);
}

// Valores permitidos (lista cerrada) y largo máximo de lo que manda el formulario público
const TIPOS_ENTREGA = ['Delivery', 'Retiro en local'];
const LARGO_MAXIMO_PEDIDO = [
  ['cliente_nombre',    'El nombre',        100],
  ['cliente_direccion', 'La dirección',     200],
  ['cliente_telefono',  'El teléfono',       30],
  ['observaciones',     'Las observaciones', 500]
];
// Usuario "Consumidor Final" de los pedidos sin login (rol 4, nadie puede iniciar sesión con él).
// Lo crea sql/usuario_consumidor_final.sql. Antes acá estaba el id de un usuario admin.
const ID_CONSUMIDOR_FINAL = 'b344f2e8-cd3c-42af-953c-7d97cada6c63';

// Reglas del pedido de COMBOS (POST /api/pedidos-combos)
const MAXIMO_COMBOS_POR_PEDIDO       = 10;  // la base controla lo mismo (crear_pedido_combos)
const LARGO_MAXIMO_EMAIL             = 100; // la columna pedidos.cliente_email no acepta más
// Las reglas de la fecha de entrega (30/11: corte a las 18, un día de producción para todo pedido, entregas de martes a sábado)
// y la cuenta de la primera fecha (primeraFechaEntrega) están en fechas.js (25/10): las usan la web y este servidor,
// así son siempre las mismas.

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pedidos-combos → crea un pedido de COMBOS (VENDER: la web nueva, index-combos.html). Es pública.
// ENTRADA: body { combos: [{ id_combo, platos: [{ producto_id, cantidad, personalizado }] }], cliente_nombre,
//          cliente_direccion, cliente_telefono, cliente_email, fecha_entrega, metodo_pago, observaciones,
//          barrio_id, tipo_entrega }. El navegador NO manda precios, total ni usuario (y si los manda, no se usan).
// SALIDA:  { mensaje, id_pedido, total, combos } · 400 con un mensaje claro si algo está mal o no alcanzan
//          las viandas · 429 si se hicieron demasiados pedidos seguidos (limitePedidos) · 500 error interno
// Ej: 1 combo "PRUEBA Mantenimiento x10" con 8 fideos + 2 fideos "sin sal" → { id_pedido: 250, total: 137000, ... }
//     y fideos 71 → 63. Con 12 fideos y 16 pedidos → 400 'No quedan suficientes viandas de «fideos»: pediste 16 y quedan 12'.
// Acá se controlan los datos del cliente (los largos máximos de LARGO_MAXIMO_PEDIDO) y la FORMA de los combos.
// El contenido de cada combo (activo, platos del menú, suma justa, texto personalizado), el precio, el total
// y la heladera los controla la base: crear_pedido_combos (sql/pedido_combos_funciones.sql), todo o nada.
// Paso H9: misma entrada, misma salida y mismos mensajes; solo se reescribió con forEach y sin if anidados.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/pedidos-combos', limitePedidos, async (req, res) => {
  const {
    combos,
    cliente_nombre,
    cliente_direccion,
    cliente_telefono,
    cliente_email,
    fecha_entrega,
    metodo_pago,
    observaciones,
    barrio_id,
    tipo_entrega
  } = req.body;

  // 1. Combos: una lista de 1 a 10. Acá solo se mira la FORMA (lo justo para saber si hay platos
  //    personalizados, que cambian la fecha mínima). El contenido lo controla la base.
  const cantidadInvalida = !Array.isArray(combos) || combos.length < 1 || combos.length > MAXIMO_COMBOS_POR_PEDIDO;
  if (cantidadInvalida) {
    return res.status(400).json({ error: `El pedido tiene que tener entre 1 y ${MAXIMO_COMBOS_POR_PEDIDO} combos` });
  }

  // 2. Cada combo tiene que ser un objeto con su lista de platos. Ej: [{ platos: [...] }, { platos: 'hola' }] → mal
  let hayComboMalArmado = false;                                  // arranca en "todos bien"
  combos.forEach(combo => {                                       // por cada combo...
    const malArmado = !combo || typeof combo !== 'object' || !Array.isArray(combo.platos);  // ...¿le falta su lista?
    if (malArmado) hayComboMalArmado = true;                      // ...si le falta, está mal
  });
  if (hayComboMalArmado) return res.status(400).json({ error: 'Hay un combo con datos inválidos' });

  // 3. Los platos de todos los combos en una sola lista. concat = junta dos listas en una nueva.
  //    Ej: [{ platos: [fideos, berenjenas] }, { platos: [arroz] }] → [fideos, berenjenas, arroz]
  let platos = [];                                                // arranca vacía
  combos.forEach(combo => {                                       // por cada combo...
    platos = platos.concat(combo.platos);                         // ...se le suman sus platos
  });

  // 4. Cada plato tiene que ser un objeto, y "personalizado" un texto o vacío (null o sin el dato).
  //    De paso se mira si hay algún personalizado con texto escrito (cambia la fecha mínima).
  //    Ej: [{ personalizado: null }, { personalizado: 'sin sal' }] → bien, y hay personalizado
  let hayPlatoMalArmado = false;                                  // arranca en "todos bien"
  let hayPersonalizado = false;                                   // arranca en "ninguno personalizado"
  platos.forEach(plato => {                                       // por cada plato...
    const noEsObjeto = !plato || typeof plato !== 'object';       // ...¿no es un objeto?
    const textoNoEsTexto = !noEsObjeto && plato.personalizado != null && typeof plato.personalizado !== 'string';  // ...¿"personalizado" no es texto?
    const conTextoEscrito = !noEsObjeto && typeof plato.personalizado === 'string' && plato.personalizado.trim() !== '';  // ...¿tiene texto?
    if (noEsObjeto || textoNoEsTexto) hayPlatoMalArmado = true;   // si no es objeto o el texto no es texto: está mal
    if (conTextoEscrito) hayPersonalizado = true;                 // si tiene texto escrito: hay un personalizado
  });
  if (hayPlatoMalArmado) return res.status(400).json({ error: 'Hay un plato con datos inválidos' });

  // 5. Método de pago y tipo de entrega: las mismas listas cerradas que POST /api/pedidos
  if (!METODOS_PAGO.includes(metodo_pago)) return res.status(400).json({ error: 'Método de pago inválido' });
  const tipoInvalido = tipo_entrega != null && !TIPOS_ENTREGA.includes(tipo_entrega);  // vino un tipo y no es de la lista
  if (tipoInvalido) return res.status(400).json({ error: 'Tipo de entrega inválido' });

  // 6. Datos del cliente.
  //    a) Los largos máximos de los datos del cliente. Cada renglón de LARGO_MAXIMO_PEDIDO es
  //       [campo, nombre para el mensaje, largo máximo], ej: ['cliente_nombre', 'El nombre', 100].
  //       find devuelve el PRIMER renglón que no se cumple (o undefined si están todos bien).
  const largoNoCumplido = LARGO_MAXIMO_PEDIDO.find(renglon => {
    const valor = req.body[renglon[0]];                           // lo que mandó el navegador en ese campo
    const maximo = renglon[2];                                    // su largo máximo
    return valor != null && (typeof valor !== 'string' || valor.length > maximo);  // no cumple: no es texto o es muy largo
  });
  if (largoNoCumplido) {
    return res.status(400).json({ error: `${largoNoCumplido[1]} admite hasta ${largoNoCumplido[2]} caracteres` });
  }

  //    b) Nombre, dirección y teléfono obligatorios (un texto que no quede vacío)
  const faltaNombre = typeof cliente_nombre !== 'string' || cliente_nombre.trim() === '';
  if (faltaNombre) return res.status(400).json({ error: 'El nombre es obligatorio' });
  const faltaDireccion = typeof cliente_direccion !== 'string' || cliente_direccion.trim() === '';
  if (faltaDireccion) return res.status(400).json({ error: 'La dirección es obligatoria' });
  const faltaTelefono = typeof cliente_telefono !== 'string' || cliente_telefono.trim() === '';
  if (faltaTelefono) return res.status(400).json({ error: 'El teléfono es obligatorio' });

  //    c) El email es opcional, pero si viene, hasta 100 caracteres
  const emailInvalido = cliente_email != null && (typeof cliente_email !== 'string' || cliente_email.length > LARGO_MAXIMO_EMAIL);
  if (emailInvalido) return res.status(400).json({ error: `El email admite hasta ${LARGO_MAXIMO_EMAIL} caracteres` });

  // 7. Fecha de entrega: obligatoria, que exista de verdad (leerFechaPara rechaza, por ejemplo, 2026-02-30),
  //    día de entrega (30/11: martes a sábado) y no antes de la primera posible: todo pedido tiene un día de producción
  //    en el medio (se pide el martes → se produce el miércoles → se entrega el jueves) y lo pedido desde las 18:00
  //    cuenta como de mañana. Todo con la hora de Argentina (primeraFechaEntrega, fechas.js), nunca la de este servidor.
  if (!leerFechaPara(fecha_entrega)) {
    return res.status(400).json({ error: 'La fecha de entrega es obligatoria (formato AAAA-MM-DD)' });
  }
  if (!fechas.esDiaHabil(fechas.parseFechaLocal(fecha_entrega))) {
    return res.status(400).json({ error: 'Ese día no entregamos: las entregas son de martes a sábado (sin feriados)' });
  }
  // El primer día que se acepta (30/11). Ej: hoy martes 10:00 → el jueves · hoy martes 19:00 → el viernes (pasoElCorte: true)
  //     · hoy viernes, sábado o domingo → el martes
  const primera = fechas.primeraFechaEntrega(hayPersonalizado);  // { fecha, pasoElCorte }, con el día y la hora de Argentina
  // Por qué no se puede antes (para el mensaje): siempre hay un día de producción, y desde las 18 cuenta como de mañana
  let aclaracionFecha = ' (siempre hay un día de producción en el medio)';
  if (primera.pasoElCorte) aclaracionFecha = ` (los pedidos hechos desde las ${fechas.HORA_CORTE} h cuentan como pedidos de mañana)`;
  const primeraFecha = fechas.fechaLocalISO(primera.fecha);                                         // la primera que se acepta
  const primeraFechaTexto = fechas.fechaDDMMAAAA(fechas.parseFechaLocal(primeraFecha));             // como "21/10/2026"
  if (fecha_entrega < primeraFecha) {                             // "AAAA-MM-DD" se puede comparar como texto
    return res.status(400).json({ error: `La primera fecha de entrega disponible es el ${primeraFechaTexto}${aclaracionFecha}` });
  }

  // 8. Barrio: opcional. Si viene, tiene que ser un número entero que exista en la tabla barrios
  const vinoBarrio = barrio_id != null && barrio_id !== '';       // ¿mandó un barrio?
  const barrioId = vinoBarrio ? Number(barrio_id) : null;         // como número (null si no mandó)
  const barrioInvalido = vinoBarrio && (!Number.isInteger(barrioId) || barrioId <= 0 || barrioId > ENTERO_MAXIMO_BASE);
  if (barrioInvalido) return res.status(400).json({ error: 'Barrio inválido' });
  let barrioEncontrado = true;                                    // sin barrio no hay nada que buscar
  let errorBarrio = null;                                         // el error de la base, si hubo
  if (vinoBarrio) {                                               // con barrio, se busca en la base
    const consulta = await supabase.from('barrios').select('id').eq('id', barrioId).maybeSingle();
    errorBarrio = consulta.error;                                 // el error (o null)
    barrioEncontrado = Boolean(consulta.data);                    // ¿existe?
  }
  if (errorBarrio) return errorInterno(res, errorBarrio);         // si falló la base: 500
  if (!barrioEncontrado) return res.status(400).json({ error: 'El barrio elegido no existe' });

  // 9. Usuario: sale del token si el cliente inició sesión; si no, "Consumidor Final". Nunca del body.
  //    ?. = "si vino un token, su id"; || = si no, Consumidor Final
  const idUsuario = leerToken(req)?.id || ID_CONSUMIDOR_FINAL;

  // 10. Lo opcional que no vino se manda como null: a la base hay que pasarle TODOS los datos
  //     (si faltara uno, no encontraría la función). ?? = "si no vino (null o nada), null"; un '' se respeta.
  const email = cliente_email ?? null;
  const notas = observaciones ?? null;
  const tipoEntrega = tipo_entrega ?? null;

  // 11. A la base van SOLO los datos de cada combo y de cada plato: si el navegador mandó otra cosa
  //     (por ejemplo un precio), ni siquiera llega. Acá sí hay un forEach adentro de otro: cada combo
  //     trae su propia lista de platos y hay que armar una lista adentro de otra.
  //     Ej: entra [{ id_combo: 1, precio: 1, platos: [{ producto_id: 5, cantidad: 10, nombre: 'x' }] }]
  //         sale  [{ id_combo: 1, platos: [{ producto_id: 5, cantidad: 10, personalizado: null }] }]
  const combosParaLaBase = [];                                    // arranca vacía
  combos.forEach(combo => {                                       // por cada combo...
    const platosDelCombo = [];                                    // ...sus platos limpios
    combo.platos.forEach(plato => {                               // ...por cada plato...
      platosDelCombo.push({ producto_id: plato.producto_id, cantidad: plato.cantidad, personalizado: plato.personalizado ?? null });
    });
    combosParaLaBase.push({ id_combo: combo.id_combo, platos: platosDelCombo });
  });

  // 12. Guardar: la función de la base controla el contenido de los combos, calcula el total con los
  //     precios de la base, saca de la heladera los platos normales y guarda todo junto (o nada)
  try {
    const { data, error } = await supabase.rpc('crear_pedido_combos', {
      p_id_usuario:        idUsuario,
      p_cliente_nombre:    cliente_nombre,
      p_cliente_direccion: cliente_direccion,
      p_cliente_telefono:  cliente_telefono,
      p_cliente_email:     email,
      p_fecha_entrega:     fecha_entrega,
      p_metodo_pago:       metodo_pago,
      p_tipo_entrega:      tipoEntrega,
      p_barrio_id:         barrioId,
      p_observaciones:     notas,
      p_combos:            combosParaLaBase
    });
    if (error) return errorInterno(res, error);                   // error de la base: mensaje genérico (el detalle al log)

    // ok: false = la base encontró algo mal en los combos, o no alcanzan las viandas, y NO guardó nada
    // (ej: "«Keto x10» tiene 9 viandas…" o "No quedan suficientes viandas de «fideos»…")
    if (!data || !data.ok) return res.status(400).json({ error: data?.error || 'No se pudo crear el pedido' });

    // 13. Listo: número de pedido, total y combos con los nombres y precios de la base (para el WhatsApp)
    res.json({
      mensaje:   'Pedido creado correctamente',
      id_pedido: data.id_pedido,
      total:     data.total,
      combos:    data.combos
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

// =============================================================================
// CONSULTAR PEDIDOS (paso H8, parada 2): lista, pago, estado. Un pedido ANULADO (estado 5)
// no cambia más de estado ni se cobra.
// =============================================================================
const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;                      // una fecha AAAA-MM-DD (ej: 2026-10-16)
const TOPE_POR_CONSULTA = 1000;                                    // (02/12) Supabase manda como mucho 1000 filas por consulta

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/pedidos → los pedidos, del más nuevo al más viejo (pantalla Consultar Pedidos)
// ENTRADA: ?desde=AAAA-MM-DD y ?hasta=AAAA-MM-DD (opcionales: filtran por fecha_pedido, en días de Argentina; los usan Reportes y el test)
//          (02/12) ?entrega_desde=AAAA-MM-DD y ?entrega_hasta=AAAA-MM-DD (opcionales: filtran por fecha_entrega; los usa
//          Consultar Pedidos para pedir solo lo que muestra, así no baja todos los pedidos)
// SALIDA:  [{ id, fecha_pedido, fecha_entrega, total, metodo_pago, pagado, cliente_nombre, …, id_estado,
//            estados, barrios, pedido_detalles: [...], pedido_combos: [...] }] · 400 si una fecha es inválida · 500
// Ej: GET /api/pedidos → [{ id: 250, cliente_nombre: 'PRUEBA – NO PREPARAR', total: 137000, id_estado: 1, … }]
//     GET /api/pedidos?entrega_desde=2026-11-02 → solo los que se entregan del 02/11 en adelante
// fecha_pedido está en UTC: un pedido de las 22 h del 30/09 es 01:00 UTC del 01/10; por eso se compara con -03:00.
// Ojo: Supabase manda como mucho 1000 pedidos por consulta. (02/12) Consultar Pedidos pide por fecha de entrega y,
// si le llegan 1000, avisa "Hay demasiados pedidos: elegí una fecha".
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/pedidos', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const desde = req.query.desde;                                  // desde qué día (o nada)
  const hasta = req.query.hasta;                                  // hasta qué día (o nada)
  const entregaDesde = req.query.entrega_desde;                   // (02/12) desde qué día de ENTREGA (o nada)
  const entregaHasta = req.query.entrega_hasta;                   // (02/12) hasta qué día de entrega (o nada)

  // 1. Las fechas, si vienen, con el formato AAAA-MM-DD
  const fechaInvalida = (desde && !FORMATO_FECHA.test(desde)) || (hasta && !FORMATO_FECHA.test(hasta));
  if (fechaInvalida) return res.status(400).json({ error: 'Las fechas deben tener el formato AAAA-MM-DD' });
  // (02/12) ¿alguna fecha de entrega vino mal escrita? SÍ: "2-12-2026" · NO: "2026-12-02" o no vino
  const entregaInvalida = (entregaDesde && !FORMATO_FECHA.test(entregaDesde)) || (entregaHasta && !FORMATO_FECHA.test(entregaHasta));
  if (entregaInvalida) {
    return res.status(400).json({ error: 'Las fechas de entrega deben tener el formato AAAA-MM-DD' });
  }

  try {
    // 2. Los pedidos con su estado, su barrio, sus platos y sus combos.
    //    (02/12) Se arma en una función porque, con "desde / hasta", se pide varias veces (de a 1000: parte 4)
    const armarConsulta = () => {
    let consulta = supabase                                       // arma el pedido a la base...
      .from('pedidos')                                            // ...la tabla de pedidos...
      .select(`
        id,
        fecha_pedido,
        fecha_entrega,
        total,
        metodo_pago,
        monto_efectivo,
        monto_transferencia,
        monto_tarjeta,
        pago_anticipado,
        pagado,
        transferencia_confirmada,
        cliente_nombre,
        cliente_direccion,
        cliente_telefono,
        cliente_email,
        observaciones,
        tipo_entrega,
        barrio_id,
        id_estado,
        armado_en,
        estados ( nombre ),
        barrios ( id, nombre ),
        pedido_detalles (
          cantidad,
          cantidad_de_heladera,
          listo,
          precio_unitario,
          id_pedido_combo,
          personalizado,
          observaciones_plato,
          productos ( nombre, codigo_plato )
        ),
        pedido_combos (
          id,
          precio,
          combos ( nombre )
        )
      `)                                                          // ...con todo lo que muestra la grilla
      .order('fecha_pedido', { ascending: false })                // del más nuevo al más viejo
      .order('id', { ascending: false });                         // (02/12) y si empatan, por número: así las tandas de 1000 no se pisan

    // 3. El filtro de fechas, si vino (días de Argentina)
    if (desde) consulta = consulta.gte('fecha_pedido', `${desde}T00:00:00${OFFSET_ARGENTINA}`);   // desde las 00:00
    if (hasta) consulta = consulta.lte('fecha_pedido', `${hasta}T23:59:59.999${OFFSET_ARGENTINA}`);  // hasta las 23:59
    // (02/12) El filtro por fecha de ENTREGA (es una fecha sola, sin hora: se compara tal cual)
    if (entregaDesde) {
      consulta = consulta.gte('fecha_entrega', entregaDesde);
    }
    if (entregaHasta) {
      consulta = consulta.lte('fecha_entrega', entregaHasta);
    }
    return consulta;
    };

    // 4. (02/12) Con "desde / hasta" (Inicio y Reportes: SUMAN las ventas) se traen TODOS, de a 1000 (el tope de
    //    Supabase), así las cuentas nunca dan de menos. Ej: 1.500 pedidos → del 0 al 999, del 1000 al 1999 (vienen 500) → fin.
    //    Sin "desde / hasta" (Consultar Pedidos, por fecha de entrega) va una sola tanda: la pantalla avisa si llegan 1000.
    const sumanTodos = Boolean(desde || hasta);
    // ¿hay que traerlos todos? NO: Consultar Pedidos → una sola consulta · SÍ: Inicio → sigue abajo, de a 1000
    if (!sumanTodos) {
      const { data, error } = await armarConsulta();              // se hace la consulta
      if (error) return errorInterno(res, error);                 // si falló la base: 500 con un mensaje simple
      return res.json(data);                                      // la lista de pedidos
    }
    let todos = [];
    let inicio = 0;
    let quedanMas = true;
    while (quedanMas) {                                           // mientras la última tanda vino llena…
      const { data, error } = await armarConsulta().range(inicio, inicio + TOPE_POR_CONSULTA - 1);  // ej: (1000, 1999)
      if (error) return errorInterno(res, error);
      todos = todos.concat(data);                                 // concat = se suman a la lista
      quedanMas = data.length === TOPE_POR_CONSULTA;              // si vinieron 1000 justos, puede haber más
      inicio = inicio + TOPE_POR_CONSULTA;
    }

    res.json(todos);                                              // la lista de pedidos, completa
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/pedidos/:id/pagado → marca un pedido como cobrado (o lo desmarca)
// ENTRADA: el número de pedido en la dirección y { pagado: true | false } en el body
// SALIDA:  { mensaje: 'Pago actualizado', pedido } · 400 número inválido · 404 no existe
//          · 409 si está anulado, o si es un Mixto sin la transferencia confirmada · 500
// Ej: PUT /api/pedidos/250/pagado { pagado: true } → { mensaje: 'Pago actualizado', pedido: { id: 250, pagado: true, … } }
//     Si el #250 está anulado → 409 'Un pedido anulado no se puede cobrar'
// pagado = true quiere decir TOTALMENTE cobrado. En un Mixto pide que la transferencia ya esté confirmada
// (la marca el admin al pasarlo a En Preparación); el repartidor completa el cobro con "Cobrado" en Envíos.
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/pedidos/:id/pagado', requireAuth, requireRol(6, 5, 1, 3), async (req, res) => {
  // 1. El número de pedido: entero, mayor a 0 y que entre en la base ("12abc" no pasa)
  const id = Number(req.params.id);
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });
  const pagado = Boolean(req.body?.pagado);                       // true = cobrado, false = sin cobrar (como antes)

  try {
    // 2. El pedido tiene que existir y no estar anulado
    const { data: pedido, error: errLectura } = await supabase    // pide a la base...
      .from('pedidos')                                            // ...el pedido...
      .select('id, id_estado, metodo_pago, transferencia_confirmada')  // ...su estado y su pago...
      .eq('id', id)                                               // ...este
      .maybeSingle();                                             // uno o ninguno
    if (errLectura) return errorInterno(res, errLectura);         // si falló la base: 500
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (pedido.id_estado === ESTADO_ANULADO) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });

    // 3. Un Mixto no se puede marcar cobrado si la transferencia todavía no se confirmó
    const faltaTransferencia = pagado && pedido.metodo_pago === 'Mixto' && !pedido.transferencia_confirmada;
    if (faltaTransferencia) {
      return res.status(409).json({
        error: 'No se puede marcar como cobrado: la transferencia de este pedido Mixto todavía no fue confirmada. Confirmala desde Consultar Pedidos.'
      });
    }

    // 4. Se guarda. ".neq" = "distinto de": si justo lo anularon en el medio, no se toca.
    const { data, error } = await supabase                        // pide a la base...
      .from('pedidos')                                            // ...en la tabla de pedidos...
      .update({ pagado: pagado })                                 // ...que cambie si está cobrado...
      .eq('id', id)                                               // ...de este pedido...
      .neq('id_estado', ESTADO_ANULADO)                           // ...solo si no está anulado...
      .select()                                                   // ...y devuelva cómo quedó
      .maybeSingle();                                             // uno o ninguno
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!data) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });  // lo anularon justo

    res.json({ mensaje: 'Pago actualizado', pedido: data });      // listo: el pedido como quedó
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/pedidos/:id/transferencia-confirmada → en un Mixto, registra que la transferencia ya llegó
// ENTRADA: el número de pedido en la dirección
// SALIDA:  { mensaje: 'Transferencia confirmada', pedido } · 400 número inválido · 404 no existe
//          · 409 si está anulado o no es Mixto · 500
// Ej: PUT /api/pedidos/250/transferencia-confirmada → { pedido: { id: 250, transferencia_confirmada: true, … } }
// No toca "pagado": el efectivo del Mixto se cobra al entregar.
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/pedidos/:id/transferencia-confirmada', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const id = Number(req.params.id);
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  try {
    // 2. El pedido tiene que existir, no estar anulado y ser Mixto
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select('id, id_estado, metodo_pago')
      .eq('id', id)
      .maybeSingle();
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (pedido.id_estado === ESTADO_ANULADO) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });
    if (pedido.metodo_pago !== 'Mixto') {
      return res.status(409).json({ error: 'Solo los pedidos con pago Mixto tienen una transferencia para confirmar.' });
    }

    // 3. Se guarda (solo si no lo anularon justo en el medio)
    const { data, error } = await supabase
      .from('pedidos')
      .update({ transferencia_confirmada: true })
      .eq('id', id)
      .neq('id_estado', ESTADO_ANULADO)
      .select()
      .maybeSingle();
    if (error) return errorInterno(res, error);
    if (!data) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });

    res.json({ mensaje: 'Transferencia confirmada', pedido: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// pesosACentavos → pasa un monto en pesos a centavos (un número entero), para comparar sin errores de redondeo
// ENTRADA: un número o un texto con un número (ej: 137000 o '68500.5')
// SALIDA:  los centavos, redondeados (ej: 13700000 · 6850050). Si no es un número da NaN
// Ej: en JavaScript 0.1 + 0.2 da 0.30000000000000004; en centavos, 10 + 20 = 30 justo.
// La usa PUT /api/pedidos/:id/pago varias veces (por eso es una función aparte y no va adentro de la ruta).
// ─────────────────────────────────────────────────────────────────────────────
function pesosACentavos(monto) {
  return Math.round(Number(monto) * 100);                         // ej: 685.5 → 68550
}

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/pedidos/:id/pago → guarda el método de pago: Efectivo, Transferencia, Tarjeta Débito,
//                             Tarjeta Crédito o Mixto (Mixto = efectivo + transferencia, sin tarjeta)
// ENTRADA: el número de pedido en la dirección y { metodo_pago, monto_efectivo, monto_transferencia,
//          monto_tarjeta, pago_anticipado } en el body (los montos solo cuentan en el Mixto)
// SALIDA:  { mensaje: 'Método de pago actualizado', pedido } · 400 datos inválidos · 404 no existe
//          · 409 si está anulado, o (02/12) si ya se cobró · 500
// Ej: pedido #250 de $137.000 en Mixto con 68.500 + 68.500 → guarda los dos montos y 0 en tarjeta.
//     (02/12) #251 ya cobrado por Transferencia → 409 'Este pedido ya se cobró con Transferencia…'
//     Con 68.500 + 60.000 → 400 'La suma de los montos ($128500) debe ser igual al total del pedido ($137000).'
// Los montos se controlan contra el total de la BASE, nunca contra el que manda la pantalla. Siempre se
// escriben los tres montos (los que no corresponden en 0). pago_anticipado solo puede ser true con Efectivo.
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/pedidos/:id/pago', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const metodo_pago = req.body?.metodo_pago;                      // el método elegido
  const monto_efectivo = req.body?.monto_efectivo;                // en el Mixto: lo que se paga en efectivo
  const monto_transferencia = req.body?.monto_transferencia;      // en el Mixto: lo que se paga por transferencia
  const monto_tarjeta = req.body?.monto_tarjeta;                  // en el Mixto tiene que ser 0
  const pago_anticipado = req.body?.pago_anticipado;              // con Efectivo: si pagó antes

  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const id = Number(req.params.id);
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  // 2. El método, de la lista cerrada
  if (!METODOS_PAGO.includes(metodo_pago)) {
    return res.status(400).json({ error: 'Método de pago inválido. Debe ser Efectivo, Transferencia, Tarjeta Débito, Tarjeta Crédito o Mixto.' });
  }

  try {
    // 3. El pedido tiene que existir y no estar anulado. El total sale de la base.
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select('id, total, id_estado, metodo_pago, pagado, transferencia_confirmada')
      .eq('id', id)
      .maybeSingle();
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (pedido.id_estado === ESTADO_ANULADO) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });
    // (02/12) ¿ya se cobró? SÍ: la transferencia ya llegó (pagado, o la del Mixto confirmada) → el método no se cambia
    //         · NO: todavía no se cobró → se puede cambiar
    const yaCobrado = pedido.pagado === true || pedido.transferencia_confirmada === true;
    if (yaCobrado) {
      return res.status(409).json({
        error: `Este pedido ya se cobró con ${pedido.metodo_pago}: el método de pago no se puede cambiar. Si hace falta, anulá el pedido y cargalo de nuevo.`
      });
    }

    // 4. El Mixto: sin tarjeta, los dos montos mayores a 0 y que sumen justo el total (en centavos)
    const totalCent = pesosACentavos(pedido.total);               // el total de la base
    const esMixto = metodo_pago === 'Mixto';
    const efectivoMixto = pesosACentavos(monto_efectivo);         // lo escrito en efectivo
    const transferenciaMixto = pesosACentavos(monto_transferencia);  // lo escrito en transferencia
    const tarjetaEnMixto = esMixto && pesosACentavos(monto_tarjeta ?? 0) !== 0;  // ?? 0 = si no vino, 0
    if (tarjetaEnMixto) {
      return res.status(400).json({ error: 'El pago mixto solo puede combinar efectivo y transferencia (sin tarjeta).' });
    }
    const montosInvalidos = esMixto && (!Number.isFinite(efectivoMixto) || !Number.isFinite(transferenciaMixto) || efectivoMixto <= 0 || transferenciaMixto <= 0);
    if (montosInvalidos) {
      return res.status(400).json({ error: 'En el pago mixto, los montos en efectivo y en transferencia deben ser mayores a 0.' });
    }
    const sumaDistinta = esMixto && efectivoMixto + transferenciaMixto !== totalCent;
    if (sumaDistinta) {
      return res.status(400).json({
        error: `La suma de los montos ($${(efectivoMixto + transferenciaMixto) / 100}) debe ser igual al total del pedido ($${totalCent / 100}).`
      });
    }

    // 5. Cuánto va en cada forma de pago, según sea el método (una tabla en vez de if / else if)
    const CENTAVOS_POR_METODO = {
      'Efectivo':        { efectivo: totalCent,     transferencia: 0,                  tarjeta: 0 },
      'Transferencia':   { efectivo: 0,             transferencia: totalCent,          tarjeta: 0 },
      'Tarjeta Débito':  { efectivo: 0,             transferencia: 0,                  tarjeta: totalCent },
      'Tarjeta Crédito': { efectivo: 0,             transferencia: 0,                  tarjeta: totalCent },
      'Mixto':           { efectivo: efectivoMixto, transferencia: transferenciaMixto, tarjeta: 0 }
    };
    const centavos = CENTAVOS_POR_METODO[metodo_pago];            // ej: Transferencia de $137.000 → { 0, 13700000, 0 }

    // 6. Se guarda (solo si no lo anularon justo en el medio)
    const { data, error } = await supabase
      .from('pedidos')
      .update({
        metodo_pago:         metodo_pago,
        monto_efectivo:      centavos.efectivo / 100,
        monto_transferencia: centavos.transferencia / 100,
        monto_tarjeta:       centavos.tarjeta / 100,
        pago_anticipado:     metodo_pago === 'Efectivo' && pago_anticipado === true  // true solo con Efectivo
      })
      .eq('id', id)
      .neq('id_estado', ESTADO_ANULADO)
      .select()
      .maybeSingle();

    // 23514 = violación de un CHECK: la base todavía no acepta este valor de metodo_pago
    const metodoNoAceptado = Boolean(error) && error.code === '23514';
    if (metodoNoAceptado) {
      return res.status(400).json({
        error: `La base de datos no acepta el método "${metodo_pago}". Hay que actualizar la restricción (CHECK) de metodo_pago en la tabla pedidos.`
      });
    }
    if (error) return errorInterno(res, error);                   // otro error de la base: 500
    if (!data) return res.status(409).json({ error: 'Un pedido anulado no se puede cobrar' });  // lo anularon justo

    res.json({ mensaje: 'Método de pago actualizado', pedido: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// (02/12) PUT /api/pedidos/:id/datos → "Editar pedido" (Consultar Pedidos): cambia los datos del cliente y la entrega.
//          Los platos, el total, el estado y el usuario NO se tocan (para cambiar platos, se anula y se carga de nuevo).
//          El pago se sigue guardando con PUT /api/pedidos/:id/pago.
//          (Va acá en server.js hasta que pedidos se mude al MVC.)
// ENTRADA: el número de pedido en la dirección y en el body { cliente_nombre, cliente_telefono, cliente_email,
//          tipo_entrega, cliente_direccion, observaciones, fecha_entrega }
// SALIDA:  200 { mensaje: 'Datos del pedido actualizados', pedido } · 400 datos inválidos · 404 no existe
//          · 409 anulado o entregado, o la fecha cambió y ya no está Registrado · 500
// Ej: #250 Registrado, fecha 2026-12-05 → 200 · #251 En Preparación con otra fecha → 409 'La fecha solo se puede
//     cambiar mientras el pedido está Registrado…' · sin nombre → 400 'Falta el nombre'
// La fecha nueva sigue las reglas de siempre (fechas.js): de martes a sábado y no antes de la primera posible
// si se pidiera ahora (día de producción y corte de las 18).
// ─────────────────────────────────────────────────────────────────────────────
const ESTADO_REGISTRADO = 1;
const ESTADO_ENTREGADO = 4;
app.put('/api/pedidos/:id/datos', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  // 1. LEER: el número de la dirección y los datos del body (el usuario no se toca)
  const id = Number(req.params.id);
  const datos = req.body || {};
  const esDelivery = datos.tipo_entrega === 'Delivery';

  // 2. REVISAR
  // 2a. ¿el número no es un entero válido? SÍ: "abc" · NO: 250
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) {
    return res.status(400).json({ error: 'ID de pedido inválido' });
  }
  // 2b. ¿el tipo de entrega no es de la lista? SÍ: "Moto" · NO: "Delivery"
  if (!TIPOS_ENTREGA.includes(datos.tipo_entrega)) {
    return res.status(400).json({ error: 'Tipo de entrega inválido' });
  }
  // 2c. Los textos: [campo, nombre, largo máximo, obligatorio]. El primer problema corta.
  const TEXTOS = [
    ['cliente_nombre',    'El nombre',        100, true],
    ['cliente_telefono',  'El teléfono',       30, true],
    ['cliente_direccion', 'La dirección',     200, esDelivery],   // obligatoria solo con Delivery
    ['cliente_email',     'El email',         100, false],
    ['observaciones',     'Las notas',        500, false]
  ];
  let problemaTexto = '';
  TEXTOS.forEach(([campo, nombre, maximo, obligatorio]) => {
    const valor = datos[campo];
    const noEsTexto = valor !== undefined && valor !== null && typeof valor !== 'string';
    const texto = typeof valor === 'string' ? valor.trim() : '';
    const falta = obligatorio && texto === '';
    const muyLargo = texto.length > maximo;
    // ¿ya hubo un problema? SÍ: no se pisa el primero · NO: se revisa este campo
    if (problemaTexto) {
      return;                                                     // (return = este no se revisa: sigue el próximo)
    }
    // ¿no es texto? SÍ: un número en el nombre · NO: "Luquitas"
    if (noEsTexto) {
      problemaTexto = `${nombre} no es válido`;
      return;
    }
    // ¿falta y es obligatorio? SÍ: nombre vacío · NO: "Luquitas". Ej: "Falta el nombre" · "Falta la dirección"
    if (falta) {
      problemaTexto = `Falta ${nombre.toLowerCase()}`;
      return;
    }
    // ¿es más largo de lo permitido? SÍ: un nombre de 150 letras · NO: "Luquitas"
    if (muyLargo) {
      problemaTexto = `${nombre} admite hasta ${maximo} caracteres`;
    }
  });
  if (problemaTexto) {
    return res.status(400).json({ error: problemaTexto });
  }
  // 2d. ¿la fecha no es una fecha de verdad? SÍ: "2026-02-30" · NO: "2026-12-05"
  if (!leerFechaPara(datos.fecha_entrega)) {
    return res.status(400).json({ error: 'La fecha de entrega es obligatoria (formato AAAA-MM-DD)' });
  }

  try {
    // 3a. PEDIR: el pedido como está hoy (estado y fecha)
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select('id, id_estado, fecha_entrega')
      .eq('id', id)
      .maybeSingle();

    // 4a. RESPONDER si no se puede editar
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    const noSeEdita = pedido.id_estado === ESTADO_ANULADO || pedido.id_estado === ESTADO_ENTREGADO;
    // ¿está anulado o entregado? SÍ: #240 entregado ayer · NO: #250 Registrado
    if (noSeEdita) {
      return res.status(409).json({ error: 'Un pedido anulado o entregado no se puede editar' });
    }
    // La fecha: solo si cambió, y entonces el pedido tiene que estar Registrado y cumplir las reglas de hoy
    const cambioLaFecha = datos.fecha_entrega !== pedido.fecha_entrega;
    const fechaBloqueada = cambioLaFecha && (pedido.id_estado || ESTADO_REGISTRADO) !== ESTADO_REGISTRADO;
    // ¿cambió la fecha y ya pasó a producción? SÍ: #251 En Preparación · NO: Registrado, o la fecha es la misma
    if (fechaBloqueada) {
      return res.status(409).json({ error: 'La fecha solo se puede cambiar mientras el pedido está Registrado (ya pasó a producción)' });
    }
    const noEsDiaDeEntrega = cambioLaFecha && !fechas.esDiaHabil(fechas.parseFechaLocal(datos.fecha_entrega));
    // ¿la fecha nueva es domingo, lunes o feriado? SÍ: lunes 07/12 · NO: martes 08/12
    if (noEsDiaDeEntrega) {
      return res.status(400).json({ error: 'Ese día no entregamos: las entregas son de martes a sábado (sin feriados)' });
    }
    const primera = fechas.fechaLocalISO(fechas.primeraFechaEntrega(false).fecha);
    const antesDeTiempo = cambioLaFecha && datos.fecha_entrega < primera;
    // ¿la fecha nueva es antes de la primera posible? SÍ: hoy miércoles para el jueves · NO: para el viernes
    if (antesDeTiempo) {
      return res.status(400).json({ error: 'La primera fecha de entrega disponible es el ' + fechas.fechaDDMMAAAA(fechas.parseFechaLocal(primera)) });
    }

    // 3b. PEDIR: se guardan los datos (sin dirección si retira), solo si no lo anularon justo en el medio
    const textoDe = campo => (typeof datos[campo] === 'string' ? datos[campo].trim() : '');
    let direccion = '';
    // ¿es Delivery? SÍ: se guarda la dirección · NO: retira en el local, sin dirección
    if (esDelivery) {
      direccion = textoDe('cliente_direccion');
    }
    const { data, error } = await supabase
      .from('pedidos')
      .update({
        cliente_nombre:    textoDe('cliente_nombre'),
        cliente_telefono:  textoDe('cliente_telefono'),
        cliente_email:     textoDe('cliente_email'),
        tipo_entrega:      datos.tipo_entrega,
        cliente_direccion: direccion,
        observaciones:     textoDe('observaciones'),
        fecha_entrega:     datos.fecha_entrega
      })
      .eq('id', id)
      .neq('id_estado', ESTADO_ANULADO)
      .select()
      .maybeSingle();

    // 4b. RESPONDER
    if (error) return errorInterno(res, error);
    if (!data) return res.status(409).json({ error: 'Un pedido anulado o entregado no se puede editar' });  // lo anularon justo
    res.json({ mensaje: 'Datos del pedido actualizados', pedido: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// cambiarEstadoPedido → cambia el estado de un pedido, con lo que pide cada estado
// ENTRADA: pedidoId, nuevoEstado (1, 2, 6, 3 o 4), idUsuario (quién lo cambia: sale del token) y, opcional,
//          aunqueFaltenInsumos (24/10): true = al pasar a 2 no se revisan los insumos (la persona ya lo confirmó)
// SALIDA:  { status: 200, pedido } (el pedido como quedó) · { status: 409, error } si falta un insumo o el
//          pedido está anulado · { status: 500, error } si falló la base
// Ej: pedido #251 (8 fideos de heladera + 2 "sin sal") a 2 → se revisan 600 g de harina y 4 huevos (no se descuentan);
//     (05/11) a 6 "Por armar" → se descuentan (descontar_insumos_pedido), una sola vez.
//     pedido #250 todo de heladera de 1 a 6 → no hay nada que descontar (la base responde "0 insumos").
// La usan PUT /api/pedidos/:pedidoId/estado (admin) y (05/11) PUT /api/pedidos/:id/listo-cocinero.
// (05/11) El 3 lo pone el Armado (POST /api/pedidos/:id/armado): por acá solo llega al deshacer un Entregado (de 4 a 3).
// ─────────────────────────────────────────────────────────────────────────────
async function cambiarEstadoPedido(pedidoId, nuevoEstado, idUsuario, aunqueFaltenInsumos) {
  // 1. A 2 (En Preparación): ¿alcanzan los insumos de lo que cocina la cocina? Solo lee.
  //    Con aunqueFaltenInsumos no se revisa: se pueden comprar después. Al pasar a 6 la base los vuelve a controlar
  //    al descontarlos. "condición ? await … : null" = solo se consulta si hace falta.
  const revisarInsumos = nuevoEstado === 2 && aunqueFaltenInsumos !== true;
  const errorInsumos = revisarInsumos ? await verificarStockPedido(pedidoId) : null;
  if (errorInsumos) return errorInsumos;                          // ya viene armado: { status: 409 o 500, error }

  // 2. A 6 (Por armar: la cocina terminó), 3 o 4: se descuentan los insumos, una sola vez por pedido (lo controla
  //    la base: si ya se descontaron, no hace nada). (05/11) Antes era solo a 3 o 4.
  const descuentaInsumos = nuevoEstado === ESTADO_POR_ARMAR || nuevoEstado === 3 || nuevoEstado === 4;
  //    (03/12) Si un insumo no alcanza, se descuenta igual (queda en negativo) y vuelve en avisos.
  let avisosInsumos = [];
  if (descuentaInsumos) { // ¿hay que descontar? SÍ: pasa a 6, 3 o 4 · NO: pasa a 1 o 2
    const descuento = await descontarStockPedido(pedidoId, idUsuario);
    if (descuento.status) {
      return descuento;                                           // ya viene armado: { status: 409 o 500, error }
    }
    avisosInsumos = descuento.avisos;
  }

  // 3. Cambia el estado SOLO si el pedido no está anulado (.neq = "distinto de"). Las rutas ya lo
  //    controlan antes; esto es por si alguien lo anula justo en el medio: así no "revive".
  //    maybeSingle: si no cambió ninguna fila, data viene vacío (con .single() sería un error 500).
  const { data, error } = await supabase
    .from('pedidos')
    .update({ id_estado: nuevoEstado })
    .eq('id', pedidoId)
    .neq('id_estado', ESTADO_ANULADO)
    .select()
    .maybeSingle();
  if (error) return { status: 500, error: mensajeInterno(error) };
  if (!data) return { status: 409, error: 'Un pedido anulado no cambia de estado' };  // no cambió nada: está anulado

  // 4. Solo a 3: todos los platos quedan listos (la cocina deja de verlos). Si es otro estado, ya está.
  if (nuevoEstado !== 3) return { status: 200, pedido: data, avisos: avisosInsumos };
  const { error: errListo } = await supabase
    .from('pedido_detalles')
    .update({ listo: true })
    .eq('id_pedido', pedidoId);
  // El estado ya cambió, que es lo importante: el pedido sale de cocina igual. Solo se registra.
  if (errListo) console.error('[ESTADO] no se pudieron marcar los platos como listos:', errListo);
  return { status: 200, pedido: data, avisos: avisosInsumos };    // el pedido como quedó (y los insumos que quedaron en negativo)
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/pedidos/:id/verificar-stock → ¿alcanzan los insumos para preparar el pedido? Solo lee.
// ENTRADA: el número de pedido en la dirección
// SALIDA:  { ok: true } · { ok: false, error } si falta un insumo · 400 número inválido · 404 no existe · 500
// Ej: pedido con 2 fideos "sin sal" y Huevo en −35 → { ok: false, error: 'Faltan 39 u de Huevo para las viandas personalizadas' }
// La usa Consultar Pedidos al pasar a "En Preparación" un pedido con personalizados (24/10): si faltan, pregunta
// "¿Pasarlo igual?" (no bloquea: los insumos se pueden comprar).
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/pedidos/:id/verificar-stock', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const id = Number(req.params.id);
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  try {
    // 2. Tiene que existir
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

    // 3. ¿Alcanzan los insumos?
    const errorStock = await verificarStockPedido(id);
    if (!errorStock) return res.json({ ok: true });               // alcanza
    if (errorStock.status === 500) return res.status(500).json({ error: errorStock.error });  // falló algo interno (ya está en el log)
    res.json({ ok: false, error: errorStock.error });             // falta un insumo: la grilla muestra el aviso
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/pedidos/:pedidoId/estado → cambia el estado de un pedido (grilla de Consultar Pedidos y Envíos)
// ENTRADA: el número de pedido en la dirección y { estado_id } en el body: 1, 2, 6, 3 o 4 (el 5 va por "Anular";
//          (05/11) el 3 lo pone el Armado: acá solo vale para deshacer un Entregado, de 4 a 3).
//          Opcional (24/10): aunque_falten_insumos: true → al pasar a 2 no se frena si faltan insumos (la persona
//          ya vio el aviso y lo confirmó en Consultar Pedidos). Solo vale el true y solo para el 2.
// SALIDA:  { mensaje: 'Estado actualizado', pedido, todo_de_heladera } (con el estado que quedó guardado)
//          · 400 datos inválidos, el 3 sin venir de Entregado, o (24/10) un plato personalizado sin hacer al pasar a 6 o 4
//          · 403 cancelar sin PIN o repartidor que no marca Entregado · 404 no existe
//          · 409 anulado, armado que vuelve atrás, fuera de orden (6 solo desde 2, 4 solo desde 3) o falta un insumo · 500
// (05/11) El orden es siempre 1 → 2 → 6 Por armar → 3 Listo para entregar → 4. Para atrás: un pedido SIN armar, como
// siempre (ej: 2 → 1); uno ya armado, solo de Entregado a Listo.
// Ej: pedido #250 con 10 fideos (todo de heladera) de 1 a 2 → pasa directo a 6 "Por armar" (en una sola escritura):
//     { pedido: { id: 250, id_estado: 6, … }, todo_de_heladera: true }
//     pedido #251 con 8 fideos + 2 "sin sal" de 1 a 2 → queda en 2 (si alcanzan los insumos, o con aunque_falten_insumos)
//     pedido #251 en 2 a 6 a mano con el "sin sal" sin hacer → 400 "La vianda personalizada todavía no está hecha…"
//     pedido #251 en 2 a 6 a mano con el "sin sal" ya hecho → 200, descuenta sus insumos y queda "Por armar"
//     pedido #81 en 6 a 4 → 409 "Primero hay que armarlo…" · #81 en 6 a 3 → 400 "Listo para entregar lo pone el Armado…"
//     pedido #81 armado, de 4 a 3 → 200 (deshace el Entregado) · #81 armado, de 3 a 2 → 409 "Un pedido ya armado no vuelve atrás…"
// Un pedido anulado no cambia más de estado: sus viandas ya volvieron a la heladera.
// ─────────────────────────────────────────────────────────────────────────────
const MENSAJE_PERSONALIZADO_SIN_HACER = 'La vianda personalizada todavía no está hecha. La tiene que marcar la cocina como lista.';

// (05/11) Los estados que piden venir de uno en especial (para que se respete el orden) y qué se dice si no.
// Ej: a 6 "Por armar" solo desde 2 · a 4 "Entregado" solo desde 3 (ya armado). Los demás no piden nada.
const ESTADO_ANTERIOR_OBLIGATORIO = {
  6: 2,     // Por armar ← En Preparación
  4: 3      // Entregado ← Listo para entregar
};
const MENSAJE_FUERA_DE_ORDEN = {
  6: 'Solo un pedido En preparación puede pasar a Por armar',
  4: 'Primero hay que armarlo: Entregado va después de Listo para entregar'
};

app.put('/api/pedidos/:pedidoId/estado', requireAuth, requireRol(6, 5, 1, 3), async (req, res) => {
  const pedidoId = Number(req.params.pedidoId);                   // el pedido, de la dirección
  const nuevoEstado = Number(req.body?.estado_id);                // el estado nuevo, del body
  // ¿La persona confirmó pasarlo a 2 aunque falten insumos? Solo cuenta si mandó exactamente true y si pasa a 2
  const aunqueFaltenInsumos = req.body?.aunque_falten_insumos === true && nuevoEstado === 2;

  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const idInvalido = !Number.isInteger(pedidoId) || pedidoId <= 0 || pedidoId > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  // 2. Cancelar (5) solo se puede por POST /anular, que pide el PIN
  if (nuevoEstado === ESTADO_ANULADO) {
    return res.status(403).json({ error: 'Para cancelar un pedido usá "Anular", que pide el PIN de autorización' });
  }

  // 3. El estado nuevo tiene que ser 1, 2, 6, 3 o 4 (includes = "está en la lista". Ej: [1, 2, 6, 3, 4].includes(7) → false)
  if (![1, 2, ESTADO_POR_ARMAR, 3, 4].includes(nuevoEstado)) return res.status(400).json({ error: 'Estado inválido' });

  // 4. El repartidor (rol 3) solo puede marcar un pedido como Entregado (4)
  const repartidorNoEntrega = req.usuario.rol === 3 && nuevoEstado !== 4;
  if (repartidorNoEntrega) return res.status(403).json({ error: 'El repartidor solo puede marcar un pedido como Entregado' });

  try {
    // 5. El pedido tiene que existir (maybeSingle: si no existe, data viene vacío; con .single() sería un 500)
    const { data: pedidoActual, error: errLectura } = await supabase
      .from('pedidos')
      .select('id, id_estado, armado_en')
      .eq('id', pedidoId)
      .maybeSingle();
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedidoActual) return res.status(404).json({ error: 'Pedido no encontrado' });

    // 6. Un pedido anulado no cambia más de estado. Se corta ANTES de revisar o descontar insumos.
    if (pedidoActual.id_estado === ESTADO_ANULADO) return res.status(409).json({ error: 'Un pedido anulado no cambia de estado' });

    // 6-1. (05/11) "Listo para entregar" (3) lo pone el Armado: así el pedido siempre pasa por la bandeja.
    //      La única excepción: deshacer un Entregado puesto por error (de 4 a 3).
    const a3SinVenirDeEntregado = nuevoEstado === 3 && pedidoActual.id_estado !== 4;
    // ¿pidió el 3 sin venir de Entregado? SÍ: de 6 a 3, o de 2 a 3 · NO: de 4 a 3 (deshacer), o pidió otro estado
    if (a3SinVenirDeEntregado) {
      return res.status(400).json({ error: 'Listo para entregar lo pone el Armado: armá el pedido en "Armado de pedidos"' });
    }

    // 6-2. (05/11) Un pedido ya armado no vuelve a 1, 2 ni 6: la marca de armado quedaría puesta, el Armado respondería
    //      "ya estaba armado" y el pedido quedaría trabado. Lo único para atrás es de Entregado a Listo (el paso 6-1).
    const armadoVuelveAtras = Boolean(pedidoActual.armado_en) && nuevoEstado !== 3 && nuevoEstado !== 4;
    // ¿está armado y lo quieren pasar a 1, 2 o 6? SÍ: #81 armado, de 3 a 2 · NO: #81 armado, de 3 a 4 o de 4 a 3
    if (armadoVuelveAtras) {
      return res.status(409).json({ error: 'Un pedido ya armado no vuelve atrás. Solo se puede deshacer un Entregado: de Entregado a Listo para entregar' });
    }

    // 6a. (05/11) El orden: a 6 solo desde 2, y a 4 solo desde 3 (ESTADO_ANTERIOR_OBLIGATORIO). Para atrás no pide nada.
    //     Ej: #81 en 6 a 4 → no (primero se arma) · #81 en 3 a 4 → sí · #81 sin armar, en 6 a 2 → sí (vuelve atrás)
    const estadoAnteriorObligatorio = ESTADO_ANTERIOR_OBLIGATORIO[nuevoEstado];      // 2, 3 o undefined (no pide nada)
    const fueraDeOrden = estadoAnteriorObligatorio !== undefined && pedidoActual.id_estado !== estadoAnteriorObligatorio;
    // ¿se saltea un paso? SÍ: de 1 a 6, o de 6 a 4 · NO: de 2 a 6, de 3 a 4, o volver atrás
    if (fueraDeOrden) {
      return res.status(409).json({ error: MENSAJE_FUERA_DE_ORDEN[nuevoEstado] });
    }

    // 6b. (24/10) A 6 o 4 NO, si tiene un plato personalizado sin hacer (listo = false). (05/11) El camino normal a 6
    //     es el "✓ Cocinado" de la cocina; el administrador también puede ponerlo acá (para destrabar un pedido),
    //     pero no con un personalizado sin hacer. Solo lee, ANTES de cambiar nada.
    //     limit(1): con encontrar uno alcanza. "condición ? await … : …" = solo se consulta si pasa a 6 o 4.
    const pasaA6o4 = nuevoEstado === ESTADO_POR_ARMAR || nuevoEstado === 4;
    const consultaSinHacer = pasaA6o4
      ? await supabase.from('pedido_detalles').select('id').eq('id_pedido', pedidoId).eq('personalizado', true).eq('listo', false).limit(1)
      : { data: [], error: null };
    if (consultaSinHacer.error) return errorInterno(res, consultaSinHacer.error);
    const hayPersonalizadoSinHacer = (consultaSinHacer.data || []).length > 0;
    if (hayPersonalizadoSinHacer) return res.status(400).json({ error: MENSAJE_PERSONALIZADO_SIN_HACER });

    // 7. Nada para cocinar (paso H5): al pasar de 1 a 2, ¿TODOS sus platos salen de la heladera?
    //    (05/11) Entonces pasa directo a 6 "Por armar" (la cocina no tiene nada que hacer) y la respuesta lo avisa con
    //    todo_de_heladera: true. Las viandas ya se apartaron al CREAR el pedido (cantidad_de_heladera): acá no se vuelve
    //    a mirar la heladera, porque se contarían dos veces.
    //    Los platos se piden solo si pasa de 1 a 2 ("condición ? await … : …" = solo se consulta si hace falta).
    const de1a2 = pedidoActual.id_estado === 1 && nuevoEstado === 2;
    const consultaPlatos = de1a2
      ? await supabase.from('pedido_detalles').select('cantidad, cantidad_de_heladera').eq('id_pedido', pedidoId)
      : { data: [], error: null };
    if (consultaPlatos.error) return errorInterno(res, consultaPlatos.error);
    const detalles = consultaPlatos.data || [];                   // los platos del pedido (vacía si no pasa de 1 a 2)

    // Cuántas viandas cocina la cocina: cantidad − cantidad_de_heladera (vacío cuenta como 0),
    // la misma cuenta que verificarStockPedido. Ej: 8 fideos de heladera + 2 "sin sal" → 0 + 2 = 2.
    let viandasACocinar = 0;
    detalles.forEach(detalle => {                                 // por cada plato...
      const aCocinar = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera ?? 0);  // ...lo que cocina la cocina
      if (aCocinar > 0) viandasACocinar = viandasACocinar + aCocinar;                           // ...se suma
    });

    // Todo de heladera: tiene platos y la cocina no tiene nada que hacer (un pedido sin platos no cuenta)
    const todoDeHeladera = de1a2 && detalles.length > 0 && viandasACocinar === 0;

    // 8. El estado que se guarda: el elegido o, (05/11) si es todo de heladera, directo el 6 "Por armar".
    //    Es UNA sola escritura (de 1 a 6): la base no guarda un historial de estados, así que pasar por el 2 no deja
    //    rastro, y así el pedido no puede quedar a mitad de camino.
    let estadoAGuardar = nuevoEstado;
    // ¿todo sale de la heladera? SÍ: 8 fideos (había 63) de 1 a 2 → 6 · NO: tiene 2 "sin sal" → queda en 2
    if (todoDeHeladera) {
      estadoAGuardar = ESTADO_POR_ARMAR;
    }

    // 9. Se cambia el estado (con los insumos que correspondan). El usuario sale del token.
    //    aunqueFaltenInsumos (24/10): si la persona lo confirmó, al pasar a 2 no se frena por los insumos.
    const resultado = await cambiarEstadoPedido(pedidoId, estadoAGuardar, req.usuario.id, aunqueFaltenInsumos);
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });

    // (05/11) todo_de_heladera: true = pasó directo a "Por armar" (Consultar Pedidos lo avisa)
    // (03/12) avisos: los insumos que quedaron en negativo al pasar a Por armar (Consultar Pedidos los muestra)
    res.json({ mensaje: 'Estado actualizado', pedido: resultado.pedido, todo_de_heladera: todoDeHeladera, avisos: resultado.avisos });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/pedidos/:id/listo-cocinero → "✓ Cocinado" de UN plato (03/12: antes marcaba todos los platos del cocinero de golpe)
// ENTRADA: el pedido en la dirección y { id_detalle } en el body (el renglón del plato). El cocinero sale del token.
// SALIDA:  · faltan otros platos → 200 { completo: false, platos_pendientes: 3, mensaje }
//          · era el último → se descuentan los insumos de TODO el pedido (una sola vez) y pasa a 6 "Por armar":
//            200 { completo: true, mensaje, avisos: [{ nombre: 'Carne', falta: 700, unidad: 'g', … }] }
//            avisos = los insumos que quedaron en NEGATIVO (sql/insumos_pedido_negativo.sql): pasa igual y se avisa
//          · 400 datos inválidos · 403 el plato no es suyo · 404 no existe o no es de este pedido
//          · 409 el pedido ya no está En Preparación, el plato ya estaba cocinado, o no se pudieron descontar los
//            insumos (con la función vieja de la base: "Stock insuficiente…"; en ese caso el plato NO se marca) · 500
// Ej: pedido #260 con 100 platos personalizados → cada "✓ Cocinado" marca su plato; el último pasa el pedido a 6.
// "Sus platos": los que le tocan y los que no tienen a nadie (platoVisibleParaCocinero, la regla de "Para stock").
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/pedidos/:id/listo-cocinero', requireAuth, requireRol(2, 6, 5, 1), async (req, res) => {
  // 1. LEER: el pedido de la dirección, el plato del body y el cocinero del token (nunca del body)
  const id = Number(req.params.id);
  const idDetalle = Number(req.body?.id_detalle);
  const cocineroId = req.usuario.id;

  // 2. REVISAR
  // ¿el pedido no es un entero válido? SÍ: "12abc" · NO: 260
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) {
    return res.status(400).json({ error: 'ID de pedido inválido' });
  }
  // ¿el plato no es un entero válido? SÍ: no vino · NO: 1534
  const detalleInvalido = !Number.isInteger(idDetalle) || idDetalle <= 0 || idDetalle > ENTERO_MAXIMO_BASE;
  if (detalleInvalido) {
    return res.status(400).json({ error: 'Falta el plato que se cocinó' });
  }

  try {
    // 3a. PEDIR: el pedido con sus platos (si están listos y de quién son)
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select(`
        id,
        id_estado,
        pedido_detalles (
          id,
          listo,
          productos ( id_cocinero, planes ( id_cocinero, id_cocinero_suplente ) )
        )
      `)
      .eq('id', id)
      .maybeSingle();

    // 4a. RESPONDER si no se puede
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    // ¿ya no está En Preparación? SÍ: lo pasaron a Por armar o lo anularon · NO: sigue en 2
    if (pedido.id_estado !== 2) {
      return res.status(409).json({ error: 'El pedido ya no está En Preparación' });
    }
    const detalles = pedido.pedido_detalles || [];
    const plato = detalles.find(detalle => detalle.id === idDetalle);   // find = el plato (o undefined)
    // ¿el plato no es de este pedido? SÍ: un número de otro pedido · NO: es de este
    if (!plato) {
      return res.status(404).json({ error: 'Ese plato no es de este pedido' });
    }
    const esSuyo = Boolean(plato.productos) && platoVisibleParaCocinero(plato.productos, cocineroId);
    // ¿el plato es de otro cocinero? SÍ: lo cocina Juan y tocó Marta · NO: es suyo o no tiene a nadie
    if (!esSuyo) {
      return res.status(403).json({ error: 'Ese plato no es tuyo' });
    }
    // ¿ya estaba cocinado? SÍ: lo tocaron dos veces · NO: todavía no
    if (plato.listo) {
      return res.status(409).json({ error: 'Ese plato ya estaba cocinado' });
    }

    // 07/12: ANTES de marcar el plato, ¿alcanzan los insumos de TODO lo que cocina la cocina en este pedido?
    //        Si no alcanzan, el plato NO se marca y el pedido no avanza hasta que se cargue la compra.
    //        Ej: 3 D5 "sin sal" (180 g de pollo c/u = 540 g) y hay 200 g → 409 "Faltan 340 g de Pollo…"
    const faltan = await verificarStockPedido(id);
    // ¿falló la base? SÍ: se cortó Supabase · NO: respondió
    if (faltan && faltan.status === 500) {
      return res.status(500).json({ error: faltan.error });
    }
    // ¿falta algún insumo? SÍ: hay 200 g de pollo y hacen falta 540 g · NO: alcanza todo
    if (faltan) {
      return res.status(409).json({
        error: faltan.error + '. No vas a poder pasar este pedido hasta que recargues el stock (cargá la compra y volvé a tocar ✓ Cocinado).'
      });
    }

    // Los OTROS platos del pedido que todavía no están cocinados (de cualquier cocinero)
    const otrosSinCocinar = detalles.filter(detalle => detalle.id !== idDetalle && !detalle.listo).length;

    // 3b/4b. Si quedan otros: se marca SOLO este plato y listo
    if (otrosSinCocinar > 0) {
      const { error: errListo } = await supabase
        .from('pedido_detalles')
        .update({ listo: true })
        .eq('id', idDetalle)
        .eq('id_pedido', id);
      if (errListo) return errorInterno(res, errListo);
      return res.json({
        completo: false,
        platos_pendientes: otrosSinCocinar,
        mensaje: 'Plato cocinado. Faltan ' + otrosSinCocinar + ' platos de este pedido.'
      });
    }

    // 3c. Era el ÚLTIMO: primero se descuentan los insumos de todo el pedido (una sola vez). Ya se revisó arriba que
    //     alcanzan. Si falla, el plato NO se marca: se puede reintentar.
    const descuento = await descontarStockPedido(id, cocineroId);
    // ¿no se pudieron descontar? SÍ: la función vieja de la base ("Stock insuficiente…") o se cortó · NO: se descontaron
    if (descuento.status) {
      return res.status(descuento.status).json({ error: descuento.error });
    }

    // 3d. Se marca el plato
    const { error: errListo } = await supabase
      .from('pedido_detalles')
      .update({ listo: true })
      .eq('id', idDetalle)
      .eq('id_pedido', id);
    if (errListo) return errorInterno(res, errListo);

    // 3e. Pasa a 6 "Por armar", SOLO si sigue en 2: si justo lo anularon o lo cambiaron, no lo "revive".
    const { data: pasado, error: errEstado } = await supabase
      .from('pedidos')
      .update({ id_estado: ESTADO_POR_ARMAR })
      .eq('id', id)
      .eq('id_estado', 2)                                         // solo si sigue En Preparación
      .select('id, id_estado')
      .maybeSingle();

    // 4e. RESPONDER
    if (errEstado) return errorInterno(res, errEstado);
    // ¿no cambió nada? SÍ: lo anularon (o lo pasaron a otro estado) mientras tanto · NO: quedó "Por armar"
    if (!pasado) {
      return res.status(409).json({ error: 'El pedido cambió mientras tanto: ya no está En Preparación' });
    }
    res.json({
      completo: true,
      mensaje: 'Pedido completo: pasa a Por armar.',
      avisos: descuento.avisos                                    // los insumos que quedaron en negativo ([] si alcanzó)
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pedidos/:id/anular → anula un pedido (DEVOLVER: el botón "Anular" de Consultar Pedidos, con PIN)
// ENTRADA: el número de pedido en la dirección y { pin } en el body. El usuario que anula sale del token.
// SALIDA:  { mensaje, viandas_devueltas } · 400 número inválido · 403 PIN incorrecto · 409 no existe o ya
//          está anulado · 429 demasiados intentos fallidos (limiteAnular) · 500
// Ej: pedido #250 en 2 con 10 fideos de heladera → { mensaje: 'Pedido anulado. Volvieron 10 viandas a la heladera.',
//     viandas_devueltas: 10 } y fideos 61 → 71. Otra vez → 409 'El pedido ya está anulado'.
// El pedido no se borra: pasa a 5 (Cancelado) con anular_pedido_con_devolucion (sql/heladera.sql), que en 1, 2 o 3
// devuelve a la heladera las viandas que sacó; en 4 (entregado) no devuelve nada.
// El PIN es el de .env (ADMIN_PIN) y se controla acá, nunca en la pantalla.
// Paso H9: misma entrada, misma salida y mismos mensajes; solo se ordenó con pasos y comentarios.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/pedidos/:id/anular', limiteAnular, requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const id = Number(req.params.id);                               // el pedido, de la dirección
  const pin = String(req.body?.pin ?? '');                        // el PIN escrito (vacío si no vino)

  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  // 2. El PIN del servidor tiene que estar configurado
  const adminPin = process.env.ADMIN_PIN;                         // el PIN de verdad, del .env (nunca se manda a la pantalla)
  if (!adminPin) {
    console.error('[ANULAR pedido] falta ADMIN_PIN en el .env');
    return res.status(500).json({ error: 'El PIN de autorización no está configurado en el servidor' });
  }

  // 3. El PIN escrito tiene que ser igual. Se compara "en tiempo constante" (timingSafeEqual): tarda lo
  //    mismo acierte o no, así nadie puede adivinarlo midiendo cuánto tarda la respuesta.
  const escrito = Buffer.from(pin);                               // el PIN escrito, como bytes
  const verdadero = Buffer.from(adminPin);                        // el PIN de verdad, como bytes
  const pinIncorrecto = escrito.length !== verdadero.length || !crypto.timingSafeEqual(escrito, verdadero);  // (si el largo es distinto, ni se compara)
  if (pinIncorrecto) return res.status(403).json({ error: 'PIN incorrecto' });

  try {
    // 4. La base anula y devuelve las viandas, todo junto o nada
    const { data, error } = await supabase.rpc('anular_pedido_con_devolucion', {
      p_id_pedido:  id,                                           // el pedido
      p_id_usuario: req.usuario.id                                // quién anula (del token)
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // ok: false = no se hizo nada (no existe o ya estaba anulado). El mensaje es el de la base (o uno por si no vino).
    if (!data || !data.ok) return res.status(409).json({ error: data?.error || 'No se pudo anular el pedido' });

    // 5. El mensaje dice cuántas viandas volvieron (0 si estaba entregado o no había sacado de la heladera)
    const devueltas = data.viandas_devueltas;                     // ej: 10
    const conViandas = devueltas === 1 ? 'Pedido anulado. Volvió 1 vianda a la heladera.' : `Pedido anulado. Volvieron ${devueltas} viandas a la heladera.`;
    const mensaje = devueltas >= 1 ? conViandas : 'Pedido anulado correctamente';

    res.json({ mensaje: mensaje, viandas_devueltas: devueltas });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API COCINEROS / ASIGNACIÓN A PLANES
   ====================================================== */

app.get('/api/cocineros', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data, error } = await supabase
    .from('usuarios')
    .select('id, nombre, apellido')
    .eq('id_rol', 2)
    .order('nombre', { ascending: true });

  if (error) return errorInterno(res, error);
  res.json(data || []);
});

app.get('/api/planes/cocineros', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data: planes, error: errorPlanes } = await supabase
    .from('planes')
    .select('id, nombre, activo, id_cocinero, id_cocinero_suplente')
    .order('nombre', { ascending: true });

  if (errorPlanes) return errorInterno(res, errorPlanes);

  const { data: usuarios } = await supabase
    .from('usuarios')
    .select('id, nombre, apellido');

  const mapaUsuarios = {};
  (usuarios || []).forEach(u => { mapaUsuarios[u.id] = u; });

  const resultado = (planes || []).map(p => ({
    ...p,
    cocinero_principal: p.id_cocinero ? (mapaUsuarios[p.id_cocinero] || null) : null,
    cocinero_suplente:  p.id_cocinero_suplente ? (mapaUsuarios[p.id_cocinero_suplente] || null) : null,
  }));

  res.json(resultado);
});

app.put('/api/planes/:id/cocinero', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id } = req.params;
  const { id_cocinero, id_cocinero_suplente } = req.body;

  const { data, error } = await supabase
    .from('planes')
    .update({
      id_cocinero: id_cocinero || null,
      id_cocinero_suplente: id_cocinero_suplente || null,
    })
    .eq('id', id)
    .select()
    .single();

  if (error) return errorInterno(res, error);
  res.json({ mensaje: 'Cocinero actualizado correctamente', plan: data });
});

/* ======================================================
   API COCINEROS / ASIGNACIÓN POR PLATO
   Cada plato puede tener su cocinero (productos.id_cocinero).
   Si no tiene, se usa el principal de su plan como respaldo.
   ====================================================== */

// GET /api/productos/cocineros → platos activos con su cocinero propio y el efectivo
app.get('/api/productos/cocineros', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data: productos, error } = await supabase
    .from('productos')
    .select('id, codigo_plato, nombre, id_cocinero, planes ( id, nombre, id_cocinero, id_cocinero_suplente )')
    .eq('activo', true);

  if (error) return errorInterno(res, error);

  const { data: usuarios, error: errUsuarios } = await supabase
    .from('usuarios')
    .select('id, nombre, apellido, id_rol');

  if (errUsuarios) return errorInterno(res, errUsuarios);

  const mapaUsuarios = {};
  (usuarios || []).forEach(u => {
    mapaUsuarios[u.id] = { id: u.id, nombre: u.nombre, apellido: u.apellido, es_cocinero: u.id_rol === 2 };
  });
  const usuario = id => (id ? (mapaUsuarios[id] || null) : null);

  const resultado = (productos || []).map(p => {
    const cocinero     = usuario(p.id_cocinero);
    const cocineroPlan = usuario(p.planes?.id_cocinero);
    return {
      id:            p.id,
      codigo_plato:  p.codigo_plato,
      nombre:        p.nombre,
      plan:          p.planes ? { id: p.planes.id, nombre: p.planes.nombre } : null,
      id_cocinero:   p.id_cocinero,
      cocinero,                                   // el asignado al plato (o null)
      cocinero_plan: cocineroPlan,                // el principal del plan (respaldo)
      cocinero_suplente_plan: usuario(p.planes?.id_cocinero_suplente),  // 25/10: el suplente del plan (también respaldo; para el aviso)
      cocinero_efectivo: cocinero || cocineroPlan,
      origen: cocinero ? 'producto' : (cocineroPlan ? 'plan' : null)
    };
  });

  // Orden: por plan y, dentro del plan, por código (numérico si se puede: 2 antes que 10)
  resultado.sort((a, b) =>
    (a.plan?.nombre || '').localeCompare(b.plan?.nombre || '', 'es') ||
    String(a.codigo_plato || '').localeCompare(String(b.codigo_plato || ''), 'es', { numeric: true })
  );

  res.json(resultado);
});

// Valida que idCocinero sea un usuario existente con rol cocinero (2).
// Devuelve null si está bien, o { status, error } para responder.
// La usan PUT /api/productos/:id/cocinero y POST /api/productos/con-receta.
async function validarCocinero(idCocinero) {
  const { data: usuario, error } = await supabase
    .from('usuarios')
    .select('id, id_rol')
    .eq('id', idCocinero)
    .maybeSingle();

  // 22P02 = el texto no es un UUID válido
  if (error && error.code !== '22P02') return { status: 500, error: mensajeInterno(error) };
  if (!usuario || usuario.id_rol !== 2) return { status: 400, error: 'El usuario elegido no es un cocinero' };
  return null;
}

// PUT /api/productos/:id/cocinero → asignar (o quitar, con null) el cocinero de un plato
app.put('/api/productos/:id/cocinero', requireAuth, requireRol(6, 5), async (req, res) => {
  const id = parseInt(req.params.id);
  const idCocinero = req.body?.id_cocinero || null;

  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }

  // Si se asigna alguien, tiene que existir y ser cocinero (rol 2)
  if (idCocinero) {
    const invalido = await validarCocinero(idCocinero);
    if (invalido) return res.status(invalido.status).json({ error: invalido.error });
  }

  const { data, error } = await supabase
    .from('productos')
    .update({ id_cocinero: idCocinero })
    .eq('id', id)
    .select('id, codigo_plato, nombre, id_cocinero')
    .maybeSingle();

  if (error) return errorInterno(res, error);
  if (!data) return res.status(404).json({ error: 'Producto no encontrado' });

  res.json({ mensaje: 'Cocinero del plato actualizado', producto: data });
});

/* ======================================================
   API ESTADOS
   ====================================================== */

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/estados → los estados de un pedido, en el orden del recorrido (los selects de Consultar Pedidos y Envíos)
// ENTRADA: nada (el usuario logueado, rol 6, 5, 1 o 3)
// SALIDA:  [{ id: 1, nombre: 'Registrado' }, { id: 2, nombre: 'En Preparación' }, { id: 6, nombre: 'Por armar' },
//           { id: 3, … }, { id: 4, … }, { id: 5, … }] · 500
// (05/11) El orden ya no es el del número: el 6 "Por armar" va entre el 2 y el 3 (ORDEN_ESTADOS).
// ─────────────────────────────────────────────────────────────────────────────
const ORDEN_ESTADOS = [1, 2, ESTADO_POR_ARMAR, 3, 4, 5];          // Registrado, En Preparación, Por armar, Listo, Entregado, Cancelado

app.get('/api/estados', requireAuth, requireRol(6, 5, 1, 3), async (req, res) => {
  try {
    const { data, error } = await supabase                        // pide a la base...
      .from('estados')                                            // ...la tabla de estados...
      .select('id, nombre');                                      // ...número y nombre
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // 1. Cada estado de la base en un objeto { número: estado }. Ej: { 1: { id: 1, nombre: 'Registrado' }, 6: {…} }
    const estadoPorId = {};
    (data || []).forEach(estado => {
      estadoPorId[estado.id] = estado;
    });

    // 2. La lista en el orden del recorrido. Si un número de ORDEN_ESTADOS no está en la base, no se pone.
    const ordenados = [];
    ORDEN_ESTADOS.forEach(idEstado => {
      const estado = estadoPorId[idEstado];
      // ¿está en la base? SÍ: los 6 de hoy · NO: el 6 antes de correr sql/estado_por_armar.sql
      if (!estado) {
        return;                                                   // return = saltear este y seguir con el siguiente
      }
      ordenados.push(estado);
    });

    res.json(ordenados);                                          // la lista, en orden
  } catch (e) {
    errorInterno(res, e);
  }
});
/* ======================================================
   API STOCK
   ====================================================== */
app.get('/api/insumos', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const { data, error } = await supabase
    .from('insumos')
    .select(`
      id, nombre, stock_actual, stock_minimo, unidad_medida, 
      fecha_ingreso, fecha_caducidad, activo, dias_duracion,
      categorias_insumos ( nombre )
    `)
    .order('nombre', { ascending: true });

  if (error) {
    return errorInterno(res, error);
  }

  res.json(data);
});

// Los límites de un insumo (15/12): antes no se revisaba nada y entraba stock -5 o un nombre de 1000 letras (500)
const LARGO_MAXIMO_NOMBRE_INSUMO = 40;         // el nombre de un insumo: hasta 40 letras (hoy el más largo tiene 24). 16/12: era 100
const UNIDADES_INSUMO = ['g', 'ml', 'u'];      // las 3 unidades de la pantalla de Stock (gramos, mililitros, unidades)
const CANTIDAD_MAXIMA_INSUMO = 9999999;        // el número más grande que se acepta en un stock

// ─────────────────────────────────────────────────────────────────────────────
// leerDatosInsumo → revisa los datos de un insumo antes de guardarlo (lo usan crear y editar insumo)
// ENTRADA: el body { nombre, stock_actual, stock_minimo, unidad_medida, id_categoria_insumo }
// SALIDA:  { datos: { nombre, stock_actual, stock_minimo, unidad_medida, id_categoria_insumo } } · o { error: 'mensaje' }
// Ej: { nombre: ' Harina ', stock_actual: 0, stock_minimo: 500, unidad_medida: 'g', id_categoria_insumo: 6 }
//       → { datos: { nombre: 'Harina', stock_actual: 0, stock_minimo: 500, unidad_medida: 'g', id_categoria_insumo: 6 } }
//     { …, stock_actual: -5 } → { error: 'El stock tiene que ser un número entre 0 y 9.999.999' }
// Protege: que nadie (aunque llame a la ruta sin la pantalla) deje un stock negativo, una unidad que no existe
// o un nombre gigante. Con datos así, la cuenta de faltantes de la cocina da mal.
// ─────────────────────────────────────────────────────────────────────────────
function leerDatosInsumo(body) {
  // 0. Tiene que venir un cuerpo
  const sinCuerpo = !body || typeof body !== 'object';
  // ¿no vino nada? SÍ: un pedido sin body · NO: { nombre: 'Harina', … }
  if (sinCuerpo) {
    return { error: 'Faltan los datos del insumo' };
  }

  // 1. El nombre: texto, sin espacios en las puntas, de 1 a 100 letras
  let nombre = '';
  if (typeof body.nombre === 'string') { // ¿vino un texto? SÍ: ' Harina ' · NO: 25 o nada
    nombre = body.nombre.trim();
  }
  const nombreInvalido = nombre === '' || nombre.length > LARGO_MAXIMO_NOMBRE_INSUMO;
  // ¿el nombre está vacío o es muy largo? SÍ: '' o 1000 letras · NO: 'Harina'
  if (nombreInvalido) {
    return { error: `Escribí un nombre de hasta ${LARGO_MAXIMO_NOMBRE_INSUMO} letras` };
  }

  // 2. La unidad: una de las 3 de la pantalla
  const unidadInvalida = !UNIDADES_INSUMO.includes(body.unidad_medida);
  // ¿la unidad no es g, ml ni u? SÍ: 'l', 'kilos' · NO: 'g'
  if (unidadInvalida) {
    return { error: 'La unidad tiene que ser g, ml o u' };
  }

  // 3. Los dos stocks: números de 0 a 9.999.999 (la pantalla los manda como número)
  const stockInvalido = typeof body.stock_actual !== 'number' || !Number.isFinite(body.stock_actual)
    || body.stock_actual < 0 || body.stock_actual > CANTIDAD_MAXIMA_INSUMO;
  // ¿el stock no es un número válido? SÍ: -5, 'abc' · NO: 0, 2000
  if (stockInvalido) {
    return { error: 'El stock tiene que ser un número entre 0 y 9.999.999' };
  }
  const minimoInvalido = typeof body.stock_minimo !== 'number' || !Number.isFinite(body.stock_minimo)
    || body.stock_minimo < 0 || body.stock_minimo > CANTIDAD_MAXIMA_INSUMO;
  // ¿el mínimo no es un número válido? SÍ: -1, 'abc' · NO: 0, 500
  if (minimoInvalido) {
    return { error: 'El stock mínimo tiene que ser un número entre 0 y 9.999.999' };
  }

  // 4. La categoría: un número entero mayor a 0
  const categoriaInvalida = !Number.isInteger(body.id_categoria_insumo) || body.id_categoria_insumo <= 0;
  // ¿la categoría no es un número entero mayor a 0? SÍ: null, 'x', 0 · NO: 6
  if (categoriaInvalida) {
    return { error: 'Elegí una categoría' };
  }

  return {
    datos: {
      nombre: nombre,
      stock_actual: body.stock_actual,
      stock_minimo: body.stock_minimo,
      unidad_medida: body.unidad_medida,
      id_categoria_insumo: body.id_categoria_insumo
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// revisarDatosReceta → revisa precio, descuento e insumos de una receta (16/12). La usan crear plato con receta
// (POST /api/productos/con-receta) y guardar receta (POST /api/recetas).
// ENTRADA: el body { precio?, descuento?, insumos: [{ id_insumo, cantidad_necesaria, unidad_medida }] }
// SALIDA:  el mensaje del primer dato malo, o null si está todo bien. Lo obligatorio (que haya insumos) lo revisa cada ruta.
// Ej: { precio: 15000, descuento: 10, insumos: [{ id_insumo: 4, cantidad_necesaria: 300 }] } → null
//     { precio: 999999999, … } → 'El precio tiene que ser un número entre 0 y 9.999.999'
// Protege: que no entre un plato a $999.999.999, un descuento del 500% ni una receta con 10.000.000 g de harina
// (rompen los totales y la cuenta de faltantes de la cocina).
// ─────────────────────────────────────────────────────────────────────────────
function revisarDatosReceta(body) {
  // 1. El precio (si vino): de 0 a 9.999.999
  const vinoPrecio = body.precio !== undefined && body.precio !== null;
  const precioNumero = Number(body.precio);
  const precioMalo = vinoPrecio && (!Number.isFinite(precioNumero) || precioNumero < 0 || precioNumero > CANTIDAD_MAXIMA_INSUMO);
  // ¿vino un precio que no sirve? SÍ: 999999999, -5, 'abc' · NO: 15000, o sin precio
  if (precioMalo) {
    return 'El precio tiene que ser un número entre 0 y 9.999.999';
  }

  // 2. El descuento (si vino): de 0 a 100 (es un porcentaje)
  const vinoDescuento = body.descuento !== undefined && body.descuento !== null;
  const descuentoNumero = Number(body.descuento);
  const descuentoMalo = vinoDescuento && (!Number.isFinite(descuentoNumero) || descuentoNumero < 0 || descuentoNumero > 100);
  // ¿vino un descuento que no sirve? SÍ: 500, -1 · NO: 10, o sin descuento
  if (descuentoMalo) {
    return 'El descuento tiene que ser de 0 a 100';
  }

  // 3. Los insumos: una lista de hasta 100, cada cantidad mayor a 0 y de hasta 9.999.999
  const insumos = body.insumos;
  // ¿no es una lista? SÍ: 'harina', { } · NO: [ … ]
  if (!Array.isArray(insumos)) {
    return 'La lista de insumos es inválida';
  }
  // ¿son más de 100? SÍ: 101 renglones · NO: 5
  if (insumos.length > 100) {
    return 'Una receta admite hasta 100 insumos';
  }
  // find devuelve el PRIMER insumo con la cantidad mal (o undefined si están todos bien)
  const insumoMalo = insumos.find((insumo) => {
    // ¿el renglón no es un objeto? SÍ: null, 'harina' · NO: { id_insumo: 4, cantidad_necesaria: 300 }
    if (!insumo || typeof insumo !== 'object') {
      return true;
    }
    const cantidad = Number(insumo.cantidad_necesaria);
    return !Number.isFinite(cantidad) || cantidad <= 0 || cantidad > CANTIDAD_MAXIMA_INSUMO;   // SÍ: 0, -3, 99999999 · NO: 300
  });
  // ¿hay un insumo con la cantidad mal? SÍ: cantidad 0 · NO: todas bien
  if (insumoMalo !== undefined) {
    return 'Cada insumo tiene que tener una cantidad mayor a 0 y de hasta 9.999.999';
  }
  return null;
}

app.post('/api/insumos', requireAuth, requireRol(6, 5), async (req, res) => {
  // Se revisan los datos (15/12). Si alguno no sirve: 400 con el mensaje
  const lectura = leerDatosInsumo(req.body);
  // ¿hay un dato malo? SÍ: stock -5 · NO: lo que manda la pantalla de Stock
  if (lectura.error) {
    return res.status(400).json({ error: lectura.error });
  }
  const { fecha_ingreso, fecha_caducidad } = req.body;            // las fechas, igual que antes

  const { data, error } = await supabase
    .from('insumos')
    .insert({
      nombre: lectura.datos.nombre,
      stock_actual: lectura.datos.stock_actual,
      stock_minimo: lectura.datos.stock_minimo,
      unidad_medida: lectura.datos.unidad_medida,
      fecha_ingreso,
      fecha_caducidad,
      id_categoria_insumo: lectura.datos.id_categoria_insumo
    })
    .select()
    .single();

  if (error) {
    return errorInterno(res, error);
  }

  res.json({ mensaje: 'Insumo creado correctamente', insumo: data });
});
app.put('/api/insumos/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  const id = Number(req.params.id);                               // el número del insumo, de la dirección
  const idInvalido = !Number.isInteger(id) || id <= 0;
  // ¿el número no es un entero mayor a 0? SÍ: 'abc', 0 · NO: 7
  if (idInvalido) {
    return res.status(400).json({ error: 'ID de insumo inválido' });
  }

  // Se revisan los datos (15/12): van los 5, como los manda siempre la pantalla de Stock
  const lectura = leerDatosInsumo(req.body);
  // ¿hay un dato malo? SÍ: stock -5 · NO: lo que manda la pantalla de Stock
  if (lectura.error) {
    return res.status(400).json({ error: lectura.error });
  }

  try {
    const { data, error } = await supabase
      .from('insumos')
      .update(lectura.datos)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error al actualizar insumo:', error);
      return errorInterno(res, error);
    }

    res.json({ mensaje: 'Insumo actualizado', insumo: data });
  } catch (e) {
    console.error('Excepción al actualizar insumo:', e);
    errorInterno(res, e);
  }
});

// DELETE /api/insumos/:id → eliminar insumo (si no tiene referencias en recetas/movimientos)
app.delete('/api/insumos/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id } = req.params;

  try {
    const { error } = await supabase
      .from('insumos')
      .delete()
      .eq('id', id);

    if (error) {
      // 23503 = foreign_key_violation (Postgres): el insumo está referenciado
      // desde producto_insumo (recetas) o movimientos_stock.
      if (error.code === '23503') {
        return res.status(409).json({
          error: 'No se puede eliminar el insumo porque está siendo utilizado en una receta o tiene movimientos registrados.'
        });
      }
      console.error('Error al eliminar insumo:', error);
      return errorInterno(res, error);
    }

    res.json({ mensaje: 'Insumo eliminado correctamente' });
  } catch (e) {
    console.error('Excepción al eliminar insumo:', e);
    errorInterno(res, e);
  }
});

app.get('/api/categorias-insumos', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const { data, error } = await supabase
    .from('categorias_insumos')
    .select('id, nombre')
    .order('nombre', { ascending: true });
  if (error) return errorInterno(res, error);
  res.json(data);
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/categorias-insumos → agrega una categoría de insumos (botón "+ Nueva categoría" de Gestión de Stock)
// ENTRADA: body { nombre } (texto, de 1 a 50 letras, sin espacios de más)
// SALIDA:  200 { mensaje, categoria: { id, nombre } } · 400 nombre vacío o muy largo · 409 ya existe · 500
// Ej: { nombre: ' Verduras ' } → { mensaje: 'Categoría creada', categoria: { id: 7, nombre: 'Verduras' } }
//     { nombre: 'verduras' } (ya está "Verduras") → 409 'Ya existe la categoría "Verduras"'
// Mismos roles que crean insumos (6 y 5). Solo AGREGA: las categorías no se borran ni se renombran acá.
// ─────────────────────────────────────────────────────────────────────────────
const LARGO_MAXIMO_CATEGORIA_INSUMO = 30;

app.post('/api/categorias-insumos', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. El nombre que mandó la pantalla (si no vino cuerpo, queda vacío y el control de abajo responde 400)
  let nombre = '';
  const vinoNombreDeTexto = Boolean(req.body) && typeof req.body.nombre === 'string';
  if (vinoNombreDeTexto) { // ¿vino un nombre de texto? SÍ: { nombre: 'Verduras' } · NO: sin cuerpo, o { nombre: 5 }
    nombre = req.body.nombre.trim();   // sin espacios en las puntas: ' Verduras ' → 'Verduras'
  }

  // 2. Tiene que tener algo escrito y no ser muy largo
  if (nombre === '') { // ¿quedó vacío? SÍ: '', '   ', sin nombre · NO: 'Verduras'
    return res.status(400).json({ error: 'Escribí el nombre de la categoría' });
  }
  if (nombre.length > LARGO_MAXIMO_CATEGORIA_INSUMO) { // ¿pasa de 30 letras? SÍ: 31 · NO: 'Verduras' (8)
    return res.status(400).json({ error: `El nombre admite hasta ${LARGO_MAXIMO_CATEGORIA_INSUMO} caracteres` });
  }

  try {
    // 3. No puede estar repetida (sin importar mayúsculas). Se traen todas (son pocas) y se compara acá,
    //    así no se arma ningún filtro de la base con el texto que escribió el usuario.
    const { data: categorias, error: errLectura } = await supabase
      .from('categorias_insumos')
      .select('id, nombre');
    if (errLectura) { // ¿falló la base? SÍ: se cayó Supabase → 500 · NO: trajo la lista
      return errorInterno(res, errLectura);
    }
    const nombreEnMinusculas = nombre.toLowerCase();
    // find = la primera que se llama igual (o undefined). Ej: 'verduras' vs 'Verduras' → la encuentra
    const repetida = categorias.find(categoria => String(categoria.nombre).toLowerCase() === nombreEnMinusculas);
    if (repetida) { // ¿ya existe? SÍ: 'verduras' y está 'Verduras' · NO: 'Lácteos' nueva
      return res.status(409).json({ error: `Ya existe la categoría "${repetida.nombre}"` });
    }

    // 4. Se guarda
    const { data, error } = await supabase
      .from('categorias_insumos')
      .insert({ nombre: nombre })
      .select('id, nombre')
      .single();
    if (error) { // ¿falló la base? SÍ: 500 · NO: la guardó
      return errorInterno(res, error);
    }

    res.json({ mensaje: 'Categoría creada', categoria: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/categorias-insumos/:id → borra una categoría de insumos, SOLO si ningún insumo la usa
// ENTRADA: el número de la categoría en la dirección
// SALIDA:  200 { mensaje, categoria: { id, nombre } } · 400 número inválido · 404 no existe
//          · 409 si algún insumo la usa (hay que cambiarles la categoría primero) · 500
// Ej: DELETE /api/categorias-insumos/9 ("Trigo", sin insumos) → { mensaje: 'Categoría "Trigo" eliminada', … }
//     DELETE /api/categorias-insumos/3 ("Carnes", con 5 insumos) → 409 'La categoría tiene 5 insumos: …'
// (11/11) Con el OK de Mauri: una categoría vacía no la usa nadie, así que borrarla no rompe ningún insumo.
// ─────────────────────────────────────────────────────────────────────────────
app.delete('/api/categorias-insumos/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. El número de la categoría: entero, mayor a 0 y que entre en la base
  const idCategoria = Number(req.params.id);
  const idInvalido = !Number.isInteger(idCategoria) || idCategoria <= 0 || idCategoria > ENTERO_MAXIMO_BASE;
  if (idInvalido) { // ¿el número no sirve? SÍ: 'abc', '-3' · NO: '9'
    return res.status(400).json({ error: 'Categoría inválida' });
  }

  try {
    // 2. ¿Cuántos insumos la usan? (activos o no). { count: 'exact', head: true } = solo la cuenta, sin traer filas
    const { count, error: errCuenta } = await supabase
      .from('insumos')
      .select('id', { count: 'exact', head: true })
      .eq('id_categoria_insumo', idCategoria);
    if (errCuenta) { // ¿falló la base? SÍ: 500 · NO: trajo la cuenta
      return errorInterno(res, errCuenta);
    }
    // Cómo se dice la cantidad: "1 insumo" o "5 insumos"
    let cantidadInsumos = `${count} insumos`;
    if (count === 1) { // ¿es uno solo? SÍ: 1 → "1 insumo" · NO: 5 → "5 insumos"
      cantidadInsumos = '1 insumo';
    }
    if (count > 0) { // ¿algún insumo la usa? SÍ: "Carnes" con 5 → no se borra · NO: "Trigo" con 0 → sigue
      return res.status(409).json({ error: `La categoría tiene ${cantidadInsumos}: cambiales la categoría antes de eliminarla` });
    }

    // 3. Se borra y vuelve la fila borrada (si no existía, data viene vacío)
    const { data, error } = await supabase
      .from('categorias_insumos')
      .delete()
      .eq('id', idCategoria)
      .select('id, nombre')
      .maybeSingle();
    if (error) { // ¿falló la base? SÍ: 500 · NO: la borró (o no existía)
      return errorInterno(res, error);
    }
    if (!data) { // ¿no borró nada? SÍ: la categoría 999999 no existe · NO: borró "Trigo"
      return res.status(404).json({ error: 'La categoría no existe' });
    }

    res.json({ mensaje: `Categoría "${data.nombre}" eliminada`, categoria: data });
  } catch (e) {
    errorInterno(res, e);
  }
});
/* ======================================================
   API RECETAS
   ====================================================== */

// GET /api/recetas → productos que tienen receta, con sus insumos
app.get('/api/recetas', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data, error } = await supabase
    .from('productos')
    .select(`
      id_producto:id,
      nombre_producto:nombre,
      codigo_plato,
      precio,
      descuento,
      imagen,
      id_cocinero,
      cocinero:usuarios!id_cocinero ( nombre, apellido ),
      plan:planes (
        id,
        nombre,
        codigo_plan
      ),
      insumos:producto_insumo (
        id_insumo,
        cantidad_necesaria,
        unidad_medida,
        insumos ( nombre, stock_actual )
      )
    `)
    .order('nombre', { ascending: true });

  if (error) return errorInterno(res, error);

  // Solo productos que tienen al menos un insumo en la receta
  const conReceta = data.filter(p => p.insumos && p.insumos.length > 0);

  const resultado = conReceta.map(p => ({
    id_producto:     p.id_producto,
    nombre_producto: p.nombre_producto,
    codigo_plato:    p.codigo_plato || '-',
    precio:          p.precio    != null ? Number(p.precio)    : null,
    descuento:       p.descuento != null ? Number(p.descuento) : null,
    imagen:          p.imagen || null,
    // Cocinero propio del plato (null = lo ve el cocinero del plan)
    id_cocinero:     p.id_cocinero || null,
    cocinero_nombre: p.cocinero ? [p.cocinero.nombre, p.cocinero.apellido].filter(Boolean).join(' ') : null,
    plan: p.plan ? {
      id:           p.plan.id,                                    // 28/10: para que "Editar" arranque con su plan elegido…
      nombre:       p.plan.nombre,
      codigo:       p.plan.codigo_plan || null
    } : null,
    insumos: (p.insumos || []).map(ins => ({
      id_insumo:          ins.id_insumo,
      nombre_insumo:      ins.insumos ? ins.insumos.nombre      : '-',
      cantidad_necesaria: ins.cantidad_necesaria,
      unidad_medida:      ins.unidad_medida,
      stock_actual:       ins.insumos ? ins.insumos.stock_actual : 0
    }))
  }));

  res.json(resultado);
});

// POST /api/recetas → crear o reemplazar la receta de un producto y actualizar precio/descuento
// Body: { id_producto, precio?, descuento?, insumos: [{ id_insumo, cantidad_necesaria, unidad_medida }] }
app.post('/api/recetas', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id_producto, precio, descuento, insumos } = req.body;

  if (!id_producto || !insumos || insumos.length === 0) {
    return res.status(400).json({ error: 'id_producto e insumos son requeridos' });
  }

  // (16/12) Precio, descuento y cantidades dentro de sus límites
  const recetaMala = revisarDatosReceta(req.body);
  // ¿hay un dato fuera de límite? SÍ: descuento 500 · NO: lo que manda Generar receta
  if (recetaMala) {
    return res.status(400).json({ error: recetaMala });
  }

  // 1. Actualizar precio y descuento en la tabla productos (si vienen en el body)
  if (precio != null || descuento != null) {
    const camposActualizar = {};
    if (precio    != null) camposActualizar.precio    = Number(precio);
    if (descuento != null) camposActualizar.descuento = Number(descuento);

    const { error: errProd } = await supabase
      .from('productos')
      .update(camposActualizar)
      .eq('id', id_producto);

    if (errProd) return errorInterno(res, errProd);
  }

  // 2. Borrar la receta anterior del producto (si existe)
  const { error: errorDelete } = await supabase
    .from('producto_insumo')
    .delete()
    .eq('id_producto', id_producto);

  if (errorDelete) return errorInterno(res, errorDelete);

  // 3. Insertar los nuevos insumos
  const filas = insumos.map(ins => ({
    id_producto,
    id_insumo:          ins.id_insumo,
    cantidad_necesaria: ins.cantidad_necesaria,
    unidad_medida:      ins.unidad_medida
  }));

  const { error: errorInsert } = await supabase
    .from('producto_insumo')
    .insert(filas);

  if (errorInsert) return errorInterno(res, errorInsert);

  res.json({ mensaje: 'Receta guardada correctamente' });
});

// DELETE /api/recetas/:idProducto → borrar receta de un producto y desactivarlo
// El producto NO se borra (soft delete) para no dejar pedidos históricos con id_producto huérfano
app.delete('/api/recetas/:idProducto', requireAuth, requireRol(6, 5), async (req, res) => {
  const { idProducto } = req.params;

  const { error } = await supabase
    .from('producto_insumo')
    .delete()
    .eq('id_producto', idProducto);

  if (error) return errorInterno(res, error);

  // Desactivar el producto para que deje de aparecer en el catálogo
  const { error: errProd } = await supabase
    .from('productos')
    .update({ activo: false })
    .eq('id', idProducto);

  if (errProd) return errorInterno(res, errProd);

  res.json({ mensaje: 'Receta eliminada y producto desactivado correctamente' });
});

// POST /api/productos/:id/imagen → sube/reemplaza la imagen de un producto en Supabase Storage
// Body: { imagen_base64, tipo } — tipo debe ser image/jpeg, image/png o image/webp

app.post('/api/productos/:id/imagen', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id } = req.params;
  const { imagen_base64, tipo } = req.body;

  if (!imagen_base64 || !tipo) {
    return res.status(400).json({ error: 'imagen_base64 y tipo son requeridos' });
  }

  const extension = EXTENSIONES_IMAGEN[tipo];
  if (!extension) {
    return res.status(400).json({ error: 'Formato de imagen no soportado. Usá JPG, PNG o WebP.' });
  }

  try {
    const buffer = Buffer.from(imagen_base64, 'base64');

    if (buffer.length > TAMANIO_MAX_IMAGEN) {
      return res.status(400).json({ error: 'La imagen supera el tamaño máximo permitido (2MB).' });
    }

    // Mismo path por producto: el upsert reemplaza el archivo anterior en Storage
    const rutaArchivo = `productos/${id}.${extension}`;

    const { error: errSubida } = await supabase.storage
      .from(BUCKET_IMAGENES_PRODUCTOS)
      .upload(rutaArchivo, buffer, { contentType: tipo, upsert: true });

    if (errSubida) {
      console.error('Error al subir imagen a Supabase Storage:', errSubida);
      return res.status(500).json({ error: 'No se pudo subir la imagen. Intentá de nuevo.' });
    }

    const { data: publicUrlData } = supabase.storage
      .from(BUCKET_IMAGENES_PRODUCTOS)
      .getPublicUrl(rutaArchivo);

    // Cache-busting: al reemplazar la imagen en el mismo path, el navegador/CDN
    // podría seguir mostrando la versión vieja sin este parámetro.
    const urlPublica = `${publicUrlData.publicUrl}?v=${Date.now()}`;

    const { error: errUpdate } = await supabase
      .from('productos')
      .update({ imagen: urlPublica })
      .eq('id', id);

    if (errUpdate) return errorInterno(res, errUpdate);

    res.json({ mensaje: 'Imagen actualizada correctamente', imagen: urlPublica });
  } catch (e) {
    console.error('Excepción al subir imagen:', e);
    errorInterno(res, e);
  }
});

/* ======================================================
   API MOVIMIENTOS DE STOCK
   ====================================================== */

// GET /api/movimientos-stock → listar todos los movimientos
app.get('/api/movimientos-stock', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  const { data, error } = await supabase
    .from('movimientos_stock')
    .select(`
      id, tipo, cantidad, unidad, motivo, fecha, id_movimiento_vianda,
      id_compra, fecha_vencimiento,
      insumos ( id, nombre, unidad_medida ),
      usuarios ( nombre, apellido ),
      compras ( proveedor ),
      movimientos_viandas ( cantidad, motivo, productos ( nombre, planes ( nombre ) ), usuarios ( nombre, apellido ),
                            orden_produccion_detalles ( id_orden_produccion ) )
    `)
    .order('fecha', { ascending: false });

  if (error) return errorInterno(res, error);
  res.json(data);
});

/* ======================================================
   API COMPRAS
   Una compra = varios insumos que llegaron juntos.
   Se guarda en la función registrar_compra (sql/compras_funciones.sql),
   en una sola transacción: si algo falla, no se guarda nada.
   ====================================================== */

const ROLES_COMPRAS = [6, 5, 1]; // administradores y dueño

// Pasa cada renglón a la unidad base del insumo (g, ml o u), que es lo que
// espera registrar_compra. unidadesPorInsumo: { id_insumo: { nombre, unidad_medida } }.
// Devuelve { items } si todo está bien, o { error } con un mensaje para el usuario.
function convertirItemsCompra(items, unidadesPorInsumo) {
  const itemsConvertidos = [];

  for (const item of items) {
    const insumo = unidadesPorInsumo[item.id_insumo];
    if (!insumo) {
      return { error: `El insumo ${item.id_insumo} no existe` };
    }

    // Pasa la cantidad a la unidad del insumo (ej: 2 kg → 2000 g)
    const conversion = convertirACantidadBase(item.cantidad, item.unidad, insumo.unidad_medida);
    if (conversion.error) {
      return { error: `No se puede cargar "${insumo.nombre}" en ${item.unidad}: ese insumo se mide en ${insumo.unidad_medida}` };
    }

    itemsConvertidos.push({
      id_insumo:         Number(item.id_insumo),
      cantidad:          conversion.cantidadBase,
      fecha_vencimiento: item.fecha_vencimiento || null
    });
  }

  return { items: itemsConvertidos };
}

// POST /api/compras → registra una compra con varios insumos (registrar_compra).
// Body: { fecha?, proveedor?, items: [{ id_insumo, cantidad, unidad, fecha_vencimiento }] }.
// El usuario sale del token.
app.post('/api/compras', requireAuth, requireRol(...ROLES_COMPRAS), async (req, res) => {
  const { fecha, proveedor, items } = req.body;

  // La fecha es opcional, pero si viene tiene que existir de verdad y no ser de un día que todavía no llegó.
  // Se compara como texto: en AAAA-MM-DD, el texto mayor es el día más nuevo. Ej: '2026-11-05' > '2026-11-04'
  const fechaInvalida = fecha && leerFechaPara(fecha) === null;
  // ¿vino una fecha que no existe? SÍ: '2026-02-30' · NO: '2026-11-04'
  if (fechaInvalida) {
    return res.status(400).json({ error: 'La fecha es inválida' });
  }
  const hoyEnArgentina = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());  // "en-CA" escribe AAAA-MM-DD
  const fechaFutura = fecha && fecha > hoyEnArgentina;
  // ¿la fecha todavía no llegó? SÍ: mañana · NO: hoy o un día anterior
  if (fechaFutura) {
    return res.status(400).json({ error: 'La fecha de la compra no puede ser posterior a hoy' });
  }

  // 1. Tiene que venir una lista con al menos un insumo
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Cargá al menos un insumo' });
  }

  // Cada renglón tiene que ser un objeto (ej: { id_insumo: 4, ... }), no null ni un texto
  if (!items.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
    return res.status(400).json({ error: 'Hay un renglón inválido' });
  }

  // Cada id_insumo tiene que ser un número entero (ej: 4, no "abc" ni 4.5)
  if (!items.every(item => Number.isInteger(Number(item.id_insumo)))) {
    return res.status(400).json({ error: 'Hay un insumo inválido' });
  }

  // (16/12) Límites: el proveedor hasta 50 letras, hasta 200 renglones y cada cantidad hasta 9.999.999
  const proveedorMalo = revisarLargos(req.body, [['proveedor', 'El proveedor', 50]]);
  // ¿el proveedor es muy largo (o no es texto)? SÍ: 300 letras · NO: 'Verdulería Juan'
  if (proveedorMalo) {
    return res.status(400).json({ error: proveedorMalo });
  }
  // ¿son más de 200 renglones? SÍ: 201 · NO: 15
  if (items.length > 200) {
    return res.status(400).json({ error: 'Una compra admite hasta 200 insumos' });
  }
  const cantidadMuyGrande = items.find(item => Number(item.cantidad) > CANTIDAD_MAXIMA_INSUMO);
  // ¿hay una cantidad de más de 9.999.999? SÍ: 99999999 · NO: 2 (kg)
  if (cantidadMuyGrande !== undefined) {
    return res.status(400).json({ error: 'Cada cantidad puede ser de hasta 9.999.999' });
  }

  try {
    // 2. Traer la unidad de medida de todos los insumos de la lista, en una sola consulta
    const ids = items.map(item => Number(item.id_insumo));
    const { data: insumos, error: errInsumos } = await supabase
      .from('insumos')
      .select('id, nombre, unidad_medida')
      .in('id', ids);//compracion de los insumos que vienen en la compra con los que existen en la base


    if (errInsumos) return errorInterno(res, errInsumos);

    // Armar un "diccionario" por id para encontrar cada insumo rápido
    const unidadesPorInsumo = {};
    for (const insumo of insumos) { //el array es insumos, que viene de la base de datos, y se recorre para armar un diccionario con id como clave
      unidadesPorInsumo[insumo.id] = insumo;
    }

    // 3. Convertir las cantidades a la unidad base de cada insumo
    const conversion = convertirItemsCompra(items, unidadesPorInsumo);
    if (conversion.error) return res.status(400).json({ error: conversion.error });

    // 4. Guardar todo en la base (valida, crea la compra, los movimientos y suma el stock)
    const { data, error } = await supabase.rpc('registrar_compra', {
      p_id_usuario: req.usuario.id,
      p_fecha:      fecha || null,
      p_proveedor:  proveedor || null,
      p_items:      conversion.items
    });

    if (error) return errorInterno(res, error);

    // ok: false = no se guardó nada (cantidad en 0, insumo inactivo, etc.)
    if (!data || !data.ok) {
      let mensaje = 'No se pudo registrar la compra';
      if (data && data.error) mensaje = data.error;
      return res.status(400).json({ error: mensaje });
    }

    res.status(201).json({ ok: true, id_compra: data.id_compra });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API SALIDAS DE STOCK
   Una salida manual = uno o varios insumos que salen juntos, por un mismo motivo.
   Se guarda en la función registrar_salida (sql/registrar_salida.sql),
   en una sola transacción: si algo falla, no se guarda nada.
   ====================================================== */

const ROLES_SALIDAS = [6, 5, 1];               // administrador del sistema, dueño y administrador (los de la pantalla)
const MAXIMO_RENGLONES_SALIDA = 200;           // cuántos insumos puede tener una salida
const LARGO_MAXIMO_OTRO_MOTIVO = 100;          // el texto de "Otro"

// Los motivos que se pueden elegir y cómo se guardan
const MOTIVOS_SALIDA = {
  vencido: 'Vencido',
  se_echo_a_perder: 'Se echó a perder',
  merma: 'Merma',
};

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/salidas-stock → registra una salida manual de uno o varios insumos (registrar_salida)
// ENTRADA: { motivo: 'vencido' | 'se_echo_a_perder' | 'merma' | 'otro', motivo_otro: texto (solo con 'otro'),
//            items: [{ id_insumo, cantidad, unidad }] }. El usuario sale del token, nunca del body.
// SALIDA:  201 { ok: true, insumos: 1 } · 400 con un mensaje si algo está mal (no se guarda nada) · 500
// Ej: { motivo: 'vencido', items: [{ id_insumo: 7, cantidad: 2, unidad: 'kg' }] } con 5 kg en stock
//     → pasa 2 kg a 2000 g → la base guarda la salida y deja el stock en 3000 g → 201 { ok: true, insumos: 1 }
// Lo usa la ventana "Registrar salida" de Movimientos de Stock.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/salidas-stock', requireAuth, requireRol(...ROLES_SALIDAS), async (req, res) => {
  const { motivo, motivo_otro, items } = req.body;

  // 1. El motivo: solo uno de la lista. Si es "otro", con su texto. El texto se guarda con "Otro: " adelante:
  //    un motivo idéntico a "Consumo por producción pedido #250" haría creer que ese pedido ya descontó sus insumos.
  const motivoConocido = typeof motivo === 'string' && (motivo === 'otro' || Object.keys(MOTIVOS_SALIDA).includes(motivo));
  // ¿el motivo no es de la lista? SÍ: 'hola' · NO: 'vencido'
  if (!motivoConocido) {
    return res.status(400).json({ error: 'Elegí un motivo' });
  }
  let motivoParaGuardar = MOTIVOS_SALIDA[motivo];
  // ¿es "Otro"? SÍ: 'otro' · NO: 'vencido'
  if (motivo === 'otro') {
    let textoOtro = '';
    // ¿vino un texto? SÍ: ' se cayó ' · NO: null o un número
    if (typeof motivo_otro === 'string') {
      textoOtro = motivo_otro.trim();
    }
    const otroInvalido = textoOtro === '' || textoOtro.length > LARGO_MAXIMO_OTRO_MOTIVO;
    // ¿está vacío o es muy largo? SÍ: '' · NO: 'se cayó'
    if (otroInvalido) {
      return res.status(400).json({ error: `Escribí el motivo, de hasta ${LARGO_MAXIMO_OTRO_MOTIVO} caracteres` });
    }
    motivoParaGuardar = 'Otro: ' + textoOtro;
  }

  // 2. Tiene que venir una lista, con al menos un insumo y sin pasarse del máximo
  const listaInvalida = !Array.isArray(items) || items.length === 0 || items.length > MAXIMO_RENGLONES_SALIDA;
  // ¿no es una lista, está vacía o es enorme? SÍ: [] · NO: un renglón
  if (listaInvalida) {
    return res.status(400).json({ error: 'Cargá al menos un insumo' });
  }

  // 3. Cada renglón: un objeto, con el id entero mayor a 0, la cantidad un número mayor a 0 y la unidad un texto
  //    (filter y no find: find devolvería el renglón, y un renglón null parecería "no encontré ninguno")
  const renglonesMalos = items.filter(item => {
    const esObjeto = item && typeof item === 'object' && !Array.isArray(item);
    // ¿no es un objeto? SÍ: null o 'hola' · NO: { id_insumo: 7, … }
    if (!esObjeto) {
      return true;
    }
    const idBien = Number.isInteger(item.id_insumo) && item.id_insumo > 0 && item.id_insumo <= ENTERO_MAXIMO_BASE;
    const cantidadBien = typeof item.cantidad === 'number' && Number.isFinite(item.cantidad) && item.cantidad > 0;
    return !idBien || !cantidadBien || typeof item.unidad !== 'string';
  });
  // ¿hay un renglón mal? SÍ: cantidad -5 · NO: { id_insumo: 7, cantidad: 2, unidad: 'kg' }
  if (renglonesMalos.length > 0) {
    return res.status(400).json({ error: 'Hay un renglón inválido: revisá el insumo, la cantidad y la unidad' });
  }

  try {
    // 4. La unidad de todos los insumos de la lista, en una sola consulta, en un objeto { id: insumo }
    const ids = items.map(item => item.id_insumo);
    const { data: insumos, error: errInsumos } = await supabase
      .from('insumos')
      .select('id, nombre, unidad_medida')
      .in('id', ids);
    if (errInsumos) return errorInterno(res, errInsumos);

    const insumoPorId = {};
    insumos.forEach(insumo => {
      insumoPorId[insumo.id] = insumo;
    });

    // 5. Cada cantidad, en la unidad del insumo. Ej: 2 kg → 2000 g
    //    Se redondea a 3 decimales: en JavaScript, 1.1 × 1000 da 1100.0000000000002 y no pasaría el control de stock
    let errorConversion = '';
    const itemsConvertidos = [];
    items.forEach(item => {
      const insumo = insumoPorId[item.id_insumo];
      // ¿el insumo no existe? SÍ: id 999 · NO: id 7 (return = saltear este y seguir con el siguiente)
      if (!insumo) {
        errorConversion = `El insumo ${item.id_insumo} no existe`;
        return;
      }
      const unidadConocida = item.unidad === insumo.unidad_medida || Object.keys(FACTOR_UNIDAD).includes(item.unidad);
      const conversion = convertirACantidadBase(item.cantidad, item.unidad, insumo.unidad_medida);
      const unidadMala = !unidadConocida || conversion.error;
      // ¿la unidad no existe o no es de su familia? SÍ: 'kg' en un insumo en ml · NO: 'kg' en un insumo en g
      if (unidadMala) {
        errorConversion = `No se puede sacar "${insumo.nombre}" en esa unidad: se mide en ${insumo.unidad_medida}`;
        return;
      }
      itemsConvertidos.push({ id_insumo: item.id_insumo, cantidad: Math.round(conversion.cantidadBase * 1000) / 1000 });
    });
    // ¿alguno falló? SÍ: un insumo que no existe · NO: se pudieron convertir todos
    if (errorConversion) {
      return res.status(400).json({ error: errorConversion });
    }

    // 6. Se guarda en la base: revisa de nuevo, bloquea los insumos, controla el stock y guarda todo o nada
    const { data, error } = await supabase.rpc('registrar_salida', {
      p_id_usuario: req.usuario.id,
      p_motivo:     motivoParaGuardar,
      p_items:      itemsConvertidos
    });
    if (error) return errorInterno(res, error);

    // ok: false = no se guardó nada (no alcanza el stock, insumo inactivo, etc.)
    const noSeGuardo = !data || !data.ok;
    // ¿la base dijo que no? SÍ: no alcanza el stock · NO: se guardó
    if (noSeGuardo) {
      let mensaje = 'No se pudo registrar la salida';
      // ¿dijo por qué? SÍ: 'No alcanza "Carne"…' · NO: vino vacío
      if (data && data.error) {
        mensaje = data.error;
      }
      return res.status(400).json({ error: mensaje });
    }

    res.status(201).json({ ok: true, insumos: data.insumos });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API STOCK DE VIANDAS (PRODUCCIÓN)
   Viandas ya cocinadas guardadas en stock (productos.stock_heladera).
   El descarte y el "Hecho" (sql/heladera.sql) y los pedidos a cocina
   (sql/Produccion.sql) se hacen en funciones de la base, en una sola transacción.
   ====================================================== */

const ROLES_HELADERA = [6, 5, 1, 2]; // administradores, dueño y cocinero
const LARGO_MAXIMO_MOTIVO_VIANDA = 200;

const MAXIMO_PLATOS_PEDIDO = 100;

// Cantidad de viandas: entero mayor a 0 (o mayor o igual a 0 si permitirCero).
// Devuelve el número, o null si no es válida.
function leerCantidadViandas(valor, permitirCero) {
  if (typeof valor !== 'number' && typeof valor !== 'string') return null;
  if (String(valor).trim() === '') return null;
  const cantidad = Number(valor);
  let minimo = 1;
  if (permitirCero) minimo = 0;
  if (!Number.isInteger(cantidad) || cantidad < minimo || cantidad > ENTERO_MAXIMO_BASE) return null;
  return cantidad;
}

// ─────────────────────────────────────────────────────────────────────────────
// leerItemsViandas → controla la lista de platos de un pedido a cocina y la deja limpia
// ENTRADA: items, lo que mandó el navegador: [{ id_producto, cantidad }] (hasta 100 renglones),
//          con cantidades enteras mayores o iguales a 0 y al menos una mayor a 0
// SALIDA:  { items } limpia (platos repetidos sumados, sin los que quedan en 0, ordenada por id_producto)
//          o { error } con un mensaje para mostrar (la ruta responde 400)
// Ej: [{ id_producto: 7, cantidad: 2 }, { id_producto: 3, cantidad: 0 }, { id_producto: 7, cantidad: 1 }]
//     → { items: [{ id_producto: 7, cantidad: 3 }] }
// La usa solo POST /api/ordenes-produccion.
// ─────────────────────────────────────────────────────────────────────────────
function leerItemsViandas(items) {
  if (!Array.isArray(items) || items.length === 0) {              // tiene que ser una lista con algo adentro
    return { error: 'La lista de platos está vacía' };            // si no: error
  }
  if (items.length > MAXIMO_PLATOS_PEDIDO) {                      // hasta 100 renglones
    return { error: `Un pedido admite hasta ${MAXIMO_PLATOS_PEDIDO} platos` };  // si no: error
  }

  const cantidadPorPlato = {};                                    // { id_producto: cantidad sumada }
  let error = null;                                               // el primer error que se encuentre (null = ninguno)
  items.forEach(item => {                                         // por cada renglón...
    if (error) return;                                            // (return = saltear: ya hubo un error, los demás no se miran)
    if (!item || typeof item !== 'object') {                      // ...tiene que ser un objeto
      error = 'La lista de platos es inválida';                   // si no: se anota el error
      return;                                                     // (return = saltear este renglón)
    }
    const idProducto = Number(item.id_producto);                  // ...el número de plato
    if (!Number.isInteger(idProducto) || idProducto <= 0) {       // ...entero mayor a 0
      error = 'Hay un plato con un identificador inválido';       // si no: se anota el error
      return;                                                     // (return = saltear este renglón)
    }
    const cantidad = leerCantidadViandas(item.cantidad, true);    // ...la cantidad: entero mayor o igual a 0 (null si no)
    if (cantidad === null) {                                      // si no es válida...
      error = 'Cada cantidad tiene que ser un número entero mayor o igual a 0';  // ...se anota el error
      return;                                                     // (return = saltear este renglón)
    }
    const sumada = (cantidadPorPlato[idProducto] || 0) + cantidad;  // ...se suma a lo que ya tenía ese plato
    if (sumada > ENTERO_MAXIMO_BASE) {                            // no puede pasar el tope de la base
      error = 'La cantidad de un plato es demasiado grande';      // si pasa: se anota el error
      return;                                                     // (return = saltear este renglón)
    }
    cantidadPorPlato[idProducto] = sumada;                        // se guarda la suma
  });
  if (error) return { error };                                    // hubo un error: se devuelve ese

  // La lista limpia: un renglón por plato con cantidad mayor a 0.
  // Object.keys da los números de plato que tiene el objeto. Ej: { 7: 3, 3: 0 } → ['3', '7']
  const limpios = [];                                             // arranca vacía
  Object.keys(cantidadPorPlato).forEach(id => {                   // por cada plato...
    const cantidad = cantidadPorPlato[id];                        // ...su cantidad sumada
    if (cantidad === 0) return;                                   // (return = saltear este plato: quedó en 0)
    limpios.push({ id_producto: Number(id), cantidad: cantidad }); // ...se agrega a la lista
  });
  limpios.sort((a, b) => a.id_producto - b.id_producto);          // ordenada por número de plato, de menor a mayor

  if (limpios.length === 0) {                                     // si todos quedaron en 0...
    return { error: 'Cargá al menos un plato con cantidad mayor a 0' };  // ...error
  }
  return { items: limpios };                                      // la lista limpia
}

// Motivo: texto opcional de hasta 200 caracteres. Devuelve { motivo } o { error }.
function leerMotivoVianda(valor, obligatorio) {
  if (valor == null || (typeof valor === 'string' && valor.trim() === '')) {
    if (obligatorio) return { error: 'El motivo es obligatorio' };
    return { motivo: null };
  }
  if (typeof valor !== 'string' || valor.length > LARGO_MAXIMO_MOTIVO_VIANDA) {
    return { error: `El motivo admite hasta ${LARGO_MAXIMO_MOTIVO_VIANDA} caracteres` };
  }
  return { motivo: valor.trim() };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/viandas-stock → los platos activos con sus viandas (pantalla Producción)
// ENTRADA: nada (solo el usuario logueado, con rol 6, 5, 1 o 2)
// SALIDA:  una lista con un objeto por plato activo:
//          { id, nombre, descripcion, stock_heladera, reservadas, en_heladera, stock_minimo, id_plan, plan_nombre, plan_activo, tiene_receta }
//            descripcion    = la frase corta del plato ('' si no tiene): la tabla la muestra debajo del nombre
//            stock_heladera = las LIBRES: las que se pueden vender
//            reservadas     = las que ya son de un pedido en 1, 2 o 3 (todavía no se entregó)
//            en_heladera    = libres + reservadas: lo que hay de verdad en la heladera
//          Ej: fideos con 61 libres y un pedido de 10 fideos en estado 2 →
//              { nombre: 'fideos', stock_heladera: 61, reservadas: 10, en_heladera: 71, stock_minimo: 5, ... }
// La ventana "Pedir a cocina" arma su lista de planes con plan_nombre y plan_activo (así no necesita /api/planes).
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/viandas-stock', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  try {
    // 1. Los platos activos, con su plan y los insumos de su receta
    const { data: platos, error: errPlatos } = await supabase     // pide a la base...
      .from('productos')                                          // ...la tabla de platos
      .select('id, nombre, codigo_plato, descripcion, stock_heladera, stock_minimo, id_plan, planes ( nombre, activo ), producto_insumo ( id_insumo )')  // el plato (con su código y su descripción), su plan y su receta
      .eq('activo', true)                                         // solo los activos
      .order('nombre', { ascending: true });                      // ordenados por nombre
    if (errPlatos) return errorInterno(res, errPlatos);           // si falló la base: 500 con un mensaje simple

    // 2. Las reservadas: los platos de pedidos en 1, 2, 6 o 3 que salieron de la heladera.
    //    Se suma cantidad_de_heladera (NO cantidad): un personalizado tiene 0, porque no salió de la heladera.
    //    "pedidos!inner" = trae solo los renglones cuyo pedido cumple el filtro de estado de abajo.
    //    (05/11) Con el 6 "Por armar": esas viandas siguen en la heladera hasta que se arma la bandeja.
    const { data: renglones, error: errRenglones } = await supabase  // pide a la base...
      .from('pedido_detalles')                                    // ...los platos de los pedidos
      .select('id_producto, cantidad_de_heladera, pedidos!inner ( id_estado )')  // el plato, cuántas salieron de la heladera y el estado de su pedido
      .gt('cantidad_de_heladera', 0)                              // solo los renglones que sacaron viandas de la heladera
      .in('pedidos.id_estado', [1, 2, ESTADO_POR_ARMAR, 3]);      // de pedidos que todavía no se entregaron ni se anularon
    if (errRenglones) return errorInterno(res, errRenglones);     // si falló la base: 500

    // 3. Las reservadas de cada plato, en un objeto { id_producto: viandas }.
    //    Ej: [{ id_producto: 7, cantidad_de_heladera: 8 }, { id_producto: 7, cantidad_de_heladera: 10 }] → { 7: 18 }
    const reservadasPorPlato = {};                                // arranca vacío
    (renglones || []).forEach(renglon => {                        // por cada renglón...
      const yaSumadas = reservadasPorPlato[renglon.id_producto] || 0;  // ...lo que ya tenía ese plato (0 la primera vez)
      reservadasPorPlato[renglon.id_producto] = yaSumadas + Number(renglon.cantidad_de_heladera);  // ...más las de este renglón
    });

    // 4. La respuesta: un objeto por plato
    const resultado = [];                                         // la lista que se devuelve
    (platos || []).forEach(plato => {                             // por cada plato activo...
      const planNombre = plato.planes ? plato.planes.nombre : null;           // el nombre de su plan (null si no tiene)
      const planActivo = plato.planes ? Boolean(plato.planes.activo) : false; // si su plan está activo
      const libres = Number(plato.stock_heladera || 0);           // las que se pueden vender
      const reservadas = reservadasPorPlato[plato.id] || 0;       // las de pedidos sin entregar (0 si no hay)
      const tieneReceta = Array.isArray(plato.producto_insumo) && plato.producto_insumo.length > 0;  // si tiene al menos un insumo
      resultado.push({                                            // se agrega a la respuesta:
        id:             plato.id,                                 // número del plato
        nombre:         plato.nombre,                             // su nombre
        codigo_plato:   plato.codigo_plato || null,               // su código (ej: "F3"; 28/10)
        descripcion:    plato.descripcion || '',                  // su descripción ('' si no tiene)
        stock_heladera: libres,                                  // las libres
        reservadas:     reservadas,                               // las reservadas
        en_heladera:    libres + reservadas,                      // lo que hay de verdad en la heladera
        stock_minimo:   Number(plato.stock_minimo || 0),          // el mínimo (0 = sin control)
        id_plan:        plato.id_plan,                            // número de su plan
        plan_nombre:    planNombre,                               // nombre de su plan
        plan_activo:    planActivo,                               // si su plan está activo
        tiene_receta:   tieneReceta                               // si tiene receta
      });
    });

    res.json(resultado);                                          // se manda la lista
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple (el detalle va al log)
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/viandas-stock/:id/minimo → cambia el stock mínimo de un plato (pantalla Producción)
// ENTRADA: el número de plato en la ruta y { stock_minimo } en el body: un entero de 0 a 9999 (0 = "sin control")
// SALIDA:  { mensaje, id, stock_minimo } · 400 si un dato es inválido · 404 si el plato no existe o está desactivado · 500
// Ej: PUT /api/viandas-stock/7/minimo con { stock_minimo: 20 } → { mensaje: 'Mínimo actualizado', id: 7, stock_minimo: 20 }
// Solo lo cambian administradores y dueño (roles 6, 5 y 1). El cocinero lo ve, pero no lo puede cambiar.
// ─────────────────────────────────────────────────────────────────────────────
const ROLES_CAMBIAN_MINIMO = [6, 5, 1];                           // quiénes pueden cambiar el mínimo
const MINIMO_MAXIMO = 9999;                                       // el mínimo más alto que se acepta

app.put('/api/viandas-stock/:id/minimo', requireAuth, requireRol(...ROLES_CAMBIAN_MINIMO), async (req, res) => {
  const idProducto = Number(req.params.id);                       // el número de plato, de la ruta
  const idInvalido = !Number.isInteger(idProducto) || idProducto <= 0 || idProducto > ENTERO_MAXIMO_BASE;  // tiene que ser un entero mayor a 0
  if (idInvalido) return res.status(400).json({ error: 'ID de plato inválido' });  // si no: 400

  const minimo = leerCantidadViandas(req.body?.stock_minimo, true);  // el mínimo nuevo: entero mayor o igual a 0 (null si no es válido)
  const minimoInvalido = minimo === null || minimo > MINIMO_MAXIMO;  // vacío, con decimales, negativo o más de 9999
  if (minimoInvalido) return res.status(400).json({ error: `El mínimo tiene que ser un número entero de 0 a ${MINIMO_MAXIMO}` });

  try {
    const { data, error } = await supabase                        // pide a la base...
      .from('productos')                                          // ...en la tabla de platos...
      .update({ stock_minimo: minimo })                           // ...que cambie el mínimo...
      .eq('id', idProducto)                                       // ...de este plato...
      .eq('activo', true)                                         // ...solo si está activo (los desactivados no se tocan)...
      .select('id, stock_minimo')                                 // ...y devuelva cómo quedó
      .maybeSingle();                                             // una fila o ninguna (ninguna = no existe o está desactivado)
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!data) return res.status(404).json({ error: 'El plato no existe o está desactivado' });  // no cambió ninguna fila: 404

    res.json({ mensaje: 'Mínimo actualizado', id: data.id, stock_minimo: data.stock_minimo });  // listo: cómo quedó
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/viandas-stock/descarte → descarta viandas libres de la heladera (DESCARTAR: "Descartar" de Producción)
// ENTRADA: body { id_producto, cantidad, motivo }: plato, entero mayor a 0 y motivo obligatorio (hasta 200).
//          El usuario sale del token.
// SALIDA:  { mensaje: 'Descarte registrado', id_movimiento, stock_heladera } · 400 dato inválido
//          · 409 si la base no lo acepta (no hay tantas libres, no existe) · 500
// Ej: { id_producto: 7, cantidad: 2, motivo: 'vencidas' } → { stock_heladera: 69 } (fideos 71 → 69).
//     Con 80 → 409 'En la heladera hay 71 viandas de «fideos»: no se pueden descartar 80'.
// La base (descartar_viandas, sql/heladera.sql) resta y anota el renglón "descarte" todo junto. No toca insumos.
// Paso H9: misma entrada, misma salida y mismos mensajes. El número de plato ahora también tiene que ser
// mayor a 0 y entrar en la base (antes "-3" llegaba a la base y volvía "El plato no existe"; ahora es un 400).
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/viandas-stock/descarte', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  // 1. El plato: entero, mayor a 0 y que entre en la base
  const idProducto = Number(req.body?.id_producto);
  const idInvalido = !Number.isInteger(idProducto) || idProducto <= 0 || idProducto > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de plato inválido' });

  // 2. La cantidad: entero mayor a 0
  const cantidad = leerCantidadViandas(req.body?.cantidad);
  if (cantidad === null) return res.status(400).json({ error: 'La cantidad tiene que ser un número entero mayor a 0' });

  // 3. El motivo: obligatorio, hasta 200 caracteres
  const lecturaMotivo = leerMotivoVianda(req.body?.motivo, true);
  if (lecturaMotivo.error) return res.status(400).json({ error: lecturaMotivo.error });

  try {
    // 4. La base descarta, todo junto o nada (vuelve a controlar todo)
    const { data, error } = await supabase.rpc('descartar_viandas', {
      p_id_producto: idProducto,                                  // qué plato
      p_cantidad:    cantidad,                                    // cuántas
      p_id_usuario:  req.usuario.id,                              // quién (del token)
      p_motivo:      lecturaMotivo.motivo                         // por qué
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // ok: false = no se guardó nada (no hay tantas libres, el plato no existe…). El mensaje es el de la base.
    if (!data || !data.ok) return res.status(409).json({ error: data?.error || 'No se pudo registrar el descarte' });

    // 5. Listo: el renglón nuevo y cuántas libres quedaron
    res.json({ mensaje: 'Descarte registrado', id_movimiento: data.id_movimiento, stock_heladera: data.stock_heladera });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ------------------------------------------------------
   PEDIDOS A COCINA (sql/Produccion.sql)
   En la base se llaman órdenes de producción; en pantalla, "pedidos a cocina".
   ------------------------------------------------------ */

const ROLES_PIDEN_COCINA = [6, 5, 1]; // administradores y dueño. El cocinero no pide, cocina.

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/ordenes-produccion → crea un pedido a cocina (botón "Enviar a cocina" de Producción)
// ENTRADA: body { fecha_para: 'AAAA-MM-DD', items: [{ id_producto, cantidad }] }. El usuario sale del token.
// SALIDA:  { mensaje, id_orden } · 400 si un dato está mal o la base no lo acepta (fecha pasada, plato inactivo…) · 500
// Ej: { fecha_para: '2026-10-16', items: [{ id_producto: 7, cantidad: 10 }] } → { mensaje: 'Pedido a cocina creado', id_orden: 10 }
// La base (crear_orden_produccion, en sql/Produccion.sql) guarda el pedido y sus platos todo junto o nada.
// Solo piden administradores y dueño (roles 6, 5 y 1): el cocinero no pide, cocina.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/ordenes-produccion', requireAuth, requireRol(...ROLES_PIDEN_COCINA), async (req, res) => {
  const fechaPara = leerFechaPara(req.body.fecha_para);           // la fecha: "AAAA-MM-DD" que exista de verdad (null si no)
  if (fechaPara === null) return res.status(400).json({ error: 'La fecha del pedido es inválida' });  // si no es válida: 400
  const lectura = leerItemsViandas(req.body.items);               // la lista de platos, controlada y limpia
  if (lectura.error) return res.status(400).json({ error: lectura.error });  // si algo está mal: 400 con el motivo

  try {
    const { data, error } = await supabase.rpc('crear_orden_produccion', {  // llama a la función de la base con...
      p_id_usuario: req.usuario.id,                               // ...quién pide (del token, nunca del body)
      p_fecha_para: fechaPara,                                    // ...para cuándo
      p_items:      lectura.items                                 // ...qué platos y cuántos
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500 con un mensaje simple

    // ok: false = la base no guardó nada (fecha pasada, plato inactivo, etc.): 400 con el mensaje de la base
    // (?. = "si vino data, su error"; || = si no mandó ninguno, este)
    if (!data || !data.ok) return res.status(400).json({ error: data?.error || 'No se pudo crear el pedido a cocina' });

    res.json({ mensaje: 'Pedido a cocina creado', id_orden: data.id_orden });  // listo: el número del pedido a cocina
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pedir-cocina/faltantes → (27/10) ¿qué insumos faltarían con este pedido a cocina? SOLO LEE: no guarda nada
// ENTRADA: body { items: [{ id_producto, cantidad }] } (lo que se está por pedir; los mismos controles que al crearlo)
// SALIDA:  { faltantes: [{ nombre, unidad, tenes, necesitas, falta, texto }] } ([] si alcanza todo) · 400 lista inválida · 500
// Ej: 10 fideos con 4 ya pedidos sin hacer y 1 "sin sal" en un pedido en 2 (300 g de harina c/u, hay 2000)
//     → necesitás 300 × (10 + 4 + 1) = 4500 → { faltantes: [{ nombre: 'Harina', tenes: 2000, necesitas: 4500, falta: 2500, … }] }
// Cuenta también lo que ya está pedido y no gastó insumos (leerComprometido), si no el aviso mentiría con varios
// pedidos abiertos. Solo avisa de los insumos que usa este pedido. Es POST (y no GET) para controlar la lista igual
// que al crear el pedido (leerItemsViandas). Es un aviso: el pedido se puede enviar igual.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/pedir-cocina/faltantes', requireAuth, requireRol(...ROLES_PIDEN_COCINA), async (req, res) => {
  // 1. La lista de platos, controlada y limpia (la misma de POST /api/ordenes-produccion)
  const lectura = leerItemsViandas(req.body?.items);
  if (lectura.error) return res.status(400).json({ error: lectura.error });

  try {
    // 2. Lo que se está por pedir, por plato. Ej: { 7: 10 }
    const nuevoPorPlato = {};
    lectura.items.forEach(item => { nuevoPorPlato[item.id_producto] = item.cantidad; });

    // 3. Lo que ya está pedido y no gastó insumos
    const comprometido = await leerComprometido();
    if (comprometido.error) return errorInterno(res, comprometido.error);

    // 4. Las recetas y el stock de todos esos platos (los nuevos y los comprometidos), sin repetir
    const idsPlatos = [...new Set(Object.keys(nuevoPorPlato).concat(Object.keys(comprometido.porPlato)).map(Number))];
    const datosInsumos = await leerRecetasEInsumos(idsPlatos);
    if (datosInsumos.error) return errorInterno(res, datosInsumos.error);

    // 5. Lo que faltaría
    const faltantes = calcularFaltantes(nuevoPorPlato, datosInsumos, comprometido.porPlato);
    res.json({ faltantes: faltantes.map(f => ({ nombre: f.nombre, unidad: f.unidad, tenes: f.tenes, necesitas: f.necesitas, falta: f.falta, texto: f.texto })) });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/ordenes-produccion/pendientes → los platos pedidos a cocina que todavía no están hechos
//                                         ("Pendientes de cocina" de Producción y "Para stock" de Tareas de Cocina)
// ENTRADA: nada (el usuario logueado). Un cocinero (rol 2) ve los que le tocan (cocinero del plato o, si no tiene,
//          principal o suplente del plan) y los que no tienen a nadie. Los demás roles ven todo.
// SALIDA:  [{ id, id_cocinero, id_orden, fecha_para, fecha_pedido, pidio, plato, plan, cantidad, cocinero }], ordenados
//          por fecha_para, número de pedido a cocina y plato · 500
// Ej: [{ id: 21, id_orden: 9, fecha_para: '2026-10-16', fecha_pedido: '2026-10-15T13:05:00+00:00', pidio: 'Mauri',
//        plato: 'fideos', plan: 'Mantenimiento', cantidad: 2, cocinero: 'Ana López' }]
// El id_cocinero del renglón es solo para mostrar (agrupar por cocinero).
// 28/10 (Tareas de Cocina nueva): se suman fecha_pedido (cuándo se pidió) y pidio (quién lo pidió), solo para mostrar.
// 28/10 (código de plato): también el codigo_plato de cada plato (ej: "F3").
// 27/10 (avisos de insumos): cada plato trae id_producto y faltantes: ['700 g de Carne'] (lo que le falta para
// cocinarlo ahora, contra el stock de hoy; [] si alcanza). Tareas de Cocina y Producción lo marcan en rojo.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/ordenes-produccion/pendientes', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  try {
    // 1. Los platos de pedidos a cocina sin hacer, con su pedido (y quién lo pidió), su plato, su plan y su cocinero
    const { data, error } = await supabase                        // pide a la base...
      .from('orden_produccion_detalles')                          // ...los platos de los pedidos a cocina...
      .select(`
        id, id_producto, cantidad, id_cocinero,
        ordenes_produccion ( id, fecha_para, fecha_pedido, pidio:usuarios!id_usuario ( nombre, apellido ) ),
        productos ( nombre, codigo_plato, id_cocinero, planes ( nombre, id_cocinero, id_cocinero_suplente ) ),
        cocinero:usuarios!id_cocinero ( nombre, apellido )
      `)                                                          // ...con su pedido, plato, plan y cocinero...
      .eq('hecho', false);                                        // ...los que no están hechos
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // 2. Un objeto por plato (el cocinero ve solo lo suyo y lo que no tiene a nadie)
    const esCocinero = Number(req.usuario.rol) === 2;             // si el que mira es un cocinero
    const resultado = [];                                         // la lista que se devuelve
    (data || []).forEach(detalle => {                             // por cada plato pendiente...
      const loPuedeVer = Boolean(detalle.productos) && platoVisibleParaCocinero(detalle.productos, req.usuario.id);  // ¿es suyo o no tiene cocinero?
      const ocultoAlCocinero = esCocinero && !loPuedeVer;         // un cocinero no ve los platos de otro cocinero
      if (ocultoAlCocinero) return;                               // (return = saltear este plato y seguir con el siguiente)
      const plato = detalle.productos ? detalle.productos.nombre : null;                 // el nombre del plato (null si no vino)
      const plan = detalle.productos?.planes ? detalle.productos.planes.nombre : null;   // el de su plan (?. = "si vino el plato, su plan")
      const asignado = detalle.cocinero;                          // el cocinero asignado (o null)
      const cocinero = asignado ? ((asignado.nombre || '') + ' ' + (asignado.apellido || '')).trim() : null;  // "Ana López" (trim saca el espacio de más)
      const quienPidio = detalle.ordenes_produccion.pidio;        // el usuario que hizo el pedido a cocina (o null)
      const pidio = quienPidio ? ((quienPidio.nombre || '') + ' ' + (quienPidio.apellido || '')).trim() : null;  // "Mauri"
      resultado.push({                                            // se agrega a la respuesta:
        id:           detalle.id,                                 // número del renglón (el botón "Hecho" lo usa)
        id_cocinero:  detalle.id_cocinero,                        // para agrupar por cocinero
        id_orden:     detalle.ordenes_produccion.id,              // número del pedido a cocina
        fecha_para:   detalle.ordenes_produccion.fecha_para,      // para cuándo
        fecha_pedido: detalle.ordenes_produccion.fecha_pedido,    // cuándo se pidió (solo para mostrar)
        pidio:        pidio,                                      // quién lo pidió (solo para mostrar)
        plato:       plato,                                       // el plato
        codigo_plato: detalle.productos ? detalle.productos.codigo_plato : null,  // su código (ej: "F3"; 28/10)
        plan:        plan,                                        // su plan
        cantidad:    detalle.cantidad,                            // cuántas viandas
        cocinero:    cocinero,                                    // quién lo cocina
        id_producto: detalle.id_producto                          // (27/10) para calcular sus faltantes
      });
    });

    // 2b. (27/10) Lo que le falta a cada plato para cocinarlo AHORA: su receta × sus viandas contra el stock de hoy
    //     (lo mismo que descuenta producir_viandas al tocar "Hecho"). Ej: faltantes: ['700 g de Carne'] ([] si alcanza)
    const idsPlatosPendientes = [...new Set(resultado.map(renglon => renglon.id_producto))];   // sin repetir
    const datosInsumos = await leerRecetasEInsumos(idsPlatosPendientes);   // 2 consultas para todos los platos
    if (datosInsumos.error) return errorInterno(res, datosInsumos.error);
    resultado.forEach(renglon => {
      const viandas = { [renglon.id_producto]: Number(renglon.cantidad) };   // ej: { 7: 2 } ([…] = la clave es el número del plato)
      renglon.faltantes = calcularFaltantes(viandas, datosInsumos).map(faltante => faltante.texto);
    });

    // 3. Por fecha_para, después por número de pedido a cocina y después por plato. Supabase no ordena
    //    la lista principal por columnas de otra tabla, así que se ordena acá ("AAAA-MM-DD" se compara como texto).
    //    sort recibe una función que compara dos renglones: negativo = a va antes, positivo = b va antes.
    resultado.sort((a, b) => {
      if (a.fecha_para !== b.fecha_para) return a.fecha_para.localeCompare(b.fecha_para);  // primero lo más urgente
      if (a.id_orden !== b.id_orden) return a.id_orden - b.id_orden;                      // después por pedido a cocina
      return (a.plato || '').localeCompare(b.plato || '', 'es');                          // y por nombre del plato
    });

    res.json(resultado);                                          // la lista
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/ordenes-produccion/detalles/:id/hecho → la cocina terminó un plato de un pedido a cocina (PRODUCIR)
// ENTRADA: el número del renglón del pedido a cocina en la dirección. El usuario sale del token.
//          27/10: body { aunque_falten_insumos: true } = el cocinero confirmó "Sí, las cociné" aunque faltan insumos.
// SALIDA:  { mensaje: 'Plato marcado como hecho', stock_heladera, avisos } · 400 número inválido
//          · 27/10: 409 { error: 'Faltan 700 g de Carne.', faltantes, necesita_confirmar: true } si faltan y no confirmó
//          · 403 un cocinero que no tiene ese plato · 404 no existe (cocinero) · 409 ya estaba hecho o no existe · 500
// Ej: "Pedido a cocina #9: 2 fideos" → { stock_heladera: 73, avisos: [] } (fideos 71 → 73, harina −600 g, huevo −4 u).
//     Si el huevo no alcanza → se marca igual y vuelve el aviso { tipo: 'insumo_corto', nombre: 'Huevo', falta: 39, … }.
// Lo hace la base (producir_viandas, sql/heladera.sql), todo junto. Un cocinero solo marca lo que le corresponde.
// Paso H9: misma entrada, misma salida y mismos mensajes; solo se ordenó con pasos y comentarios.
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/ordenes-produccion/detalles/:id/hecho', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  // 1. El renglón: entero, mayor a 0 y que entre en la base
  const idDetalle = Number(req.params.id);
  const idInvalido = !Number.isInteger(idDetalle) || idDetalle <= 0 || idDetalle > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de plato del pedido inválido' });

  try {
    // 2. Un cocinero solo marca lo que le corresponde (los demás roles, cualquiera).
    //    El plato se busca solo si es un cocinero ("condición ? await … : …" = solo se consulta si hace falta).
    const esCocinero = Number(req.usuario.rol) === 2;
    const consultaDetalle = esCocinero
      ? await supabase
        .from('orden_produccion_detalles')
        .select('id, productos ( id_cocinero, planes ( id_cocinero, id_cocinero_suplente ) )')
        .eq('id', idDetalle)
        .maybeSingle()
      : { data: null, error: null };
    if (consultaDetalle.error) return errorInterno(res, consultaDetalle.error);
    const detalle = consultaDetalle.data;                         // el renglón (solo si es un cocinero)
    const noExiste = esCocinero && !detalle;                      // el cocinero pidió un renglón que no existe
    if (noExiste) return res.status(404).json({ error: 'El plato del pedido no existe' });
    const noLeCorresponde = esCocinero && (!detalle.productos || !platoVisibleParaCocinero(detalle.productos, req.usuario.id));
    if (noLeCorresponde) return res.status(403).json({ error: 'Este plato no te corresponde' });

    // 2b. (27/10) LA RED: si faltan insumos, primero se pregunta. Sin { aunque_falten_insumos: true } (el "Sí, las
    //     cociné" de la pantalla) responde 409 con lo que falta y NO toca nada. Con true, sigue como siempre
    //     (producir_viandas no frena: deja el insumo en negativo). Quién confirmó queda en el renglón "produccion" (token).
    //     Si el renglón no existe o ya está hecho, no se calcula: lo dice la base en el paso 3, como siempre.
    //     "condición ? await … : …" = solo se consulta si hace falta.
    const revisarInsumos = req.body?.aunque_falten_insumos !== true;
    const consultaRenglon = revisarInsumos
      ? await supabase.from('orden_produccion_detalles').select('id_producto, cantidad, hecho').eq('id', idDetalle).maybeSingle()
      : { data: null, error: null };
    if (consultaRenglon.error) return errorInterno(res, consultaRenglon.error);
    const renglon = consultaRenglon.data;                         // el renglón (null si no existe o no se revisa)
    const hayQueCalcular = Boolean(renglon) && !renglon.hecho;
    const datosInsumos = hayQueCalcular ? await leerRecetasEInsumos([renglon.id_producto]) : { recetas: [], insumoPorId: {} };
    if (datosInsumos.error) return errorInterno(res, datosInsumos.error);
    const viandas = hayQueCalcular ? { [renglon.id_producto]: Number(renglon.cantidad) } : {};
    const faltantes = calcularFaltantes(viandas, datosInsumos).map(faltante => faltante.texto);   // ej: ['700 g de Carne']
    if (faltantes.length > 0) {
      return res.status(409).json({ error: 'Faltan ' + unirConY(faltantes) + '.', faltantes: faltantes, necesita_confirmar: true });
    }

    // 3. La base produce, todo junto o nada: viandas a la heladera, insumos y renglón "produccion"
    const { data, error } = await supabase.rpc('producir_viandas', {
      p_id_detalle: idDetalle,                                    // qué renglón del pedido a cocina
      p_id_usuario: req.usuario.id                                // quién toca "Hecho" (del token)
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // ok: false = no se hizo nada (no existe o ya estaba hecho): 409 con el mensaje de la base
    if (!data || !data.ok) return res.status(409).json({ error: data?.error || 'No se pudo marcar el plato como hecho' });

    // 4. Listo: cuántas hay ahora y los avisos (si faltó un insumo o el plato no tiene receta)
    const avisos = Array.isArray(data.avisos) ? data.avisos : [];  // la lista de avisos (vacía si no vino)
    res.json({ mensaje: 'Plato marcado como hecho', stock_heladera: data.stock_heladera, avisos: avisos });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/ordenes-produccion/detalles/:id → borra un plato de un pedido a cocina que TODAVÍA NO SE HIZO
//                                              (botón "Eliminar" de Tareas de Cocina → Para stock, solo el admin)
// ENTRADA: el número del renglón en la dirección
// SALIDA:  200 { mensaje, renglon: { id, cantidad, fecha_para… } } · 400 número inválido · 404 no existe
//          · 409 si ya se cocinó ("Hecho") · 500
// Ej: DELETE /api/ordenes-produccion/detalles/21 (50 fideos para mañana, sin hacer) → { mensaje: 'Producción eliminada' }
//     el mismo, ya marcado Hecho → 409 'Ya se cocinó: no se puede eliminar'
// (11/11, con el OK de Mauri) Se BORRA porque, sin hacer, el renglón no tocó nada: la heladera no sumó viandas
// y no se gastaron insumos. Uno hecho NO se borra nunca (eso sí cambió la heladera y los insumos).
// Solo borra el renglón (una tabla). Si el pedido a cocina queda sin platos, su cabecera queda vacía: no se ve en ninguna pantalla.
// ─────────────────────────────────────────────────────────────────────────────
app.delete('/api/ordenes-produccion/detalles/:id', requireAuth, requireRol(...ROLES_PIDEN_COCINA), async (req, res) => {
  // 1. El renglón: entero, mayor a 0 y que entre en la base
  const idDetalle = Number(req.params.id);
  const idInvalido = !Number.isInteger(idDetalle) || idDetalle <= 0 || idDetalle > ENTERO_MAXIMO_BASE;
  if (idInvalido) { // ¿el número no sirve? SÍ: 'abc', '-3' · NO: '21'
    return res.status(400).json({ error: 'Número de producción inválido' });
  }

  try {
    // 2. El renglón tiene que existir y NO estar hecho
    const { data: renglon, error: errLectura } = await supabase
      .from('orden_produccion_detalles')
      .select('id, hecho')
      .eq('id', idDetalle)
      .maybeSingle();
    if (errLectura) { // ¿falló la base? SÍ: 500 · NO: sigue
      return errorInterno(res, errLectura);
    }
    if (!renglon) { // ¿no existe? SÍ: el 999999 · NO: el 21
      return res.status(404).json({ error: 'La producción no existe' });
    }
    if (renglon.hecho) { // ¿ya se cocinó? SÍ: tocaron "Hecho" → no se borra · NO: sin hacer → sigue
      return res.status(409).json({ error: 'Ya se cocinó: no se puede eliminar' });
    }

    // 3. Se borra, SOLO si sigue sin hacer (.eq('hecho', false)): si justo la cocina tocó "Hecho" en el medio,
    //    no se borra nada y se avisa
    const { data: borrado, error } = await supabase
      .from('orden_produccion_detalles')
      .delete()
      .eq('id', idDetalle)
      .eq('hecho', false)
      .select('id, cantidad')
      .maybeSingle();
    if (error) { // ¿falló la base? SÍ: 500 · NO: sigue
      return errorInterno(res, error);
    }
    if (!borrado) { // ¿no borró nada? SÍ: lo marcaron Hecho justo ahora · NO: se borró
      return res.status(409).json({ error: 'Ya se cocinó: no se puede eliminar' });
    }

    res.json({ mensaje: 'Producción eliminada', renglon: borrado });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/ordenes-produccion/hechos-hoy → lo que la cocina marcó "Hecho" hoy (panel "Hecho hoy" de Producción)
// ENTRADA: el usuario logueado. Un cocinero (rol 2) ve solo sus platos y los que no tienen cocinero.
//          (09/12) ?fecha=AAAA-MM-DD opcional: lo hecho ESE día (Resumen del turno). Sin fecha: hoy.
// SALIDA:  [{ id, id_orden, plato, plan, cantidad, marcado_por, fecha_hecho }], del más nuevo al más viejo · 400 fecha inválida
//          28/10 (código de plato): cada uno trae también su codigo_plato (ej: "F3").
// Ej: [{ id: 21, id_orden: 9, plato: 'fideos', plan: 'Mantenimiento', cantidad: 2, marcado_por: 'Ana López', fecha_hecho: '2026-10-15T17:32:00+00:00' }]
// "Hoy" es el día de Argentina (de 00:00 a 24:00 en -03:00; no hay horario de verano), sin importar la hora del servidor.
// Quién lo marcó sale del renglón "produccion" del cuaderno que generó ese "Hecho".
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/ordenes-produccion/hechos-hoy', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  // 1. El día que se mira y el siguiente, en Argentina, como "AAAA-MM-DD".
  //    (09/12) ?fecha=AAAA-MM-DD es opcional (la usa el Resumen del turno para ver otro día). Sin fecha: hoy, como siempre.
  let hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());  // "en-CA" escribe AAAA-MM-DD. Ej: '2026-10-15'
  const vinoFecha = req.query.fecha !== undefined;                // ¿pidieron otro día?
  // ¿vino una fecha? SÍ: ?fecha=2026-12-08 · NO: sin nada (Producción)
  if (vinoFecha) {
    hoy = leerFechaPara(req.query.fecha);                         // "AAAA-MM-DD" que exista de verdad (null si no)
  }
  // ¿la fecha es inválida? SÍ: ?fecha=2026-02-30 · NO: ?fecha=2026-12-08
  if (hoy === null) {
    return res.status(400).json({ error: 'La fecha es inválida' });
  }
  const partes = hoy.split('-');                                  // separa año, mes y día. Ej: ['2026', '10', '15']
  const manana = new Date(Date.UTC(Number(partes[0]), Number(partes[1]) - 1, Number(partes[2]) + 1))  // el día siguiente (en Date.UTC los meses van de 0 a 11)...
    .toISOString().slice(0, 10);                                  // ...como "AAAA-MM-DD". Ej: '2026-10-16'
  const desde = hoy + 'T00:00:00-03:00';                          // hoy a las 00:00 de Argentina
  const hasta = manana + 'T00:00:00-03:00';                       // mañana a las 00:00 de Argentina

  try {
    // 2. Los platos de pedidos a cocina marcados hechos hoy, con su plato, su plan y quién los marcó
    const { data, error } = await supabase                        // pide a la base...
      .from('orden_produccion_detalles')                          // ...los platos de los pedidos a cocina
      .select(`
        id, cantidad, fecha_hecho, id_orden_produccion,
        productos ( nombre, codigo_plato, id_cocinero, planes ( nombre, id_cocinero, id_cocinero_suplente ) ),
        movimiento:movimientos_viandas!id_movimiento_vianda ( usuarios ( nombre, apellido ) )
      `)                                                          // el renglón, su plato y plan, y el usuario del renglón "produccion"
      .eq('hecho', true)                                          // solo los hechos
      .gte('fecha_hecho', desde)                                  // desde hoy a las 00:00...
      .lt('fecha_hecho', hasta)                                   // ...hasta antes de mañana a las 00:00
      .order('fecha_hecho', { ascending: false });                // del más nuevo al más viejo
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // 3. La respuesta: un objeto por plato hecho
    const esCocinero = Number(req.usuario.rol) === 2;             // si el que mira es un cocinero
    const resultado = [];                                         // la lista que se devuelve
    (data || []).forEach(detalle => {                             // por cada plato hecho...
      const loPuedeVer = Boolean(detalle.productos) && platoVisibleParaCocinero(detalle.productos, req.usuario.id);  // ¿es suyo o no tiene cocinero?
      const ocultoAlCocinero = esCocinero && !loPuedeVer;         // un cocinero no ve los platos de otro cocinero
      if (ocultoAlCocinero) return;                               // (return = saltear este plato y seguir con el siguiente)
      const plato = detalle.productos ? detalle.productos.nombre : null;                 // el nombre del plato (null si no vino)
      const plan = detalle.productos?.planes ? detalle.productos.planes.nombre : null;   // el de su plan (?. = "si vino el plato, su plan")
      const quien = detalle.movimiento ? detalle.movimiento.usuarios : null;             // el usuario del renglón "produccion" (o null)
      const marcadoPor = quien ? ((quien.nombre || '') + ' ' + (quien.apellido || '')).trim() : null;  // "Ana López" (trim saca el espacio de más)
      resultado.push({                                            // se agrega a la respuesta:
        id:          detalle.id,                                  // número del renglón
        id_orden:    detalle.id_orden_produccion,                 // número del pedido a cocina
        plato:       plato,                                       // el plato
        codigo_plato: detalle.productos ? detalle.productos.codigo_plato : null,  // su código (ej: "F3"; 28/10)
        plan:        plan,                                        // su plan
        cantidad:    detalle.cantidad,                            // cuántas viandas
        marcado_por: marcadoPor,                                  // quién tocó "Hecho"
        fecha_hecho: detalle.fecha_hecho                          // cuándo
      });
    });

    res.json(resultado);                                          // se manda la lista
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/ordenes-produccion/:id → un pedido a cocina con TODOS sus platos, hechos y sin hacer
//                                   (ventana "Detalles" de "Para stock" en Tareas de Cocina). Solo lee: no cambia nada.
// ENTRADA: el número del pedido a cocina en la dirección. El usuario sale del token.
//          Un cocinero (rol 2) ve solo los platos que le tocan y los que no tienen a nadie (la regla de siempre).
// SALIDA:  { id, fecha_pedido, fecha_para, pidio, platos: [{ id, plato, plan, cantidad, hecho }] }
//          28/10 (código de plato): cada plato trae también su codigo_plato (ej: "F3").
//          · 400 número inválido · 404 no existe (o el cocinero no tiene ningún plato ahí) · 500
// Ej: /api/ordenes-produccion/112 → { id: 112, fecha_pedido: '2026-10-24T13:05:00+00:00', fecha_para: '2026-10-25',
//        pidio: 'Mauri', platos: [{ id: 301, plato: 'Canelones de verdura', plan: 'Keto', cantidad: 12, hecho: false }, …] }
// Va DESPUÉS de /pendientes y /hechos-hoy: así esas dos direcciones no se toman como un número.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/ordenes-produccion/:id', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  // 1. El número: entero, mayor a 0 y que entre en la base (Number: "12abc" no pasa)
  const idOrden = Number(req.params.id);
  const idInvalido = !Number.isInteger(idOrden) || idOrden <= 0 || idOrden > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'Número de pedido a cocina inválido' });

  try {
    // 2. El pedido a cocina, quién lo pidió y todos sus platos (con su plan y sus cocineros, para la regla del cocinero)
    const { data, error } = await supabase                        // pide a la base...
      .from('ordenes_produccion')                                 // ...el pedido a cocina...
      .select(`
        id, fecha_pedido, fecha_para,
        pidio:usuarios!id_usuario ( nombre, apellido ),
        orden_produccion_detalles (
          id, cantidad, hecho,
          productos ( nombre, codigo_plato, id_cocinero, planes ( nombre, id_cocinero, id_cocinero_suplente ) )
        )
      `)                                                          // ...con quién lo pidió y sus platos...
      .eq('id', idOrden)                                          // ...el de este número
      .maybeSingle();                                             // (uno solo, o null si no existe)
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!data) return res.status(404).json({ error: 'El pedido a cocina no existe' });  // no existe: 404

    // 3. Un objeto por plato (el cocinero ve solo lo suyo y lo que no tiene a nadie)
    const esCocinero = Number(req.usuario.rol) === 2;             // si el que mira es un cocinero
    const platos = [];                                            // los platos que se devuelven
    (data.orden_produccion_detalles || []).forEach(detalle => {   // por cada plato del pedido...
      const loPuedeVer = Boolean(detalle.productos) && platoVisibleParaCocinero(detalle.productos, req.usuario.id);  // ¿es suyo o no tiene cocinero?
      const ocultoAlCocinero = esCocinero && !loPuedeVer;         // un cocinero no ve los platos de otro cocinero
      if (ocultoAlCocinero) return;                               // (return = saltear este plato y seguir con el siguiente)
      const plato = detalle.productos ? detalle.productos.nombre : null;                 // el nombre del plato (null si no vino)
      const plan = detalle.productos?.planes ? detalle.productos.planes.nombre : null;   // el de su plan (?. = "si vino el plato, su plan")
      platos.push({                                               // se agrega:
        id:       detalle.id,                                     // número del renglón
        plato:    plato,                                          // el plato
        codigo_plato: detalle.productos ? detalle.productos.codigo_plato : null,  // su código (ej: "F3"; 28/10)
        plan:     plan,                                           // su plan
        cantidad: detalle.cantidad,                               // cuántas viandas
        hecho:    detalle.hecho                                   // si ya está hecho
      });
    });
    if (platos.length === 0) return res.status(404).json({ error: 'El pedido a cocina no existe' });  // un cocinero sin platos ahí: como si no existiera

    // 4. En el orden en que se cargaron (sort: negativo = a va antes)
    platos.sort((a, b) => a.id - b.id);

    const quienPidio = data.pidio;                                // el usuario que hizo el pedido (o null)
    const pidio = quienPidio ? ((quienPidio.nombre || '') + ' ' + (quienPidio.apellido || '')).trim() : null;  // "Mauri"
    res.json({                                                    // la respuesta:
      id:           data.id,                                      // el número del pedido a cocina
      fecha_pedido: data.fecha_pedido,                            // cuándo se pidió
      fecha_para:   data.fecha_para,                              // para cuándo
      pidio:        pidio,                                        // quién lo pidió
      platos:       platos                                        // sus platos
    });
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/movimientos-viandas → los renglones del cuaderno de la heladera, del más nuevo al más viejo, de a 50
//                                (panel "Últimos movimientos" de Producción)
// ENTRADA: ?tipo=  (opcional) produccion, venta, devolucion, descarte o ajuste. Sin tipo = todos.
//          ?desde= (opcional) cuántos saltear, para "Ver más": 0, 50, 100… Sin desde = 0.
// SALIDA:  hasta 50 renglones: [{ id, tipo, cantidad, motivo, fecha, plato_nombre, usuario_nombre }]
//          · 400 si tipo o desde son inválidos · 500 error interno
// Ej: ?tipo=venta → [{ id: 140, tipo: 'venta', cantidad: -10, motivo: 'Pedido #251', fecha: '…',
//                      plato_nombre: 'fideos', usuario_nombre: 'Consumidor Final' }, …]
// ─────────────────────────────────────────────────────────────────────────────
const TIPOS_MOVIMIENTO_VIANDA = ['produccion', 'venta', 'devolucion', 'descarte', 'ajuste'];  // los 5 tipos que acepta el cuaderno
const MOVIMIENTOS_POR_PAGINA = 50;                                // cuántos renglones se mandan por vez

app.get('/api/movimientos-viandas', requireAuth, requireRol(...ROLES_HELADERA), async (req, res) => {
  // 1. El tipo: vacío (todos) o uno de la lista cerrada. La consulta nunca se arma con el texto que llegó.
  const vinoTipo = req.query.tipo != null && req.query.tipo !== '';  // ¿se eligió un tipo?
  const tipo = vinoTipo ? String(req.query.tipo) : '';            // el tipo como texto ('' = todos)
  const tipoInvalido = vinoTipo && !TIPOS_MOVIMIENTO_VIANDA.includes(tipo);  // tiene que ser uno de los 5 (includes = "está en la lista")
  if (tipoInvalido) return res.status(400).json({ error: 'Tipo de movimiento inválido' });

  // 2. Desde: cuántos renglones saltear. Entero mayor o igual a 0 (vacío = 0)
  const vinoDesde = req.query.desde != null && req.query.desde !== '';  // ¿vino "desde"?
  const desde = vinoDesde ? leerCantidadViandas(req.query.desde, true) : 0;  // entero mayor o igual a 0 (null si no es válido)
  if (desde === null) return res.status(400).json({ error: 'El valor de "desde" es inválido' });

  try {
    // 3. La consulta: los renglones con su plato y quién los anotó, del más nuevo al más viejo
    let consulta = supabase                                       // arma el pedido a la base...
      .from('movimientos_viandas')                                // ...el cuaderno de la heladera
      .select('id, tipo, cantidad, motivo, fecha, productos ( nombre ), usuarios ( nombre, apellido )')  // el renglón, su plato y quién lo anotó
      .order('fecha', { ascending: false })                       // del más nuevo al más viejo
      .order('id', { ascending: false })                          // si dos tienen la misma fecha, primero el de número más alto
      .range(desde, desde + MOVIMIENTOS_POR_PAGINA - 1);          // range = del renglón "desde" al "desde + 49". Ej: (50, 99) → del 51.º al 100.º
    if (tipo) consulta = consulta.eq('tipo', tipo);               // solo ese tipo, si se eligió uno
    const { data, error } = await consulta;                       // se hace la consulta
    if (error) return errorInterno(res, error);                   // si falló la base: 500

    // 4. La respuesta: un objeto por renglón
    const resultado = [];                                         // la lista que se devuelve
    (data || []).forEach(movimiento => {                          // por cada renglón...
      const platoNombre = movimiento.productos ? movimiento.productos.nombre : '-';  // ...el nombre del plato ("-" si no vino)
      const quien = movimiento.usuarios;                          // ...quién lo anotó (o null)
      const usuarioNombre = quien ? ((quien.nombre || '') + ' ' + (quien.apellido || '')).trim() : '-';  // "Consumidor Final" ("-" si no vino)
      resultado.push({                                            // se agrega a la respuesta:
        id:             movimiento.id,                            // número del renglón
        tipo:           movimiento.tipo,                          // produccion, venta, devolucion, descarte o ajuste
        cantidad:       movimiento.cantidad,                      // + entran, − salen
        motivo:         movimiento.motivo,                        // ej: "Pedido #251"
        fecha:          movimiento.fecha,                         // cuándo
        plato_nombre:   platoNombre,                              // el plato
        usuario_nombre: usuarioNombre                             // quién
      });
    });

    res.json(resultado);                                          // se manda la lista
  } catch (e) {                                                   // si algo falló de golpe...
    errorInterno(res, e);                                         // ...500 con un mensaje simple
  }
});

/* ======================================================
   MOVIMIENTOS DE STOCK, TODO JUNTO (paso H8, parada 3C)
   Insumos (movimientos_stock) y viandas (movimientos_viandas) en una sola lista:
   una fila por cada cosa que pasó (una compra, un "Hecho", una venta, una devolución, un descarte,
   lo que gastó la cocina en un pedido o un ajuste a mano). Solo lee: no cambia nada en la base.
   ====================================================== */

const FILAS_POR_VUELTA = 1000;                                    // Supabase manda como mucho 1000 renglones por consulta
const TOPE_FILAS_MOVIMIENTOS = 20000;                             // más que esto por libreta = "elegí menos días"
// En qué columna guarda la fecha cada tabla. Ej: un lote guarda cuándo entró en fecha_ingreso
const COLUMNA_FECHA = { movimientos_stock: 'fecha', movimientos_viandas: 'fecha', lotes_insumo: 'fecha_ingreso' };

// ─────────────────────────────────────────────────────────────────────────────
// traerTodasLasFilas → trae TODOS los renglones de una libreta entre dos fechas, de a 1000
//                      (Supabase manda como mucho 1000 por consulta)
// ENTRADA: tabla ('movimientos_stock', 'movimientos_viandas' o 'lotes_insumo', la pone el servidor, nunca la pantalla),
//          columnas (qué traer), desdeISO / hastaISO (fecha y hora con -03:00; null = sin límite)
//          y filtros (opcional, también los pone el servidor: { columna: valor }. Ej: { tipo: 'salida' })
// SALIDA:  { filas } con todos los renglones, del más nuevo al más viejo y sin repetir
//          · { error } si falló la base · { demasiadas: true } si pasa el tope de 20.000
// Ej: 2.350 renglones → 3 vueltas: del 0 al 999, del 1000 al 1999 y del 2000 al 2349 (vinieron 350: no hay más).
// La usan GET /api/movimientos (sin filtros) y las rutas de la pantalla Compras.
// ─────────────────────────────────────────────────────────────────────────────
async function traerTodasLasFilas(tabla, columnas, desdeISO, hastaISO, filtros) {
  const columnaFecha = COLUMNA_FECHA[tabla];                      // en qué columna está la fecha de esta tabla
  const filas = [];                                               // todos los renglones juntos
  const vistos = {};                                              // { id: true }: si entra uno nuevo mientras se pide, no se repite
  let desde = 0;                                                  // desde qué renglón se pide en cada vuelta
  let hayMas = true;                                              // ¿puede haber más?

  // while = "mientras": repite el bloque mientras hayMas sea true. No es recorrer una lista:
  // no se sabe de antemano cuántas vueltas hacen falta.
  while (hayMas) {
    // 1. La consulta: siempre en el mismo orden (si no, una vuelta podría repetir o saltear renglones)
    let consulta = supabase                                       // arma el pedido a la base...
      .from(tabla)                                                // ...la libreta...
      .select(columnas)                                           // ...con estas columnas...
      .order(columnaFecha, { ascending: false })                  // ...del más nuevo al más viejo...
      .order('id', { ascending: false });                         // ...y si empatan, por número
    if (desdeISO) consulta = consulta.gte(columnaFecha, desdeISO);  // desde esa hora (incluida)
    if (hastaISO) consulta = consulta.lt(columnaFecha, hastaISO);   // hasta antes de esa hora
    // ¿vinieron filtros? SÍ: { tipo: 'salida' } · NO: GET /api/movimientos, que trae todo
    if (filtros) {
      consulta = consulta.match(filtros);                         // match = un .eq por cada dato (nunca se pega texto en el SQL)
    }

    // 2. Esta vuelta: del renglón "desde" al "desde + 999"
    const { data, error } = await consulta.range(desde, desde + FILAS_POR_VUELTA - 1);
    if (error) return { error: error };                           // si falló la base: se avisa

    // 3. Se agregan los que no estaban
    const vuelta = data || [];                                    // los renglones de esta vuelta
    vuelta.forEach(fila => {                                      // por cada uno...
      if (vistos[fila.id]) return;                                // (return = saltear: ya estaba)
      vistos[fila.id] = true;                                     // ...se anota...
      filas.push(fila);                                           // ...y se agrega
    });
    if (filas.length > TOPE_FILAS_MOVIMIENTOS) return { demasiadas: true };  // demasiados: se corta

    // 4. ¿Hay más? Si vinieron 1000 puede haber más; si vinieron menos, ya está
    hayMas = vuelta.length === FILAS_POR_VUELTA;
    desde = desde + FILAS_POR_VUELTA;                             // la próxima vuelta arranca 1000 más abajo
  }

  return { filas: filas };                                        // todos los renglones
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/movimientos → TODO lo que entró y salió, insumos y viandas juntos (pantalla Movimientos de Stock)
// ENTRADA: ?desde=AAAA-MM-DD y ?hasta=AAAA-MM-DD (11/12: OBLIGATORIAS, de hasta 62 días; días de Argentina, los dos incluidos)
// SALIDA:  la lista de armarMovimientos, del más nuevo al más viejo · 400 si falta una fecha o es inválida, si "desde"
//          es mayor que "hasta", si son más de 62 días o si hay demasiados renglones · 500
// Ej: ?desde=2026-10-15&hasta=2026-10-15 → la compra #2 (6 insumos), el "Hecho" de 2 fideos del pedido a cocina #9
//     (2 viandas · 2 insumos), la venta del pedido #250 (18 viandas), …
// Solo lee. La pantalla dibuja una fila por movimiento con su Detalle (Ver / Ocultar) y filtra.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/movimientos', requireAuth, requireRol(6, 5, 1), async (req, res) => {
  // 1. LEER Y REVISAR las fechas (11/12): las dos OBLIGATORIAS y de hasta 62 días, igual que Compras (leerPeriodo).
  //    Antes eran opcionales: vacías = TODO, y con un año de datos tardaba 76 segundos en cortar con "elegí menos días".
  //    leerPeriodo devuelve { error } o las horas { desdeISO, hastaISO } (desde las 00:00 de "desde" hasta antes de
  //    las 00:00 del día después de "hasta", en Argentina).
  //    Ej: ?desde=2026-10-15&hasta=2026-10-15 → { desdeISO: '2026-10-15T00:00:00-03:00', hastaISO: '2026-10-16T00:00:00-03:00' }
  //        sin fechas → 'Las fechas son inválidas' · del 01/09 al 30/11 → 'El período puede tener hasta 62 días'
  const periodo = leerPeriodo(req.query);
  // ¿las fechas no sirven? SÍ: vacías, 2026-02-30, al revés o más de 62 días · NO: del 15/10 al 15/11
  if (periodo.error) {
    return res.status(400).json({ error: periodo.error });
  }
  const desdeISO = periodo.desdeISO;                              // ej: '2026-10-15T00:00:00-03:00'
  const hastaISO = periodo.hastaISO;                              // ej: '2026-10-16T00:00:00-03:00'

  try {
    // 3. Las viandas, con su plato, quién, el cliente (ventas) y el pedido a cocina con quién lo pidió (producción).
    //    "pedidos!id_pedido" = el pedido de la columna id_pedido (se aclara la columna por si hay más de un camino).
    const viandas = await traerTodasLasFilas('movimientos_viandas',
      'id, tipo, cantidad, motivo, fecha, id_pedido, productos ( nombre ), usuarios ( nombre, apellido ), ' +
      'pedidos!id_pedido ( cliente_nombre ), ' +
      'orden_produccion_detalles ( id_orden_produccion, ordenes_produccion ( usuarios ( nombre, apellido ) ) )',
      desdeISO, hastaISO);
    if (viandas.error) return errorInterno(res, viandas.error);
    if (viandas.demasiadas) return res.status(400).json({ error: 'Hay demasiados movimientos en esas fechas: elegí menos días' });

    // 4. Los insumos, con su nombre y unidad, quién, y el proveedor (compras)
    const stock = await traerTodasLasFilas('movimientos_stock',
      'id, tipo, cantidad, unidad, motivo, fecha, fecha_vencimiento, id_compra, id_movimiento_vianda, id_pedido, id_salida_manual, ' +
      'insumos ( nombre, unidad_medida ), usuarios ( nombre, apellido ), compras ( proveedor )',
      desdeISO, hastaISO);
    if (stock.error) return errorInterno(res, stock.error);
    if (stock.demasiadas) return res.status(400).json({ error: 'Hay demasiados movimientos en esas fechas: elegí menos días' });

    // 5. Se juntan en movimientos (una fila por cosa que pasó) y se mandan
    res.json(armarMovimientos(viandas.filas, stock.filas));
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API COMPRAS: LO QUE LEE LA PANTALLA COMPRAS (pages/compras.html)
   Las tres rutas solo leen. Todas las cantidades van en la unidad del insumo (g, ml o u).
   Guardar una compra sigue siendo POST /api/compras (más arriba).
   ====================================================== */

const MENSAJE_DEMASIADOS_RENGLONES = 'Hay demasiados movimientos en esas fechas: elegí menos días';

// ─────────────────────────────────────────────────────────────────────────────
// cantidadEnUnidadDelInsumo → la cantidad de un renglón de movimientos_stock, en la unidad del insumo
// ENTRADA: fila ({ cantidad, unidad }; unidad puede venir vacía) y unidadDelInsumo (ej: 'g')
// SALIDA:  el número. Si las unidades son de distinta familia, queda como está (igual que la carga de lotes)
// Ej: { cantidad: 2, unidad: 'kg' }, 'g' → 2000 · { cantidad: 2000, unidad: 'g' }, 'g' → 2000 · { cantidad: 5, unidad: null }, 'u' → 5
// Por qué hace falta: el servidor de Render guarda la salida como se escribió (2 y kg), no en la unidad del insumo.
// La usan GET /api/compras/resumen (Gasté) y GET /api/compras/gastos/:idInsumo: con la misma cuenta, el total da igual que Gasté.
// ─────────────────────────────────────────────────────────────────────────────
function cantidadEnUnidadDelInsumo(fila, unidadDelInsumo) {
  const conversion = convertirACantidadBase(fila.cantidad, fila.unidad, unidadDelInsumo);
  // ¿no se puede convertir? SÍ: kg en un insumo en ml · NO: kg en un insumo en g
  if (conversion.error) {
    return Number(fila.cantidad);
  }
  return conversion.cantidadBase;
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/compras/resumen → las filas de la tabla de la pantalla Compras: una por insumo con compras o gastos
// ENTRADA: ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (obligatorias, días de Argentina, hasta 62)
// SALIDA:  [{ id_insumo, nombre, unidad, id_categoria, categoria, activo, compre, gaste, hoy_tenes, comprar, te_alcanza, gasto_de_mas }],
//          por nombre · 400 si las fechas están mal o hay demasiados renglones · 500
//            compre       = lotes que entraron por una compra (cantidad_inicial)
//            gaste        = salidas de movimientos_stock, cada una en la unidad del insumo
//            comprar      = gaste − hoy_tenes (0 y te_alcanza: true si da 0 o menos)
//            gasto_de_mas = gaste − compre (0 si gastó menos o lo mismo)
// Ej: carne en g, compré 20 kg, gasté 15 kg y tengo 8 kg →
//     { nombre: 'Carne', unidad: 'g', compre: 20000, gaste: 15000, hoy_tenes: 8000, comprar: 7000, te_alcanza: false, gasto_de_mas: 0 }
// Sin forEach anidado: tres objetos { id del insumo: valor } y cada lista se recorre una sola vez.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/compras/resumen', requireAuth, requireRol(...ROLES_COMPRAS), async (req, res) => {
  // 1. El período
  const periodo = leerPeriodo(req.query);
  // ¿las fechas están mal? SÍ: '2026-02-30' · NO: '2026-11-02'
  if (periodo.error) {
    return res.status(400).json({ error: periodo.error });
  }

  try {
    // 2. Lo que hace falta: los lotes de compra, las salidas y los insumos (por nombre)
    const lotes = await traerTodasLasFilas('lotes_insumo', 'id, id_insumo, cantidad_inicial',
      periodo.desdeISO, periodo.hastaISO, { origen: 'compra' });
    const salidas = await traerTodasLasFilas('movimientos_stock', 'id, id_insumo, cantidad, unidad',
      periodo.desdeISO, periodo.hastaISO, { tipo: 'salida' });
    const consultaInsumos = await supabase
      .from('insumos')
      .select('id, nombre, stock_actual, unidad_medida, activo, id_categoria_insumo, categorias_insumos ( nombre )')
      .order('nombre', { ascending: true });

    const errorDeBase = [lotes.error, salidas.error, consultaInsumos.error].find(error => error);  // find = el primero que haya
    // ¿falló alguna consulta? SÍ: se cortó la base · NO: vinieron las tres
    if (errorDeBase) {
      return errorInterno(res, errorDeBase);
    }
    const hayDemasiados = lotes.demasiadas || salidas.demasiadas;
    // ¿pasó el tope de renglones? SÍ: más de 20.000 · NO: lo normal
    if (hayDemasiados) {
      return res.status(400).json({ error: MENSAJE_DEMASIADOS_RENGLONES });
    }
    const insumos = consultaInsumos.data;

    // 3. Tres objetos { id del insumo: valor }. Ej: compradoPorInsumo = { 7: 0 } · unidadPorInsumo = { 7: 'g' }
    const compradoPorInsumo = {};
    const gastadoPorInsumo = {};
    const unidadPorInsumo = {};
    insumos.forEach(insumo => {
      compradoPorInsumo[insumo.id] = 0;
      gastadoPorInsumo[insumo.id] = 0;
      unidadPorInsumo[insumo.id] = insumo.unidad_medida;
    });

    // 4. Cada lote se suma a su insumo (ya está en la unidad del insumo). Ej: 12000 + 8000 → { 7: 20000 }
    lotes.filas.forEach(lote => {
      compradoPorInsumo[lote.id_insumo] = compradoPorInsumo[lote.id_insumo] + Number(lote.cantidad_inicial);
    });

    // 5. Cada salida se pasa a la unidad del insumo y se suma. Ej: 2 kg + 2000 g → { 7: 4000 }
    salidas.filas.forEach(fila => {
      gastadoPorInsumo[fila.id_insumo] = gastadoPorInsumo[fila.id_insumo] + cantidadEnUnidadDelInsumo(fila, unidadPorInsumo[fila.id_insumo]);
    });

    // 6. Solo los insumos con compras o gastos en el período
    const conMovimientos = insumos.filter(insumo => {
      return compradoPorInsumo[insumo.id] > 0 || gastadoPorInsumo[insumo.id] > 0;
    });

    // 7. La fila de cada uno. Se redondea a 3 decimales: en JavaScript, 0.1 + 0.2 da 0.30000000000000004
    const filas = conMovimientos.map(insumo => {
      const compre = Math.round(compradoPorInsumo[insumo.id] * 1000) / 1000;
      const gaste = Math.round(gastadoPorInsumo[insumo.id] * 1000) / 1000;
      const hoyTenes = Number(insumo.stock_actual);               // vacío cuenta como 0. Puede ser negativo (ej: "cociné igual")

      let comprar = Math.round((gaste - hoyTenes) * 1000) / 1000;
      let teAlcanza = false;
      // ¿ya alcanza? SÍ: gasté 5 kg y tengo 8 kg · NO: gasté 15 kg y tengo 8 kg
      if (comprar <= 0) {
        comprar = 0;
        teAlcanza = true;
      }

      let gastoDeMas = 0;
      // ¿gastó más de lo que compró? SÍ: compré 4 kg y gasté 4,5 kg · NO: compré 20 kg y gasté 15 kg
      if (gaste > compre) {
        gastoDeMas = Math.round((gaste - compre) * 1000) / 1000;
      }

      let categoria = null;
      // ¿tiene categoría? SÍ: Carnicería · NO: un insumo sin categoría
      if (insumo.categorias_insumos) {
        categoria = insumo.categorias_insumos.nombre;
      }

      return {
        id_insumo:    insumo.id,
        nombre:       insumo.nombre,
        unidad:       insumo.unidad_medida,
        id_categoria: insumo.id_categoria_insumo,
        categoria:    categoria,
        activo:       insumo.activo,                              // un desactivado se ve, pero no se puede comprar
        compre:       compre,
        gaste:        gaste,
        hoy_tenes:    hoyTenes,
        comprar:      comprar,
        te_alcanza:   teAlcanza,
        gasto_de_mas: gastoDeMas
      };
    });

    res.json(filas);
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/compras → las compras del período, para el panel "Compras hechas"
// ENTRADA: ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (obligatorias, días de Argentina, hasta 62)
// SALIDA:  la lista de armarMovimientos, de la más nueva a la más vieja: el MISMO objeto que trae GET /api/movimientos,
//          así el modal de Detalle lo muestra sin cambios · 400 si las fechas están mal o hay demasiados renglones · 500
// Ej: [{ clave: 'compra-15', origen: 'compra', tipo: 'entrada', fecha: '…', numero: 15, usuario: 'Ana López', proveedor: 'Molino Juan',
//        insumos: [{ nombre: 'Harina', cantidad: 2000, unidad: 'g', vence: '2026-12-31' }], viandas: [], … }]
// La fecha y la hora salen de movimientos_stock: compras.fecha guarda solo el día.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/compras', requireAuth, requireRol(...ROLES_COMPRAS), async (req, res) => {
  // 1. El período
  const periodo = leerPeriodo(req.query);
  // ¿las fechas están mal? SÍ: '2026-02-30' · NO: '2026-11-02'
  if (periodo.error) {
    return res.status(400).json({ error: periodo.error });
  }

  try {
    // 2. Las entradas del período, con su insumo, quién y el proveedor
    const entradas = await traerTodasLasFilas('movimientos_stock',
      'id, tipo, cantidad, unidad, motivo, fecha, fecha_vencimiento, id_compra, ' +
      'insumos ( nombre, unidad_medida ), usuarios ( nombre, apellido ), compras ( proveedor )',
      periodo.desdeISO, periodo.hastaISO, { tipo: 'entrada' });
    // ¿falló la base? SÍ: se cortó · NO: vinieron los renglones
    if (entradas.error) {
      return errorInterno(res, entradas.error);
    }
    // ¿pasó el tope de renglones? SÍ: más de 20.000 · NO: lo normal
    if (entradas.demasiadas) {
      return res.status(400).json({ error: MENSAJE_DEMASIADOS_RENGLONES });
    }

    // 3. Solo las de una compra (una entrada suelta no tiene id_compra). armarMovimientos junta los renglones de cada compra
    const deCompras = entradas.filas.filter(fila => fila.id_compra);
    res.json(armarMovimientos([], deCompras));
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/compras/gastos/:idInsumo → en qué se gastó un insumo en el período, para su panel
// ENTRADA: el id en la dirección (entero, mayor a 0) y ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (obligatorias, hasta 62 días)
// SALIDA:  { insumo: { id, nombre, unidad }, total, totales: { produccion, cocina, salida_manual, ajuste }, salidas }
//          · 400 si el id o las fechas están mal, o si hay demasiados renglones · 404 si el insumo no existe · 500
//            total = el mismo número que "gaste" en GET /api/compras/resumen
//            salidas = una por renglón, de la más nueva a la más vieja:
//              { origen, numero, fecha, usuario, motivo, viandas, plato, cliente, personalizado, cantidad }
//            OJO con los nombres: 'produccion' es un Hecho de un pedido a cocina; 'cocina' es un pedido de cliente personalizado
// Ej: carne → { insumo: { id: 7, nombre: 'Carne', unidad: 'g' }, total: 15000,
//               totales: { produccion: 9000, cocina: 2000, salida_manual: 4000, ajuste: 0 },
//               salidas: [{ origen: 'salida_manual', motivo: 'Vencido', usuario: 'Ana López', cantidad: 4000, … },
//                         { origen: 'cocina', numero: 119, cliente: 'Laura R.', personalizado: 'sin sal', cantidad: 1500, … },
//                         { origen: 'produccion', numero: 9, usuario: 'Marta', viandas: 20, plato: 'Albóndigas', cantidad: 6000, … }, …] }
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/compras/gastos/:idInsumo', requireAuth, requireRol(...ROLES_COMPRAS), async (req, res) => {
  // 1. El insumo de la dirección: entero, mayor a 0 y que entre en la base
  const idInsumo = Number(req.params.idInsumo);                   // Number: "12abc" no pasa
  const idInvalido = !Number.isInteger(idInsumo) || idInsumo <= 0 || idInsumo > ENTERO_MAXIMO_BASE;
  // ¿no es un id? SÍ: 'abc' o 0 · NO: 7
  if (idInvalido) {
    return res.status(400).json({ error: 'Insumo inválido' });
  }

  // 2. El período
  const periodo = leerPeriodo(req.query);
  // ¿las fechas están mal? SÍ: '2026-02-30' · NO: '2026-11-02'
  if (periodo.error) {
    return res.status(400).json({ error: periodo.error });
  }

  try {
    // 3. El insumo y sus salidas del período. De un Hecho vienen también sus viandas, su plato y su pedido a cocina
    const consultaInsumo = await supabase
      .from('insumos')
      .select('id, nombre, unidad_medida')
      .eq('id', idInsumo)
      .maybeSingle();                                             // maybeSingle = uno o ninguno
    const renglones = await traerTodasLasFilas('movimientos_stock',
      'id, tipo, cantidad, unidad, motivo, fecha, id_compra, id_movimiento_vianda, id_pedido, id_salida_manual, ' +
      'usuarios ( nombre, apellido ), ' +
      'movimientos_viandas ( cantidad, productos ( nombre ), orden_produccion_detalles ( id_orden_produccion ) )',
      periodo.desdeISO, periodo.hastaISO, { tipo: 'salida', id_insumo: idInsumo });

    const errorDeBase = [consultaInsumo.error, renglones.error].find(error => error);  // find = el primero que haya
    // ¿falló alguna consulta? SÍ: se cortó la base · NO: vinieron las dos
    if (errorDeBase) {
      return errorInterno(res, errorDeBase);
    }
    const insumo = consultaInsumo.data;
    // ¿el insumo no existe? SÍ: id 999 · NO: id 7
    if (!insumo) {
      return res.status(404).json({ error: 'El insumo no existe' });
    }
    // ¿pasó el tope de renglones? SÍ: más de 20.000 · NO: lo normal
    if (renglones.demasiadas) {
      return res.status(400).json({ error: MENSAJE_DEMASIADOS_RENGLONES });
    }

    // 4. Una salida por renglón, y de paso se va sumando el total y el total por origen
    let total = 0;
    const totales = { produccion: 0, cocina: 0, salida_manual: 0, ajuste: 0 };
    const salidas = renglones.filas.map(fila => {
      const datos = origenDeRenglonStock(fila);                   // el mismo criterio que Movimientos de Stock
      const cantidad = cantidadEnUnidadDelInsumo(fila, insumo.unidad_medida);
      total = total + cantidad;
      totales[datos.origen] = totales[datos.origen] + cantidad;

      // Lo del Hecho: el pedido a cocina, las viandas y el plato. Una tanda vieja no tiene pedido a cocina: queda sin número
      let viandas = null;
      let plato = null;
      let detallesDelHecho = [];
      const hecho = fila.movimientos_viandas;
      // ¿salió de un Hecho? SÍ: tiene id_movimiento_vianda · NO: una salida manual
      if (hecho) {
        viandas = Number(hecho.cantidad);
        plato = hecho.productos.nombre;
        detallesDelHecho = hecho.orden_produccion_detalles;
      }
      let numero = datos.numero;
      // ¿tiene pedido a cocina? SÍ: el #9 · NO: una tanda vieja, o no salió de un Hecho
      if (detallesDelHecho.length > 0) {
        numero = detallesDelHecho[0].id_orden_produccion;
      }

      return {
        origen:        datos.origen,
        numero:        numero,
        fecha:         fila.fecha,
        usuario:       nombreDeUsuario(fila.usuarios),            // quién marcó Hecho, o quién registró la salida
        motivo:        fila.motivo,
        viandas:       viandas,
        plato:         plato,
        cliente:       null,                                      // solo los pedidos de cliente (paso 7)
        personalizado: '',                                        // solo los pedidos de cliente (paso 7)
        cantidad:      Math.round(cantidad * 1000) / 1000         // en JavaScript, 1.1 × 1000 da 1100.0000000000002
      };
    });

    // 5. Los pedidos de cliente de estas salidas: su cliente, sus textos ("sin sal") y qué platos usan este insumo.
    //    Un motivo viejo puede traer un número que no entra en la base: ese no se busca.
    const deClientes = salidas.filter(salida => salida.origen === 'cocina');
    const idsPedidos = deClientes.map(salida => salida.numero).filter(id => id <= ENTERO_MAXIMO_BASE);
    const consultaClientes = await supabase.from('pedidos').select('id, cliente_nombre').in('id', idsPedidos);
    const consultaPlatos = await supabase.from('pedido_detalles')
      .select('id_pedido, id_producto, cantidad, cantidad_de_heladera, observaciones_plato')
      .in('id_pedido', idsPedidos);
    const consultaReceta = await supabase.from('producto_insumo').select('id_producto').eq('id_insumo', idInsumo);

    const errorDePedidos = [consultaClientes.error, consultaPlatos.error, consultaReceta.error].find(error => error);
    // ¿falló alguna consulta? SÍ: se cortó la base · NO: vinieron las tres
    if (errorDePedidos) {
      return errorInterno(res, errorDePedidos);
    }

    // 6. Tres objetos, para no recorrer una lista adentro de otra.
    //    Ej: clientePorPedido = { 119: 'Laura R.' } · platoUsaElInsumo = { 5: true } · textosPorPedido = { 119: ['sin sal'] }
    const clientePorPedido = {};
    const textosPorPedido = {};
    deClientes.forEach(salida => {
      clientePorPedido[salida.numero] = null;                     // si el pedido no aparece, queda sin cliente
      textosPorPedido[salida.numero] = [];
    });
    consultaClientes.data.forEach(pedido => {
      clientePorPedido[pedido.id] = pedido.cliente_nombre;
    });
    const platoUsaElInsumo = {};
    consultaReceta.data.forEach(renglonReceta => {
      platoUsaElInsumo[renglonReceta.id_producto] = true;
    });
    consultaPlatos.data.forEach(detalle => {
      const lista = textosPorPedido[detalle.id_pedido];
      const aCocinar = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera);  // vacío cuenta como 0
      const tieneTextoNuevo = aCocinar > 0 && platoUsaElInsumo[detalle.id_producto] === true
        && Boolean(detalle.observaciones_plato) && !lista.includes(detalle.observaciones_plato);
      // ¿es un texto para agregar? SÍ: "sin sal" en un plato con esta carne · NO: un plato de heladera o que no la usa
      if (tieneTextoNuevo) {
        lista.push(detalle.observaciones_plato);
      }
    });

    // 7. Se completan las salidas de clientes. Ej: pedido 119 → cliente 'Laura R.' y personalizado 'sin sal'
    deClientes.forEach(salida => {
      salida.cliente = clientePorPedido[salida.numero];
      salida.personalizado = textosPorPedido[salida.numero].join(', ');  // join une los textos. Ej: ['sin sal', 'sin ajo'] → 'sin sal, sin ajo'
    });

    // 8. Se manda, con los totales redondeados a 3 decimales
    res.json({
      insumo: { id: insumo.id, nombre: insumo.nombre, unidad: insumo.unidad_medida },
      total: Math.round(total * 1000) / 1000,
      totales: {
        produccion:    Math.round(totales.produccion * 1000) / 1000,
        cocina:        Math.round(totales.cocina * 1000) / 1000,
        salida_manual: Math.round(totales.salida_manual * 1000) / 1000,
        ajuste:        Math.round(totales.ajuste * 1000) / 1000
      },
      salidas: salidas
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API REPORTES
   ====================================================== */

app.get('/api/reportes/resumen', requireAuth, requireRol(6, 5), async (req, res) => {
  const { desde, hasta } = req.query;
  try {
    let qP = supabase.from('pedidos').select('total').neq('id_estado', 5);
    let qM = supabase.from('movimientos_stock').select('costo_total').eq('tipo', 'entrada').not('costo_total', 'is', null);
    if (desde) { qP = qP.gte('fecha_pedido', desde + 'T00:00:00'); qM = qM.gte('fecha', desde + 'T00:00:00'); }
    if (hasta) { qP = qP.lte('fecha_pedido', hasta + 'T23:59:59'); qM = qM.lte('fecha', hasta + 'T23:59:59'); }
    const [{ data: pedidos }, { data: movs }] = await Promise.all([qP, qM]);
    const ingresos = (pedidos || []).reduce((s, p) => s + Number(p.total), 0);
    const gastos   = (movs    || []).reduce((s, m) => s + Number(m.costo_total), 0);
    res.json({ ingresos, gastos, ganancia: ingresos - gastos, cantidad_pedidos: (pedidos || []).length });
  } catch (e) { errorInterno(res, e); }
});

app.get('/api/reportes/ingresos-por-dia', requireAuth, requireRol(6, 5), async (req, res) => {
  const { desde, hasta } = req.query;
  let query = supabase.from('pedidos').select('fecha_pedido, total').neq('id_estado', 5);
  if (desde) query = query.gte('fecha_pedido', desde + 'T00:00:00');
  if (hasta) query = query.lte('fecha_pedido', hasta + 'T23:59:59');
  const { data, error } = await query;
  if (error) return errorInterno(res, error);
  const map = {};
  (data || []).forEach(p => { const d = p.fecha_pedido.slice(0,10); map[d] = (map[d]||0) + Number(p.total); });
  res.json(Object.entries(map).map(([dia,ingresos])=>({dia,ingresos})).sort((a,b)=>a.dia.localeCompare(b.dia)));
});

app.get('/api/reportes/gastos-por-dia', requireAuth, requireRol(6, 5), async (req, res) => {
  const { desde, hasta } = req.query;
  let query = supabase.from('movimientos_stock').select('fecha, costo_total')
    .eq('tipo', 'entrada').not('costo_total', 'is', null);
  if (desde) query = query.gte('fecha', desde + 'T00:00:00');
  if (hasta) query = query.lte('fecha', hasta + 'T23:59:59');
  const { data, error } = await query;
  if (error) return errorInterno(res, error);
  const map = {};
  (data || []).forEach(m => { const d = m.fecha.slice(0,10); map[d] = (map[d]||0) + Number(m.costo_total); });
  res.json(Object.entries(map).map(([dia,gastos])=>({dia,gastos})).sort((a,b)=>a.dia.localeCompare(b.dia)));
});

app.get('/api/reportes/productos-mas-vendidos', requireAuth, requireRol(6, 5), async (req, res) => {
  const { desde, hasta } = req.query;
  try {
    let qP = supabase.from('pedidos').select('id').neq('id_estado', 5);
    // Mismo corte que GET /api/pedidos: días de Argentina, no de UTC
    if (desde) qP = qP.gte('fecha_pedido', `${desde}T00:00:00${OFFSET_ARGENTINA}`);
    if (hasta) qP = qP.lte('fecha_pedido', `${hasta}T23:59:59.999${OFFSET_ARGENTINA}`);
    const { data: pedidos } = await qP;
    const ids = (pedidos || []).map(p => p.id);
    if (!ids.length) return res.json([]);
    const { data: detalles, error } = await supabase
      .from('pedido_detalles').select('cantidad, precio_unitario, productos ( nombre )').in('id_pedido', ids);
    if (error) return errorInterno(res, error);
    const map = {};
    (detalles || []).forEach(d => {
      const n = d.productos?.nombre || 'Desconocido';
      if (!map[n]) map[n] = { nombre: n, total_vendido: 0, ingresos: 0 };
      map[n].total_vendido += Number(d.cantidad);
      map[n].ingresos      += Number(d.cantidad) * Number(d.precio_unitario);
    });
    res.json(Object.values(map).sort((a,b)=>b.total_vendido-a.total_vendido).slice(0,10));
  } catch (e) { errorInterno(res, e); }
});

app.get('/api/reportes/stock-movimientos', requireAuth, requireRol(6, 5), async (req, res) => {
  const { desde, hasta } = req.query;
  let query = supabase.from('movimientos_stock').select('fecha, tipo, cantidad');
  if (desde) query = query.gte('fecha', desde + 'T00:00:00');
  if (hasta) query = query.lte('fecha', hasta + 'T23:59:59');
  const { data, error } = await query;
  if (error) return errorInterno(res, error);
  const map = {};
  (data || []).forEach(m => {
    const d = m.fecha.slice(0,10);
    if (!map[d]) map[d] = { dia: d, entradas: 0, salidas: 0 };
    if (m.tipo === 'entrada') map[d].entradas += Number(m.cantidad);
    else                       map[d].salidas  += Number(m.cantidad);
  });
  res.json(Object.values(map).sort((a,b)=>a.dia.localeCompare(b.dia)));
});

/* ======================================================
   API BARRIOS
   ====================================================== */

app.get('/api/barrios', async (req, res) => {
  const { data, error } = await supabase
    .from('barrios')
    .select('id, nombre')
    .order('nombre', { ascending: true });
  if (error) return errorInterno(res, error);
  res.json(data);
});

/* ======================================================
   API ENVÍOS (delivery del día, agrupado por barrio)
   ====================================================== */

// (02/12) GET /api/envios?fecha=AAAA-MM-DD → los Delivery listos (3) o entregados (4) de ese día de entrega.
//          Sin fecha ("Todos los envíos"): los de los últimos 30 días de entrega en adelante (antes: TODOS los de la
//          historia, que crecen sin parar y se cortaban en 1000 sin avisar). La pantalla avisa si llegan 1000.
const DIAS_ENVIOS_SIN_FECHA = 30;
app.get('/api/envios', requireAuth, requireRol(6, 5, 1, 3), async (req, res) => {
  const { fecha } = req.query;
  // ¿vino una fecha que no es una fecha de verdad? SÍ: "2026-02-30" → 400 · NO: "2026-12-04" o no vino
  const fechaInvalida = Boolean(fecha) && !leerFechaPara(fecha);
  if (fechaInvalida) {
    return res.status(400).json({ error: 'La fecha tiene que tener el formato AAAA-MM-DD' });
  }

  let query = supabase
    .from('pedidos')
    .select(`
      id,
      fecha_pedido,
      fecha_entrega,
      total,
      metodo_pago,
      monto_efectivo,
      monto_transferencia,
      pago_anticipado,
      pagado,
      transferencia_confirmada,
      cliente_nombre,
      cliente_direccion,
      cliente_telefono,
      cliente_email,
      observaciones,
      tipo_entrega,
      barrio_id,
      id_estado,
      estados ( nombre ),
      barrios ( id, nombre ),
      pedido_detalles (
        cantidad,
        precio_unitario,
        productos ( nombre, codigo_plato )
      )
    `)
    .eq('tipo_entrega', 'Delivery')
    .in('id_estado', [3, 4])
    .order('id', { ascending: true });

  if (fecha) {
    query = query.eq('fecha_entrega', fecha);
  }
  // (02/12) Sin fecha: desde hace 30 días (de Argentina). Ej: hoy 02/12 → entregas desde el 02/11
  if (!fecha) {
    const hoy = hoyArgentina();
    const desde = fechas.fechaLocalISO(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - DIAS_ENVIOS_SIN_FECHA));
    query = query.gte('fecha_entrega', desde);
  }

  const { data, error } = await query;
  if (error) return errorInterno(res, error);
  res.json(data);
});

/* ======================================================
   API ARMADO DE PEDIDOS (26/10)
   El armador ve los pedidos que se ENTREGAN un día y arma cada bandeja. "Armado" es una MARCA
   (pedidos.armado_en / armado_por, sql/armado_pedidos.sql). (05/11) Al armar, el pedido pasa de 6 "Por armar"
   a 3 "Listo para Entregar": es el paso que lo manda a Envíos del Día.
   ====================================================== */

const ROLES_ARMADO = [6, 5, 1, 3];   // administradores, dueña y repartidor (los mismos de Envíos del Día)
// (05/11) La pantalla muestra los En preparación (todavía en cocina), los Por armar y los Listos para entregar (ya armados)
const ESTADOS_ARMADO = [2, ESTADO_POR_ARMAR, 3];
const ESTADO_PARA_ARMAR = ESTADO_POR_ARMAR;   // (05/11) solo se arma un pedido "Por armar" (6): al armarlo pasa a 3

// Por qué no se arma un pedido, según su estado (el 6 sí se arma)
const MENSAJE_NO_SE_ARMA = {
  1: 'El pedido todavía no está confirmado',
  2: 'Todavía está En preparación: falta cocinar',
  3: 'El pedido ya está Listo para entregar',
  4: 'El pedido ya se entregó',
  5: 'Un pedido anulado no se arma'
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/armado?fecha=AAAA-MM-DD → los pedidos que se ENTREGAN ese día, para armar las bandejas (solo lee)
// ENTRADA: fecha en la dirección (obligatoria, una fecha que exista)
// SALIDA:  [{ id, fecha_entrega, id_estado, tipo_entrega, cliente_nombre, cliente_direccion, cliente_telefono,
//            observaciones, metodo_pago, pagado, total, barrios: { nombre }, armado_en, armado_por, armado_por_nombre,
//            pedido_detalles: [{ id, cantidad, cantidad_de_heladera, personalizado, observaciones_plato, listo,
//                                productos: { nombre, codigo_plato } }] }]
//          · 400 fecha inválida · 500
// Ej: GET /api/armado?fecha=2026-10-29 → [{ id: 81, cliente_nombre: 'Luquitas Gómez', armado_en: null, … }]
//     GET /api/armado?fecha=2026-02-30 → 400
// Trae Delivery y Retiro, en estado 2, 6 y 3 (no 1, 4 ni 5), por número de pedido.
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/armado', requireAuth, requireRol(...ROLES_ARMADO), async (req, res) => {
  // 1. La fecha: AAAA-MM-DD que exista de verdad (leerFechaPara rechaza 2026-02-30)
  const fecha = leerFechaPara(req.query.fecha);
  if (!fecha) return res.status(400).json({ error: 'La fecha tiene que tener el formato AAAA-MM-DD' });

  try {
    // 2. Los pedidos de ese día, con sus renglones y su barrio
    const { data, error } = await supabase
      .from('pedidos')
      .select(`
        id,
        fecha_entrega,
        id_estado,
        tipo_entrega,
        cliente_nombre,
        cliente_direccion,
        cliente_telefono,
        observaciones,
        metodo_pago,
        pagado,
        total,
        armado_en,
        armado_por,
        barrios ( nombre ),
        pedido_detalles (
          id,
          cantidad,
          cantidad_de_heladera,
          personalizado,
          observaciones_plato,
          listo,
          productos ( nombre, codigo_plato )
        )
      `)
      .eq('fecha_entrega', fecha)                                 // los que se entregan ese día
      .in('id_estado', ESTADOS_ARMADO)                            // en 2, 6 o 3
      .order('id', { ascending: true });                          // por número de pedido
    if (error) return errorInterno(res, error);
    const pedidos = data || [];

    // 3. El nombre de quien armó cada uno. Primero los ids, sin repetir (Set = sin repetidos; filter(Boolean) saca los vacíos)
    //    Ej: [uuidJuan, null, uuidJuan] → [uuidJuan]
    const idsArmadores = [...new Set(pedidos.map(p => p.armado_por).filter(Boolean))];
    const consultaNombres = idsArmadores.length > 0
      ? await supabase.from('usuarios').select('id, nombre').in('id', idsArmadores)
      : { data: [], error: null };                                // si nadie armó nada, no se pregunta
    if (consultaNombres.error) return errorInterno(res, consultaNombres.error);
    const nombrePorId = {};                                       // { id: nombre }
    (consultaNombres.data || []).forEach(usuario => { nombrePorId[usuario.id] = usuario.nombre; });

    // 4. Cada pedido con el nombre de quien lo armó (null si no está armado)
    res.json(pedidos.map(p => ({ ...p, armado_por_nombre: nombrePorId[p.armado_por] || null })));
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pedidos/:id/armado → marca un pedido como armado (el botón "✓ Pedido armado") y lo pasa a 3
// ENTRADA: el número de pedido en la dirección y { fecha } en el body (el día que está mirando la pantalla).
//          El usuario que arma sale del token, nunca del body.
// SALIDA:  { mensaje, pedido: { id, armado_en, armado_por, id_estado: 3 } } · 400 número o fecha inválidos · 404 no existe
//          · 409 no está en 6 (sin confirmar / en preparación / ya Listo / entregado / anulado) / de otro día / ya armado
//            / falta cocinar / faltan insumos · 500
// Ej: #81 del 29/10 en 6 "Por armar" → { mensaje: 'Pedido #081 armado: Listo para entregar', pedido: { id: 81, id_estado: 3, … } }
//     #82 en 2 con 2 fideos sin sal sin hacer → 409 'Todavía está En preparación: falta cocinar' (no marca ni pasa a 3)
//     #81 otra vez → 409 'El pedido ya está Listo para entregar'
// (05/11) Armar es lo que pone "Listo para Entregar": el recorrido siempre pasa por acá (la cocina ya no lo pone).
// Los pasos 7 (falta cocinar) y 8 (descontar) quedan como segundo control: en 6 ya está todo cocinado y descontado.
// La marca y el estado se guardan en UNA sola actualización del pedido: no puede quedar armado pero sin pasar a 3.
// No se puede deshacer: no hay "desarmar".
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/pedidos/:id/armado', requireAuth, requireRol(...ROLES_ARMADO), async (req, res) => {
  const id = Number(req.params.id);                               // el pedido, de la dirección (Number: "12abc" no pasa)
  const fecha = leerFechaPara(req.body?.fecha);                   // el día de la pantalla (o null si no sirve)

  // 1. El número de pedido: entero, mayor a 0 y que entre en la base
  const idInvalido = !Number.isInteger(id) || id <= 0 || id > ENTERO_MAXIMO_BASE;
  if (idInvalido) return res.status(400).json({ error: 'ID de pedido inválido' });

  // 2. La fecha: AAAA-MM-DD que exista de verdad
  if (!fecha) return res.status(400).json({ error: 'La fecha tiene que tener el formato AAAA-MM-DD' });

  try {
    // 3. El pedido, con lo que hace falta para controlarlo
    const { data: pedido, error: errLectura } = await supabase
      .from('pedidos')
      .select('id, id_estado, fecha_entrega, armado_en, pedido_detalles ( cantidad, cantidad_de_heladera, listo, observaciones_plato, productos ( nombre ) )')
      .eq('id', id)
      .maybeSingle();                                             // si no existe, data viene vacío (no es un error)
    if (errLectura) return errorInterno(res, errLectura);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

    // 4. (05/11) Solo se arma un pedido en 6 "Por armar" (MENSAJE_NO_SE_ARMA dice por qué no los demás)
    const noEstaPorArmar = pedido.id_estado !== ESTADO_PARA_ARMAR;
    // ¿no está Por armar? SÍ: en 1, 2, 3, 4 o anulado · NO: en 6
    if (noEstaPorArmar) {
      const mensajeEstado = MENSAJE_NO_SE_ARMA[pedido.id_estado] || 'Solo se arma un pedido Por armar';
      return res.status(409).json({ error: mensajeEstado });
    }

    // 5. Tiene que ser del día que está mirando la pantalla
    if (pedido.fecha_entrega !== fecha) {
      const entrega = fechas.fechaDDMMAAAA(fechas.parseFechaLocal(pedido.fecha_entrega));   // ej: "29/10/2026"
      return res.status(409).json({ error: `El pedido no se entrega ese día (se entrega el ${entrega})` });
    }

    // 6. Si ya estaba armado, no se arma otra vez
    if (pedido.armado_en) return res.status(409).json({ error: 'El pedido ya estaba armado' });

    // 7. No le tiene que faltar cocinar nada: un renglón con viandas de la cocina (cantidad − cantidad_de_heladera)
    //    que todavía no está listo. La misma cuenta que usa la pantalla. Ej: 2 fideos "sin sal" con listo = false
    const sinCocinar = (pedido.pedido_detalles || []).filter(detalle => {
      const deCocina = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera ?? 0);   // vacío cuenta como 0
      return deCocina > 0 && !detalle.listo;
    });
    if (sinCocinar.length > 0) {
      // Ej: "2 fideos (sin sal)" · "1 canelones"
      const lista = sinCocinar.map(detalle => {
        const deCocina = Number(detalle.cantidad) - Number(detalle.cantidad_de_heladera ?? 0);
        const texto = detalle.observaciones_plato ? ` (${detalle.observaciones_plato})` : '';
        return `${deCocina} ${detalle.productos?.nombre || 'plato'}${texto}`;
      }).join(', ');
      return res.status(409).json({ error: `Todavía falta cocinar: ${lista}. Cuando la cocina lo marque como listo, se puede armar.` });
    }

    // 8. (05/11) Los insumos de lo que cocinó la cocina: ya se descontaron al pasar a 6 (segundo control).
    //    Si ya se descontaron, la base no hace nada. Un pedido todo de heladera no descuenta nada.
    const descuento = await descontarStockPedido(id, req.usuario.id);
    // ¿no se pudieron descontar? SÍ: pedido anulado (409) o se cortó la base (500) · NO: se descontaron o ya estaban
    if (descuento.status) {
      return res.status(descuento.status).json({ error: descuento.error });
    }

    // 9. Se guarda la marca Y el estado 3 juntos, en una sola actualización. Solo si sigue sin armar y en 6: si dos lo
    //    tocan a la vez, o lo anulan justo, el segundo no cambia nada. El usuario sale del token.
    const { data: guardados, error: errGuardar } = await supabase
      .from('pedidos')
      .update({ armado_en: new Date().toISOString(), armado_por: req.usuario.id, id_estado: 3 })
      .eq('id', id)
      .is('armado_en', null)                                      // solo si nadie lo armó recién
      .eq('id_estado', ESTADO_PARA_ARMAR)                         // y si sigue en 6 (nadie lo anuló ni lo pasó recién)
      .select('id, armado_en, armado_por, id_estado');
    if (errGuardar) return errorInterno(res, errGuardar);
    const noCambioNada = !guardados || guardados.length === 0;
    // ¿no se guardó? SÍ: otro lo armó o lo anuló justo · NO: quedó armado y en 3
    if (noCambioNada) {
      return res.status(409).json({ error: 'El pedido cambió mientras tanto (ya estaba armado o lo anularon)' });
    }

    const numero = String(id).padStart(3, '0');                   // ej: 81 → "081"
    res.json({ mensaje: `Pedido #${numero} armado: Listo para entregar`, pedido: guardados[0] });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API PLANES (para modal de recetas)
   ====================================================== */

// GET /api/planes → planes activos con su abreviatura (codigo_plan) y su contador de platos
// SALIDA: [{ id, nombre, codigo_plan, ultimo_numero_plato }]. Lo usan Combos (el select de planes)
//         y la ventana "Abreviaturas de los planes" de Generar Receta.
// 28/10 (código de plato): se suma ultimo_numero_plato (el último número que se dio en el plan).
app.get('/api/planes', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data, error } = await supabase
    .from('planes')
    .select('id, nombre, codigo_plan, ultimo_numero_plato')
    .eq('activo', true)
    .order('nombre', { ascending: true });
  if (error) return errorInterno(res, error);
  res.json(data || []);
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/planes/:id/siguiente-codigo → el código que le TOCARÍA al próximo plato del plan (solo para mostrar)
// ENTRADA: el número del plan en la dirección
// SALIDA:  { codigo: 'F4' } · 400 número inválido · 404 no existe o está desactivado · 409 el plan no tiene abreviatura
// Ej: Mantenimiento (F) con el contador en 3 → { codigo: 'F4' }
// No toma el número: el código de verdad lo da la base al guardar (tomar_codigo_plato / cambiar_plan_plato).
// Si en el medio alguien crea otro plato del mismo plan, al guardar sale el siguiente (y la pantalla lo muestra).
// 28/10: antes buscaba el número más alto leyendo los códigos; ahora usa el contador del plan (no reutiliza números).
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/planes/:id/siguiente-codigo', requireAuth, requireRol(6, 5), async (req, res) => {
  const idPlan = leerIdPlan(req.params.id);                       // el plan, controlado
  if (idPlan === null) return res.status(400).json({ error: 'ID de plan inválido' });

  try {
    const { data: plan, error } = await supabase                  // pide a la base…
      .from('planes')                                             // …el plan…
      .select('codigo_plan, ultimo_numero_plato')                 // …su abreviatura y su contador…
      .eq('id', idPlan)                                           // …de este número…
      .eq('activo', true)                                         // …si está activo
      .maybeSingle();                                             // (uno solo, o null)
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!plan) return res.status(404).json({ error: 'Plan no encontrado' });
    if (!plan.codigo_plan) return res.status(409).json({ error: 'Este plan no tiene abreviatura: cargala en "Abreviaturas de los planes"' });

    const siguiente = (Number(plan.ultimo_numero_plato) || 0) + 1; // el número que vendría
    res.json({ codigo: plan.codigo_plan + siguiente });           // ej: "F" + 4 = "F4"
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/planes/:id/abreviatura → cambia la abreviatura de un plan y el código de sus platos (F3 → M3)
//                                   (ventana "Abreviaturas de los planes" de Generar Receta)
// ENTRADA: el número del plan en la dirección y { abreviatura } en el body (de 1 a 4 letras; se pasa a mayúscula)
// SALIDA:  { mensaje, abreviatura_anterior, abreviatura_nueva, platos_cambiados }
//          · 400 dato inválido · 409 ya la usa otro plan o el plan no existe (la base no cambia nada) · 500
// Ej: plan 2, { abreviatura: 'M' } → { abreviatura_anterior: 'F', abreviatura_nueva: 'M', platos_cambiados: 3 }
// Lo hace la base (cambiar_abreviatura_plan, sql/codigo_plato.sql), todo junto o nada.
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/planes/:id/abreviatura', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. Los datos: el plan (número válido) y la abreviatura (texto de 1 a 4 letras, sin números)
  const idPlan = leerIdPlan(req.params.id);
  if (idPlan === null) return res.status(400).json({ error: 'ID de plan inválido' });
  const abreviatura = typeof req.body?.abreviatura === 'string' ? req.body.abreviatura.trim().toUpperCase() : '';  // ?. = "si vino body, su abreviatura"
  if (!/^[A-Z]{1,4}$/.test(abreviatura)) return res.status(400).json({ error: 'La abreviatura tiene que tener de 1 a 4 letras, sin números' });

  try {
    // 2. La base cambia la abreviatura y los códigos de sus platos, todo junto
    const { data, error } = await supabase.rpc('cambiar_abreviatura_plan', {
      p_id_plan:     idPlan,                                      // qué plan
      p_abreviatura: abreviatura                                  // la abreviatura nueva
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!data || !data.ok) return res.status(409).json({ error: data?.error || 'No se pudo cambiar la abreviatura' });

    res.json({                                                    // listo:
      mensaje:              'Abreviatura cambiada',
      abreviatura_anterior: data.abreviatura_anterior,            // la de antes
      abreviatura_nueva:    data.abreviatura_nueva,               // la de ahora
      platos_cambiados:     data.platos_cambiados                 // cuántos platos cambiaron de código
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API PLANES (pantalla "Catálogo": pantallas/catalogo/catalogo.html)
   Mismos roles que Combos y Generar Receta (6, 5). Nada se borra: se desactiva.
   Cada ruta escribe en UNA sola tabla con UNA sola instrucción: no hace falta una función de la base.
   (16/11) Sin categorías: la tienda muestra los planes y sus combos. La tabla categorias queda en la base, sin usarse.
   La abreviatura de un plan que ya existe se cambia en "Abreviaturas de los planes" (también cambia el código de sus platos).
   Funciones de ayuda: leerNombreCatalogo, leerFraseCatalogo, nombreYaUsado y subirFotoCatalogo.
   ====================================================== */

const LARGO_MAXIMO_NOMBRE_CATALOGO = 100;   // el nombre de un plan
const LARGO_MAXIMO_FRASE_CATALOGO  = 200;   // la frase corta de la tarjeta

// leerNombreCatalogo → controla un nombre
// ENTRADA: lo que vino en el body
// SALIDA:  el nombre sin espacios en las puntas, o null si no sirve (no es texto, está vacío o es muy largo)
// Ej: '  Keto ' → 'Keto' · '' → null · 12 → null
function leerNombreCatalogo(valor) {
  if (typeof valor !== 'string') return null;
  const nombre = valor.trim();
  const nombreValido = nombre !== '' && nombre.length <= LARGO_MAXIMO_NOMBRE_CATALOGO;
  return nombreValido ? nombre : null;
}

// leerFraseCatalogo → controla la frase de la tarjeta (es opcional, pero hay que mandarla: null = sin frase)
// ENTRADA: lo que vino en el body
// SALIDA:  { frase: texto o null } · o { error } si no sirve
// Ej: ' Para la semana ' → { frase: 'Para la semana' } · '' → { frase: null } · sin mandar → { error }
function leerFraseCatalogo(valor) {
  if (valor === null) return { frase: null };
  if (typeof valor !== 'string') return { error: 'La frase tiene que ser un texto' };
  const frase = valor.trim();
  if (frase.length > LARGO_MAXIMO_FRASE_CATALOGO) return { error: `La frase admite hasta ${LARGO_MAXIMO_FRASE_CATALOGO} caracteres` };
  return { frase: frase || null };
}

// nombreYaUsado → mira si otro plan ya tiene ese nombre (sin importar mayúsculas)
// ENTRADA: tabla ('planes', la escribe cada ruta), el nombre y el id propio (null al crear)
// SALIDA:  true o false. Si falla la base, lanza el error (lo atrapa el try de la ruta)
// Ej: 'keto' con un plan 4 llamado 'KETO': al crear → true · al editar el plan 4 → false
async function nombreYaUsado(tabla, nombre, idPropio) {
  const { data, error } = await supabase.from(tabla).select('id, nombre');
  if (error) throw error;
  const buscado = nombre.toLowerCase();
  // some responde true si AL MENOS UNA fila cumple. Ej: [{ id: 4, nombre: 'KETO' }] y 'keto' → true
  return (data || []).some(fila => fila.id !== idPropio && String(fila.nombre).toLowerCase() === buscado);
}

// subirFotoCatalogo → sube la foto de un plan o un combo y guarda su dirección (como la foto de un plato)
// ENTRADA: req y res de la ruta, la tabla y la carpeta del Storage (las escribe cada ruta).
//          En el body: { imagen_base64, tipo }. Formatos: JPG, PNG o WebP, hasta 2 MB.
// SALIDA:  responde { mensaje, imagen } · 400 dato inválido · 404 no existe · 500
// Ej: plan 2 con un JPG → sube planes/2.jpg y guarda su dirección en planes.imagen
async function subirFotoCatalogo(req, res, tabla, carpeta) {
  const id = leerIdPlan(req.params.id);   // leerIdPlan sirve para cualquier número de la dirección: entero, mayor a 0 y que entre en la base
  if (id === null) return res.status(400).json({ error: 'Número inválido' });

  const { imagen_base64, tipo } = req.body || {};
  const extension = EXTENSIONES_IMAGEN[tipo];   // solo los formatos de la lista: de acá sale la extensión del archivo
  if (typeof imagen_base64 !== 'string' || imagen_base64 === '') return res.status(400).json({ error: 'Falta la imagen' });
  if (!extension) return res.status(400).json({ error: 'Formato de imagen no soportado. Usá JPG, PNG o WebP.' });

  try {
    const buffer = Buffer.from(imagen_base64, 'base64');
    if (buffer.length > TAMANIO_MAX_IMAGEN) return res.status(400).json({ error: 'La imagen supera el tamaño máximo permitido (2MB).' });

    // Tiene que existir antes de subir nada
    const { data: existente, error: errorBusqueda } = await supabase.from(tabla).select('id').eq('id', id).maybeSingle();
    if (errorBusqueda) return errorInterno(res, errorBusqueda);
    if (!existente) return res.status(404).json({ error: 'No se encontró' });

    // La misma dirección para cada uno: al subir otra foto del mismo tipo, se reemplaza la anterior
    const rutaArchivo = `${carpeta}/${id}.${extension}`;
    const { error: errorSubida } = await supabase.storage
      .from(BUCKET_IMAGENES_PRODUCTOS)
      .upload(rutaArchivo, buffer, { contentType: tipo, upsert: true });
    if (errorSubida) return errorInterno(res, errorSubida);

    // ?v=…: si la foto se reemplaza, el navegador no sigue mostrando la vieja
    const { data: publica } = supabase.storage.from(BUCKET_IMAGENES_PRODUCTOS).getPublicUrl(rutaArchivo);
    const imagen = `${publica.publicUrl}?v=${Date.now()}`;

    const { error: errorGuardar } = await supabase.from(tabla).update({ imagen }).eq('id', id);
    if (errorGuardar) return errorInterno(res, errorGuardar);

    res.json({ mensaje: 'Foto guardada', imagen });
  } catch (e) {
    errorInterno(res, e);
  }
}

// GET /api/planes/todos → todos los planes (activos y desactivados) para la pantalla del panel
// SALIDA: [{ id, nombre, codigo_plan, imagen, descripcion, activo }]
app.get('/api/planes/todos', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data, error } = await supabase
    .from('planes')
    .select('id, nombre, codigo_plan, imagen, descripcion, activo')
    .order('id', { ascending: true });
  if (error) return errorInterno(res, error);
  res.json(data || []);
});

// POST /api/planes → crea un plan activo
// ENTRADA: { nombre, abreviatura, descripcion } (descripcion puede ser null)
// SALIDA:  { mensaje, plan } · 400 dato inválido · 409 nombre o abreviatura repetidos · 500
// Ej: { nombre: 'Keto', abreviatura: 'ke', descripcion: null } → plan con codigo_plan 'KE' y contador en 0 (su primer plato es KE1)
// El cocinero no se manda: queda vacío, como un plan sin asignar. Cada plato lleva el suyo o se asigna después.
app.post('/api/planes', requireAuth, requireRol(6, 5), async (req, res) => {
  const nombre = leerNombreCatalogo(req.body?.nombre);
  if (nombre === null) return res.status(400).json({ error: `Escribí un nombre de hasta ${LARGO_MAXIMO_NOMBRE_CATALOGO} caracteres` });
  // La misma regla que la base y que PUT /api/planes/:id/abreviatura: de 1 a 4 letras, en mayúscula
  const abreviatura = typeof req.body.abreviatura === 'string' ? req.body.abreviatura.trim().toUpperCase() : '';
  if (!/^[A-Z]{1,4}$/.test(abreviatura)) return res.status(400).json({ error: 'La abreviatura tiene que tener de 1 a 4 letras, sin números' });
  const lecturaFrase = leerFraseCatalogo(req.body.descripcion);
  if (lecturaFrase.error) return res.status(400).json({ error: lecturaFrase.error });

  try {
    if (await nombreYaUsado('planes', nombre, null)) return res.status(409).json({ error: 'Ya hay un plan con ese nombre' });

    const { data: usada, error: errorUsada } = await supabase.from('planes').select('id').eq('codigo_plan', abreviatura).maybeSingle();
    if (errorUsada) return errorInterno(res, errorUsada);
    if (usada) return res.status(409).json({ error: `La abreviatura ${abreviatura} ya la usa otro plan` });

    const { data, error } = await supabase
      .from('planes')
      .insert({
        nombre,
        codigo_plan:         abreviatura,
        descripcion:         lecturaFrase.frase,
        ultimo_numero_plato: 0,      // el contador del plan: su primer plato va a ser el 1
        activo:              true
      })
      .select('id, nombre, codigo_plan, imagen, descripcion, activo')
      .single();
    // 23505 = la base rechazó un dato repetido: si dos personas crean la misma abreviatura a la vez, el índice único frena a la segunda
    if (error && error.code === '23505') return res.status(409).json({ error: `La abreviatura ${abreviatura} ya la usa otro plan` });
    if (error) return errorInterno(res, error);
    res.json({ mensaje: 'Plan creado', plan: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// PUT /api/planes/:id → edita el nombre y la frase de un plan (la abreviatura va por su ruta propia)
// ENTRADA: el número en la dirección y { nombre, descripcion } (descripcion puede ser null)
// SALIDA:  { mensaje, plan } · 400 dato inválido · 404 no existe · 409 nombre repetido · 500
app.put('/api/planes/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  const idPlan = leerIdPlan(req.params.id);
  if (idPlan === null) return res.status(400).json({ error: 'ID de plan inválido' });
  const nombre = leerNombreCatalogo(req.body?.nombre);
  if (nombre === null) return res.status(400).json({ error: `Escribí un nombre de hasta ${LARGO_MAXIMO_NOMBRE_CATALOGO} caracteres` });
  const lecturaFrase = leerFraseCatalogo(req.body.descripcion);
  if (lecturaFrase.error) return res.status(400).json({ error: lecturaFrase.error });

  try {
    if (await nombreYaUsado('planes', nombre, idPlan)) return res.status(409).json({ error: 'Ya hay un plan con ese nombre' });

    const { data, error } = await supabase
      .from('planes')
      .update({ nombre, descripcion: lecturaFrase.frase })
      .eq('id', idPlan)
      .select('id, nombre, codigo_plan, imagen, descripcion, activo')
      .maybeSingle();
    if (error) return errorInterno(res, error);
    if (!data) return res.status(404).json({ error: 'Plan no encontrado' });
    res.json({ mensaje: 'Plan actualizado', plan: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// PUT /api/planes/:id/activo → activa o desactiva un plan (nunca se borra)
// ENTRADA: el número en la dirección y { activo: true o false }
// SALIDA:  { mensaje, plan } · 400 dato inválido · 404 no existe · 500
// Al desactivarlo, sus combos dejan de verse en la web y de poder comprarse (crear_pedido_combos pide un plan activo).
app.put('/api/planes/:id/activo', requireAuth, requireRol(6, 5), async (req, res) => {
  const idPlan = leerIdPlan(req.params.id);
  if (idPlan === null) return res.status(400).json({ error: 'ID de plan inválido' });
  const activo = req.body?.activo;
  if (typeof activo !== 'boolean') return res.status(400).json({ error: 'El estado tiene que ser true o false' });

  try {
    // El plan tiene que existir (16/11: sin categorías, ya no se mira si su categoría está activa)
    const { data: plan, error: errorPlan } = await supabase
      .from('planes')
      .select('id')
      .eq('id', idPlan)
      .maybeSingle();
    if (errorPlan) return errorInterno(res, errorPlan);
    if (!plan) return res.status(404).json({ error: 'Plan no encontrado' });

    const { data, error } = await supabase
      .from('planes')
      .update({ activo })
      .eq('id', idPlan)
      .select('id, nombre, activo')
      .maybeSingle();
    if (error) return errorInterno(res, error);
    const mensaje = activo ? 'Plan activado' : 'Plan desactivado';
    res.json({ mensaje, plan: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// POST /api/planes/:id/imagen → la foto de un plan. Ver subirFotoCatalogo
app.post('/api/planes/:id/imagen', requireAuth, requireRol(6, 5), (req, res) => subirFotoCatalogo(req, res, 'planes', 'planes'));

// POST /api/combos/:id/imagen → (13/11) la foto de un combo. Ver subirFotoCatalogo (la misma de los planes:
// JPG, PNG o WebP, hasta 2 MB; queda en combos/ID.ext y su dirección en combos.imagen)
app.post('/api/combos/:id/imagen', requireAuth, requireRol(6, 5), (req, res) => subirFotoCatalogo(req, res, 'combos', 'combos'));

// POST /api/productos/con-receta → crea producto nuevo + receta de forma atómica
// Body: { nombre, id_plan, precio, insumos: [{ id_insumo, cantidad_necesaria, unidad_medida }] }
// (05/11) Sin precio válido → 400, antes de pedir el código del plato: con ese dato mal no se gasta ningún código.
app.post('/api/productos/con-receta', requireAuth, requireRol(6, 5), async (req, res) => {
  const { nombre, id_plan, precio, descuento, insumos } = req.body;
  const idCocinero = req.body.id_cocinero || null; // opcional: null = usa el cocinero del plan

  if (!nombre || !nombre.trim()) return res.status(400).json({ error: 'El nombre del producto es requerido' });
  if (!id_plan)                   return res.status(400).json({ error: 'El plan es requerido' });
  if (!insumos || insumos.length === 0) return res.status(400).json({ error: 'Agregá al menos un insumo' });

  // (05/11) El precio: un número, 0 o más. typeof = de qué tipo es el dato; Number.isFinite = ¿es un número de verdad?
  const precioInvalido = typeof precio !== 'number' || !Number.isFinite(precio) || precio < 0;
  // ¿el precio está mal? SÍ: sin precio, null, "abc", -5 · NO: 1000, 0
  if (precioInvalido) {
    return res.status(400).json({ error: 'Ingresá un precio válido' });
  }

  // (16/12) El nombre hasta 60 letras (hoy el más largo tiene 44), y precio, descuento y cantidades dentro de sus límites
  const nombrePlatoLargo = nombre.trim().length > 60;
  // ¿el nombre pasa de 60 letras? SÍ: 100 letras · NO: 'Pollo al horno con papas'
  if (nombrePlatoLargo) {
    return res.status(400).json({ error: 'El nombre admite hasta 60 caracteres' });
  }
  const platoMalo = revisarDatosReceta(req.body);
  // ¿hay un dato fuera de límite? SÍ: precio 999999999 · NO: lo que manda Generar receta
  if (platoMalo) {
    return res.status(400).json({ error: platoMalo });
  }

  // Antes de crear nada: si viene cocinero, tiene que ser un usuario con rol cocinero
  if (idCocinero) {
    const invalido = await validarCocinero(idCocinero);
    if (invalido) return res.status(invalido.status).json({ error: invalido.error });
  }

  // El plan: un número entero mayor a 0 (que exista, esté activo y tenga abreviatura lo controla la base)
  const idPlan = leerIdPlan(id_plan);
  if (idPlan === null) return res.status(400).json({ error: 'El plan es inválido' });

  try {
    // El código del plato lo da la base (tomar_codigo_plato, sql/codigo_plato.sql): abreviatura del plan + el
    // siguiente número de su contador, en una sola instrucción (dos altas a la vez nunca reciben el mismo).
    // Si la pantalla mandara un código, no se usa. 28/10: antes se calculaba acá, leyendo los códigos.
    const { data: codigo, error: errCodigo } = await supabase.rpc('tomar_codigo_plato', { p_id_plan: idPlan });
    if (errCodigo) return errorInterno(res, errCodigo);           // si falló la base: 500
    if (!codigo || !codigo.ok) return res.status(400).json({ error: codigo?.error || 'No se pudo armar el código del plato' });
    const codigo_plato = codigo.codigo;                           // ej: "F4"

    // Paso 1: insertar el nuevo producto
    const { data: producto, error: errProducto } = await supabase
      .from('productos')
      .insert({
        nombre:       nombre.trim(),
        id_plan:      idPlan,
        codigo_plato,
        precio:       precio    != null ? Number(precio)    : null,
        descuento:    descuento != null ? Number(descuento) : null,
        id_cocinero:  idCocinero,
        activo:       true
      })
      .select()
      .single();

    if (errProducto) return errorInterno(res, errProducto);

    // Paso 2: insertar la receta (producto_insumo)
    const filas = insumos.map(ins => ({
      id_producto:        producto.id,
      id_insumo:          parseInt(ins.id_insumo),
      cantidad_necesaria: Number(ins.cantidad_necesaria),
      unidad_medida:      ins.unidad_medida
    }));

    const { error: errReceta } = await supabase
      .from('producto_insumo')
      .insert(filas);

    if (errReceta) {
      // Rollback manual: borrar el producto recién creado
      await supabase.from('productos').delete().eq('id', producto.id);
      return errorInterno(res, errReceta);
    }

    res.json({ mensaje: 'Producto y receta creados correctamente', producto });
  } catch (e) {
    errorInterno(res, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/productos/:id/plan → pasa un plato a otro plan, con su código nuevo (Generar Receta → Editar)
// ENTRADA: el número del plato en la dirección y { id_plan } en el body
// SALIDA:  { mensaje, codigo_anterior, codigo_nuevo } · 400 dato inválido
//          · 409 el plato no existe, el plan nuevo no existe / está desactivado / no tiene abreviatura, o es el mismo · 500
// Ej: plato 4 (F3), { id_plan: 1 } con el contador de K en 4 → { codigo_anterior: 'F3', codigo_nuevo: 'K5' }
// El código lo da la base (cambiar_plan_plato, sql/codigo_plato.sql), todo junto: la pantalla solo muestra el aviso.
// Lo guardado (pedidos, pedidos a cocina, heladera, menús de combos) apunta al número del plato: no se rompe nada.
// ─────────────────────────────────────────────────────────────────────────────
app.put('/api/productos/:id/plan', requireAuth, requireRol(6, 5), async (req, res) => {
  // 1. Los datos: el plato y el plan nuevo, números enteros mayores a 0
  const idProducto = leerIdPlan(req.params.id);                   // (la misma regla de número que un plan)
  if (idProducto === null) return res.status(400).json({ error: 'ID de plato inválido' });
  const idPlan = leerIdPlan(req.body?.id_plan);                   // ?. = "si vino body, su id_plan"
  if (idPlan === null) return res.status(400).json({ error: 'Elegí un plan' });

  try {
    // 2. La base pasa el plato al plan nuevo y le da el código nuevo, todo junto
    const { data, error } = await supabase.rpc('cambiar_plan_plato', {
      p_id_producto: idProducto,                                  // qué plato
      p_id_plan:     idPlan                                       // a qué plan
    });
    if (error) return errorInterno(res, error);                   // si falló la base: 500
    if (!data || !data.ok) return res.status(409).json({ error: data?.error || 'No se pudo cambiar el plan' });

    res.json({                                                    // listo:
      mensaje:         'Plan cambiado',
      codigo_anterior: data.codigo_anterior,                      // ej: F3
      codigo_nuevo:    data.codigo_nuevo                          // ej: K5
    });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* ======================================================
   API USUARIOS (gestión interna de personal)
   ====================================================== */

// GET /api/usuarios → lista completa de usuarios
app.get('/api/usuarios', requireAuth, requireRol(6, 5), async (req, res) => {
  const { data, error } = await supabase
    .from('usuarios')
    .select('id, nombre, apellido, nombre_usuario, email, telefono, id_rol')
    .order('nombre', { ascending: true });

  if (error) return errorInterno(res, error);
  res.json(data || []);
});

// Roles: 1 Administrador · 2 Cocinero · 3 Repartidor · 4 Consumidor final · 5 Dueño · 6 Administrador del sistema
const ROL_SISTEMA = 6;
const MENSAJE_SOLO_SISTEMA = 'Solo un Administrador del sistema puede asignar o modificar el rol "Administrador del sistema".';

// Valida el rol que se quiere asignar: que exista en la tabla roles y que el rol 6 solo lo asigne un rol 6.
// Quién asigna sale del token (si no hay token válido, no puede asignar el rol 6).
// Devuelve null si está bien, o { status, error }.
async function validarAsignacionDeRol(req, idRol) {
  if (!Number.isInteger(idRol)) return { status: 400, error: 'Rol inválido' };

  const { data: rol, error } = await supabase.from('roles').select('id').eq('id', idRol).maybeSingle();
  if (error) return { status: 500, error: mensajeInterno(error) };
  if (!rol) return { status: 400, error: 'El rol elegido no existe' };

  if (idRol === ROL_SISTEMA && leerToken(req)?.rol !== ROL_SISTEMA) {
    return { status: 403, error: MENSAJE_SOLO_SISTEMA };
  }
  return null;
}

// POST /api/usuarios/crear → dar de alta un nuevo empleado
// Body: { nombre, apellido, nombre_usuario, email, telefono, contraseña, id_rol }
// La columna en la BD se llama "contrasena" (sin ñ)
app.post('/api/usuarios/crear', requireAuth, requireRol(6, 5), async (req, res) => {
  const { nombre, apellido, nombre_usuario, email, telefono, id_rol } = req.body;
  const contraseña = req.body['contraseña'];

  if (!nombre || !apellido || !nombre_usuario || !email || !contraseña || !id_rol) {
    return res.status(400).json({ error: 'Nombre, apellido, nombre de usuario, email, contraseña y rol son requeridos' });
  }

  // (16/12) Ningún texto pasa su largo máximo (LARGOS_USUARIO)
  const largoMalCrear = revisarLargos(req.body, LARGOS_USUARIO);
  // ¿algún texto es muy largo? SÍ: un usuario de 40 letras · NO: 'cele'
  if (largoMalCrear) {
    return res.status(400).json({ error: largoMalCrear });
  }

  const rolInvalido = await validarAsignacionDeRol(req, Number(id_rol));
  if (rolInvalido) return res.status(rolInvalido.status).json({ error: rolInvalido.error });

  // Verificar que el email no esté ya registrado
  const { data: existente } = await supabase
    .from('usuarios')
    .select('id')
    .ilike('email', email)
    .limit(1);

  if (existente && existente.length > 0) {
    return res.status(400).json({ error: 'Ya existe un usuario registrado con ese email' });
  }

  const nuevoRegistro = {
    nombre,
    apellido,
    nombre_usuario: nombre_usuario.trim(),
    email,
    telefono: telefono || null,
    id_rol:   parseInt(id_rol)
  };
  const hashContrasenaCreate = await bcrypt.hash(contraseña, 10);
  nuevoRegistro['contrasena'] = hashContrasenaCreate;

  try {
    const { data, error } = await supabase
      .from('usuarios')
      .insert(nuevoRegistro)
      .select('id, nombre, apellido, nombre_usuario, email, telefono, id_rol')
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'El nombre de usuario ya está en uso. Por favor, elige otro.' });
      }
      return errorInterno(res, error);
    }
    res.json({ mensaje: 'Usuario creado correctamente', usuario: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// PUT /api/usuarios/:id → editar datos de un usuario existente
// Body: { nombre, apellido, nombre_usuario, email, telefono?, contraseña?, id_rol }
app.put('/api/usuarios/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id } = req.params;
  const { nombre, apellido, nombre_usuario, email, telefono, id_rol } = req.body;
  const nuevaContrasena = req.body['contraseña'];

  if (!nombre || !apellido || !nombre_usuario || !email || !id_rol) {
    return res.status(400).json({ error: 'Nombre, apellido, nombre de usuario, email y rol son requeridos' });
  }

  // (16/12) Ningún texto pasa su largo máximo (LARGOS_USUARIO)
  const largoMalEditar = revisarLargos(req.body, LARGOS_USUARIO);
  // ¿algún texto es muy largo? SÍ: un email de 150 letras · NO: 'cele@mail.com'
  if (largoMalEditar) {
    return res.status(400).json({ error: largoMalEditar });
  }

  const rolInvalido = await validarAsignacionDeRol(req, Number(id_rol));
  if (rolInvalido) return res.status(rolInvalido.status).json({ error: rolInvalido.error });

  // Un Administrador del sistema solo lo puede modificar otro (si no, un rol 5 le podría bajar el rol o cambiarle la clave)
  const { data: actual, error: errActual } = await supabase.from('usuarios').select('id, id_rol').eq('id', id).maybeSingle();
  if (errActual && errActual.code !== '22P02') return errorInterno(res, errActual);
  if (!actual) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (actual.id_rol === ROL_SISTEMA && leerToken(req)?.rol !== ROL_SISTEMA) {
    return res.status(403).json({ error: MENSAJE_SOLO_SISTEMA });
  }

  const campos = {
    nombre,
    apellido,
    nombre_usuario: nombre_usuario.trim(),
    email,
    telefono: telefono || null,
    id_rol:   parseInt(id_rol)
  };
  if (nuevaContrasena && nuevaContrasena.trim()) {
    campos['contrasena'] = await bcrypt.hash(nuevaContrasena.trim(), 10);
  }

  try {
    const { data, error } = await supabase
      .from('usuarios')
      .update(campos)
      .eq('id', id)
      .select('id, nombre, apellido, nombre_usuario, email, telefono, id_rol')
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'El nombre de usuario ya está en uso. Por favor, elige otro.' });
      }
      return errorInterno(res, error);
    }
    res.json({ mensaje: 'Usuario actualizado correctamente', usuario: data });
  } catch (e) {
    errorInterno(res, e);
  }
});

// DELETE /api/usuarios/:id → eliminar un usuario
app.delete('/api/usuarios/:id', requireAuth, requireRol(6, 5), async (req, res) => {
  const { id } = req.params;

  // A un Administrador del sistema solo lo puede borrar otro Administrador del sistema
  const { data: aBorrar, error: errABorrar } = await supabase.from('usuarios').select('id_rol').eq('id', id).maybeSingle();
  if (errABorrar && errABorrar.code !== '22P02') return errorInterno(res, errABorrar);
  if (aBorrar?.id_rol === ROL_SISTEMA && req.usuario.rol !== ROL_SISTEMA) {
    return res.status(403).json({ error: 'Solo un Administrador del sistema puede borrar a otro Administrador del sistema.' });
  }

  const { error } = await supabase
    .from('usuarios')
    .delete()
    .eq('id', id);

  if (error) return errorInterno(res, error);
  res.json({ mensaje: 'Usuario eliminado correctamente' });
});

/* ======================================================
   MÓDULOS DEL MVC (las rutas que ya se mudaron a backend/modulos/)
   Van ANTES de los archivos estáticos.
   ====================================================== */
app.use(rutasCombos);   // las 7 rutas de la pantalla Combos (/api/combos...)
app.use(rutasPedidos);  // (26/11) Cargar pedido: /api/panel/planes-con-combos y /api/panel/pedidos-combos
app.use(rutasCatalogo); // las rutas de la web del cliente (/api/v1/planes y /api/v1/combos). (12/11) Las 6 viejas de /api/v1 se borraron

/* ======================================================
   SERVIR FRONTEND (ESTÁTICO)
   ====================================================== */

// 👉 carpeta frontend - DEBE SER AL FINAL DESPUÉS DE TODAS LAS APIS
app.use(express.static(path.join(__dirname, 'frontend')));// Sirve archivos estáticos (HTML, CSS, JS) desde la carpeta 'frontend'

// 👉 ruta raíz → index.html
app.get('/', (req, res) => {// Cuando se accede a la raíz, se envía el archivo index.html
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));// Asegura que se sirva el index.html correcto
});

/* ======================================================
   SERVER
   ====================================================== */

/* ======================================================
   API RECUPERAR CONTRASEÑA
   ====================================================== */

// POST /api/recuperar-password
// Body: { email }
// Genera una clave temporal, la persiste en usuarios.contraseña y la envía por email.
app.post('/api/recuperar-password', limiteRecuperarPassword, async (req, res) => {
  // Email normalizado (sin espacios, en minúsculas) y buscado exacto: sin comodines de ilike
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email) return res.status(400).json({ error: 'El email es requerido' });

  // La respuesta es siempre la misma, exista o no el email, para no revelar qué cuentas hay
  const RESPUESTA = { mensaje: 'Si el email está registrado, te enviamos una contraseña temporal.' };

  // 1. Buscar usuario por email
  const { data: usuario, error: errBusca } = await supabase
    .from('usuarios')
    .select('id, nombre, email')
    .eq('email', email)
    .limit(1)
    .maybeSingle();

  if (errBusca) return errorInterno(res, errBusca);
  if (!usuario) return res.json(RESPUESTA);

  // 2. Generar contraseña temporal de 8 caracteres alfanuméricos con un generador criptográfico
  //    (sin letras/números ambiguos: O, 0, I, l, 1)
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let claveTemporal = '';
  for (let i = 0; i < 8; i++) {
    claveTemporal += chars[crypto.randomInt(chars.length)];
  }

  // 3. Actualizar en Supabase — se guarda el HASH, no el texto plano
  // La clave en texto plano sólo viaja por email para que el usuario la escriba
  // La columna se llama "contrasena" (sin ñ) en PostgreSQL
  const campoActualizar = {};
  campoActualizar['contrasena'] = await bcrypt.hash(claveTemporal, 10);

  const { error: errUpdate } = await supabase
    .from('usuarios')
    .update(campoActualizar)
    .eq('id', usuario.id);

  if (errUpdate) {
    console.error('Error actualizando contraseña:', errUpdate);
    return res.json(RESPUESTA);
  }

  // 4. Enviar email con Nodemailer
  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS, // App Password de Gmail (no la contraseña normal de la cuenta)
      },
    });

    await transporter.sendMail({
      from: `"Fast Good" <${process.env.MAIL_USER}>`,
      to:   usuario.email,
      subject: 'Recuperación de acceso - Fast Good',
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#333;">
          <div style="background:#28a745;padding:1.2rem 1.5rem;border-radius:8px 8px 0 0;">
            <h2 style="margin:0;color:#fff;font-size:1.3rem;">🌿 Fast Good — Viandas Saludables</h2>
          </div>
          <div style="background:#f9f9f9;padding:1.8rem 1.5rem;border:1px solid #e0e0e0;border-top:none;border-radius:0 0 8px 8px;">
            <p>Hola <strong>${usuario.nombre}</strong>,</p>
            <p>Recibimos una solicitud para restablecer tu contraseña de acceso al sistema.</p>
            <p style="margin-bottom:0.5rem;">Tu nueva contraseña temporal es:</p>
            <div style="background:#fff;border:2px dashed #28a745;padding:1rem 1.5rem;border-radius:6px;text-align:center;margin:1rem 0;">
              <strong style="font-size:1.6rem;letter-spacing:0.12em;color:#28a745;">${claveTemporal}</strong>
            </div>
            <p>Iniciá sesión con esta contraseña y <strong>cámbiala cuanto antes</strong> desde tu perfil.</p>
            <p style="font-size:0.83rem;color:#999;margin-top:1.5rem;">
              Si no solicitaste este cambio, ignorá este email. Tu contraseña anterior sigue siendo válida solo si no hiciste esta solicitud.
            </p>
          </div>
          <p style="text-align:center;font-size:0.78rem;color:#bbb;margin-top:1rem;">Fast Good · Viandas Saludables &copy; 2025</p>
        </div>
      `,
    });

    res.json(RESPUESTA);

  } catch (errMail) {
    // La contraseña ya se actualizó pero el mail no salió: queda en el log del servidor.
    // Al cliente, la misma respuesta de siempre (una distinta revelaría que el email existe).
    console.error('Error al enviar email de recuperación:', errMail);
    res.json(RESPUESTA);
  }
});

// El manejador de errores (backend/middlewares/manejadorErrores.js): SIEMPRE el último app.use
app.use(manejadorErrores);

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
  console.log(`Accesible en red local via IP:3000`);
});

