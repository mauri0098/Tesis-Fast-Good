// ============================================================================
// adminSidebar.js — El menú de la izquierda de todas las pantallas del panel
//
// Arma el menú (logo, links, usuario y cerrar sesión) y la barra blanca de arriba ("Panel / [la pantalla]",
// la fecha de hoy y, en pantallas de menos de 900 px, el botón ☰). Corre apenas se lee (está al principio del <body>).
// Qué pantallas ve cada rol lo decide roles.js (la misma tabla que usa guard.js).
// El estilo está en compartido/menuPanel.css, que este archivo carga.
//
// Funciones:
//   toggleAdminSidebar → abre o cierra el menú en pantallas chicas (el ☰, lo oscuro de atrás o un link)
//   cargarDatosUsuario → escribe abajo del menú el nombre del usuario y su inicial (y la inicial en la barra)
//   achicarMenu        → achica el menú a solo íconos o lo vuelve a agrandar (la flechita del borde)
// ============================================================================

(function () {
  // Las direcciones se arman desde la raíz de la web ("/" = la carpeta frontend/): sirven desde cualquier carpeta
  const base = '/';

  // Inyecta el CSS del menú si no está ya cargado
  if (!document.querySelector('link[href*="menuPanel.css"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = base + 'compartido/menuPanel.css';
    document.head.appendChild(link);
  }

  // Solo las pantallas que el rol puede usar (la tabla está en roles.js, la misma que usa guard.js)
  const usuarioRol = parseInt(localStorage.getItem('usuario_rol') || '0', 10);

  // El menú, en orden: a qué grupo va cada pantalla, con qué ícono y con qué nombre ('' = sin grupo, arriba de todo).
  // Los grupos ya no llevan título: solo se separan con un poco de aire.
  // Los nombres son los de siempre, sin el emoji.
  // (11/11) El orden sigue el CAMINO DE UN PEDIDO: se consulta (1 → 2) → la cocina lo cocina (→ 6) → se arma (→ 3)
  //         → se envía (→ 4). Después lo que lo hace posible: la heladera, los insumos y lo que se vende.
  const MENU_PANEL = [
    { ruta: 'pantallas/inicio/admin.html',                grupo: '',               icono: 'icono-menu-inicio',      nombre: 'Inicio' },
    { ruta: 'pantallas/pedidos/cargarPedido.html',        grupo: 'Pedido',         icono: 'icono-menu-cargar-pedido', nombre: 'Cargar pedido' },  // los de WhatsApp o del local
    { ruta: 'pantallas/pedidos/ConsultarPedidos.html',    grupo: 'Pedido',         icono: 'icono-menu-pedidos',     nombre: 'Consultar Pedidos' },
    { ruta: 'pantallas/seguimiento/seguimiento.html',     grupo: 'Pedido',         icono: 'icono-menu-seguimiento', nombre: 'Seguimiento' },  // (09/12) solo dueño y sistema (roles.js)
    { ruta: 'pantallas/cocina/cocinero.html',             grupo: 'Pedido',         icono: 'icono-menu-cocina',      nombre: 'Tareas de Cocina' },
    { ruta: 'pantallas/armado/armadoPedidos.html',        grupo: 'Pedido',         icono: 'icono-menu-armado',      nombre: 'Armado de pedidos' },
    { ruta: 'pantallas/envios/Envios.html',               grupo: 'Pedido',         icono: 'icono-menu-envios',      nombre: 'Envíos del Día' },
    { ruta: 'pantallas/heladera/heladera.html',           grupo: 'Cocina',         icono: 'icono-menu-heladera',    nombre: 'Producción' },
    { ruta: 'pantallas/cocineros/AsignarCocinero.html',   grupo: 'Cocina',         icono: 'icono-menu-asignar',     nombre: 'Asignar Cocineros' },
    { ruta: 'pantallas/stock/stock.html',                 grupo: 'Stock',          icono: 'icono-menu-stock',       nombre: 'Gestión de Stock' },
    { ruta: 'pantallas/compras/compras.html',             grupo: 'Stock',          icono: 'icono-menu-compras',     nombre: 'Compras' },
    { ruta: 'pantallas/movimientos/MovimientosStockNuevo.html', grupo: 'Stock',    icono: 'icono-menu-movimientos', nombre: 'Movimientos de Stock' },
    // (11/11) Planes y combos, juntos en una sola pantalla (16/11: sin categorías)
    { ruta: 'pantallas/catalogo/catalogo.html',           grupo: 'Catálogo',       icono: 'icono-menu-combos',      nombre: 'Catálogo' },
    { ruta: 'pantallas/recetas/generarReceta.html',       grupo: 'Catálogo',       icono: 'icono-menu-receta',      nombre: 'Generar Receta' },
    { ruta: 'pantallas/usuarios/gestionUsuarios.html',    grupo: 'Administración', icono: 'icono-menu-usuarios',    nombre: 'Gestión de Usuarios' },
  ];

  // Para la fecha de la barra de arriba ("Martes 27 de octubre"): getDay() da 0 para el domingo y getMonth() da 0 para enero
  const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MESES_ANIO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // Los dibujos de los íconos (de línea, del color de la letra). Cada link usa el suyo con <use href="#…">
  const ICONOS_MENU = `
    <svg class="menu-iconos" aria-hidden="true">
      <symbol id="icono-menu-inicio" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"></path><path d="M5 10v10h5v-6h4v6h5V10"></path></symbol>
      <symbol id="icono-menu-seguimiento" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"></circle><path d="M16 16l4.5 4.5"></path><path d="M11 8v3l2 1.5"></path></symbol>
      <symbol id="icono-menu-pedidos" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"></rect><path d="M9 8h6M9 12h6M9 16h4"></path></symbol>
      <!-- Cargar pedido: la bolsa con un + adentro (un pedido nuevo) -->
      <symbol id="icono-menu-cargar-pedido" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1.2 12H6.2z"></path><path d="M9 8V6.5a3 3 0 0 1 6 0V8"></path><path d="M12 11.5v5M9.5 14h5"></path></symbol>
      <symbol id="icono-menu-envios" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><rect x="2" y="6" width="12" height="10" rx="1"></rect><path d="M14 9h4l3 3.5V16h-7z"></path><circle cx="7" cy="17.5" r="1.8"></circle><circle cx="17" cy="17.5" r="1.8"></circle></symbol>
      <symbol id="icono-menu-armado" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h18l-2 11H5z"></path><path d="M8 9V6a4 4 0 0 1 8 0v3"></path><path d="M9 14l2 2 4-4"></path></symbol>
      <symbol id="icono-menu-cocina" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 13.9A4 4 0 0 1 7 6a5 5 0 0 1 10 0 4 4 0 0 1 1 7.9V20H6z"></path><path d="M6 17h12"></path></symbol>
      <symbol id="icono-menu-heladera" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><rect x="5" y="2" width="14" height="20" rx="2"></rect><path d="M5 10h14M9 5v2M9 13v3"></path></symbol>
      <symbol id="icono-menu-asignar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"></circle><path d="M3 20c0-3.3 2.7-6 6-6 1.6 0 3 .6 4.1 1.6"></path><path d="M15 17l2 2 4-4"></path></symbol>
      <symbol id="icono-menu-movimientos" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16M7 4l-3 3M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3"></path></symbol>
      <symbol id="icono-menu-compras" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.5"></circle><circle cx="18" cy="20" r="1.5"></circle><path d="M3 4h2l2.4 11h11l2-8H6"></path></symbol>
      <symbol id="icono-menu-stock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5L12 3l9 4.5v9L12 21l-9-4.5z"></path><path d="M3 7.5l9 4.5 9-4.5M12 12v9"></path></symbol>
      <symbol id="icono-menu-planes" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></symbol>
      <symbol id="icono-menu-combos" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="2"></rect><rect x="13" y="3" width="8" height="8" rx="2"></rect><rect x="3" y="13" width="8" height="8" rx="2"></rect><rect x="13" y="13" width="8" height="8" rx="2"></rect></symbol>
      <symbol id="icono-menu-receta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l3 3v15H6z"></path><path d="M9 11h6M9 15h6"></path></symbol>
      <symbol id="icono-menu-usuarios" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"></circle><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"></path><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6"></path></symbol>
      <symbol id="icono-menu-salir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"></path></symbol>
    </svg>`;

  // Las pantallas del rol en un objeto { ruta: pantalla }, para buscarlas sin recorrer la lista cada vez.
  // Ej: rol 3 (repartidor) → { 'pantallas/envios/Envios.html': {…} }
  const pantallasDelRol = {};
  FG_ROLES.pantallasDelRol(usuarioRol).forEach(pantalla => {
    pantallasDelRol[pantalla.ruta] = pantalla;
  });

  // El globito con una cantidad al lado del nombre: hoy solo Tareas de Cocina. Queda PREPARADO y escondido
  // (hidden): todavía no se le pide la cantidad al servidor. Para mostrarlo: escribir el número y sacarle el hidden.
  const CONTADOR_DEL_LINK = {
    'pantallas/cocina/cocinero.html': 'menuContadorCocina'
  };

  // Los links, uno abajo del otro. La primera pantalla de cada grupo lleva un poco de aire arriba
  // (clase menu-link-grupo-nuevo); si el rol no ve ninguna pantalla de un grupo, no queda aire de más.
  // Ej: rol 3 → solo "Envíos del Día"
  let navHTML = '';
  let grupoAnterior = '';
  MENU_PANEL.forEach(item => {
    if (!pantallasDelRol[item.ruta]) return;   // el rol no ve esta pantalla: return = saltear y seguir con la siguiente
    const empiezaGrupo = navHTML !== '' && item.grupo !== grupoAnterior;   // otro grupo (y no es el primer link)
    const claseGrupo = empiezaGrupo ? ' menu-link-grupo-nuevo' : '';
    const idContador = CONTADOR_DEL_LINK[item.ruta];                      // el id del globito, o undefined si no lleva
    const contadorHTML = idContador ? '<span class="menu-contador" id="' + idContador + '" hidden>0</span>' : '';
    grupoAnterior = item.grupo;
    // title = el nombre que aparece al pasar el mouse (sirve con el menú achicado, que muestra solo los íconos)
    navHTML += `<a class="menu-link${claseGrupo}" href="${base + item.ruta}" title="${item.nombre}"><svg class="menu-icono" aria-hidden="true"><use href="#${item.icono}"></use></svg><span class="menu-link-texto">${item.nombre}</span>${contadorHTML}</a>`;
  });

  // El logo, arriba del menú (con el menú achicado se ve solo el círculo)
  const logoHTML = `
    <div class="menu-logo">
      <img class="menu-logo-imagen" src="${base}src/assets/img/logo.webp" alt="" width="38" height="38">
      <span class="menu-logo-textos">
        <span class="menu-logo-texto"><span class="menu-logo-gris">Fast</span> <span class="menu-logo-verde">&amp; Good</span></span>
        <span class="menu-etiqueta-panel">PANEL</span>
      </span>
    </div>`;

  // El nombre del rol, de la tabla de roles.js. Ej: 6 → "Administrador del sistema"
  const nombreRol = FG_ROLES.NOMBRES[usuarioRol] || '';

  const sidebar = document.createElement('aside');
  sidebar.className = 'admin-sidebar menu-panel';
  sidebar.innerHTML = `
    ${ICONOS_MENU}
    ${logoHTML}
    <button type="button" class="menu-boton-achicar" id="menuBotonAchicar" aria-label="Achicar menú" title="Achicar menú">
      <svg class="menu-icono-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>
    </button>
    <nav class="menu-links" aria-label="Menú del panel">
      ${navHTML}
    </nav>
    <div class="menu-usuario">
      <span class="menu-usuario-inicial" id="sidebarUserInicial" aria-hidden="true">-</span>
      <span class="menu-usuario-datos">
        <strong class="menu-usuario-nombre" id="sidebarUserName">-</strong>
        <span class="menu-usuario-rol">${nombreRol}</span>
      </span>
      <button type="button" class="sidebar-logout-btn menu-boton-salir" id="sidebarLogoutBtn" aria-label="Cerrar sesión" title="Cerrar sesión">
        <svg class="menu-icono" aria-hidden="true"><use href="#icono-menu-salir"></use></svg>
      </button>
    </div>
  `;

  // Inserta el menú como primer hijo del body
  document.body.insertBefore(sidebar, document.body.firstChild);

  // Agrega la clase de las páginas con menú (menuPanel.css)
  document.body.classList.add('admin-layout');

  // Resalta el link de la página actual (pastilla verde)
  const paginaActual = window.location.pathname.split('/').pop();
  sidebar.querySelectorAll('nav a').forEach(a => {
    if (a.getAttribute('href').endsWith(paginaActual)) {
      a.classList.add('active');
      a.setAttribute('aria-current', 'page');   // para los lectores de pantalla: "es la página en la que estás"
    }
  });

  // Pantallas de menos de 900 px: lo oscuro que tapa el contenido con el menú abierto.
  // Y en todas: la barra blanca de arriba con el ☰ (solo se ve en el celu), "Panel / [la pantalla]" y la fecha
  const overlay = document.createElement('div');
  overlay.className = 'sidebar-overlay';
  document.body.appendChild(overlay);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'sidebar-toggle-btn';
  toggleBtn.setAttribute('aria-label', 'Abrir menú');
  toggleBtn.setAttribute('aria-expanded', 'false');   // para los lectores de pantalla: el menú está cerrado
  toggleBtn.textContent = '☰';

  // La barra de arriba (27/10): a la izquierda "Panel / Producción" y a la derecha la fecha de hoy.
  // El nombre sale de MENU_PANEL, la misma lista del menú. Ej: heladera.html → "Producción".
  // Una pantalla que no está en el menú (Movimientos viejo) muestra solo "Panel".
  const pantallaActual = MENU_PANEL.find(item => item.ruta.endsWith(paginaActual));   // find = la de esta página (o undefined)
  const nombrePantalla = pantallaActual ? pantallaActual.nombre : '';
  const hoy = new Date();                                                              // hoy, en la computadora
  const fechaDeHoy = DIAS_SEMANA[hoy.getDay()] + ' ' + hoy.getDate() + ' de ' + MESES_ANIO[hoy.getMonth()];  // "Martes 27 de octubre"
  const barra = document.createElement('div');
  barra.className = 'barra-menu-celu barra-panel';           // barra-menu-celu: el nombre de antes; el estilo va en barra-panel
  barra.innerHTML = `
    <span class="barra-migas">
      <span>Panel</span><span class="barra-migas-separador" aria-hidden="true">/</span><span class="barra-migas-pantalla"></span>
    </span>
    <span class="barra-fecha"></span>`;
  barra.querySelector('.barra-migas-pantalla').textContent = nombrePantalla;            // textContent: se muestra como texto
  barra.querySelector('.barra-migas-separador').hidden = nombrePantalla === '';         // sin pantalla, sin la "/"
  barra.querySelector('.barra-fecha').textContent = fechaDeHoy;
  barra.insertBefore(toggleBtn, barra.firstChild);           // el ☰ a la izquierda de "Panel /"
  document.body.insertBefore(barra, sidebar.nextSibling);    // la barra, arriba del contenido de la pantalla

  function toggleAdminSidebar(abrir) {
    const debeAbrir = typeof abrir === 'boolean' ? abrir : !sidebar.classList.contains('abierta');
    sidebar.classList.toggle('abierta', debeAbrir);
    overlay.classList.toggle('visible', debeAbrir);
    toggleBtn.setAttribute('aria-expanded', String(debeAbrir));   // abierto o cerrado, para los lectores de pantalla
  }

  // ───────────────────────────────────────────────────────────────────────────
  // achicarMenu → achica el menú a solo íconos (76 px) o lo vuelve a su ancho (264 px). Solo en compu.
  // ENTRADA: achicar: true (achicar), false (agrandar) o nada (lo contrario de cómo está)
  // SALIDA:  nada. Pone o saca la clase menu-achicado en el <body> (el CSS cambia el ancho) y guarda la
  //          elección en el navegador, así la próxima pantalla abre igual
  // Ej: tocar la flechita del borde → el menú queda solo con los íconos; tocarla otra vez → vuelve
  // ───────────────────────────────────────────────────────────────────────────
  function achicarMenu(achicar) {
    const debeAchicar = typeof achicar === 'boolean' ? achicar : !document.body.classList.contains('menu-achicado');
    document.body.classList.toggle('menu-achicado', debeAchicar);
    const textoBoton = debeAchicar ? 'Agrandar menú' : 'Achicar menú';
    const botonAchicar = document.getElementById('menuBotonAchicar');
    botonAchicar.setAttribute('aria-label', textoBoton);
    botonAchicar.title = textoBoton;
    try {
      localStorage.setItem('menu_achicado', String(debeAchicar));   // la elección, para la próxima pantalla
    } catch (error) {
      // Si el navegador no deja guardar (por ejemplo, en modo privado), el menú anda igual
    }
  }

  // Al abrir la pantalla, el menú como se dejó la última vez (si no se puede leer, normal)
  let estabaAchicado = false;
  try {
    estabaAchicado = localStorage.getItem('menu_achicado') === 'true';
  } catch (error) {
    estabaAchicado = false;
  }
  achicarMenu(estabaAchicado);
  document.getElementById('menuBotonAchicar').addEventListener('click', () => achicarMenu());

  toggleBtn.addEventListener('click', () => toggleAdminSidebar());
  overlay.addEventListener('click', () => toggleAdminSidebar(false));
  sidebar.querySelectorAll('nav a').forEach(a => {
    a.addEventListener('click', () => toggleAdminSidebar(false));
  });

  // Cierre de sesión — espera a que auth.js esté disponible
  document.getElementById('sidebarLogoutBtn').addEventListener('click', function () {
    if (typeof cerrarSesion === 'function') {
      cerrarSesion();
    } else {
      localStorage.clear();
      window.location.replace('/');   // a la web, igual que cerrarSesion() de auth.js
    }
  });

  // Escribe el nombre del usuario logueado y su inicial. Los dos salen de lo que guardó auth.js en el
  // navegador al iniciar sesión (el mismo dato que da obtenerDatosUsuario, que solo está en admin.html).
  // Ej: "Mauricio" → "M" en el círculo verde y "Mauricio" al lado (la barra de arriba ya no tiene avatar: 27/10)
  function cargarDatosUsuario() {
    const nombre = localStorage.getItem('usuario_nombre') || '-';
    const inicial = nombre.charAt(0).toUpperCase();                                          // charAt(0) = la primera letra
    document.getElementById('sidebarUserName').textContent = nombre;                         // textContent: se muestra como texto
    document.getElementById('sidebarUserInicial').textContent = inicial;
  }

  // Lo escribe al DOMContentLoaded (o enseguida, si la página ya cargó)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', cargarDatosUsuario);
  } else {
    cargarDatosUsuario();
  }
})();
