# PROMPT — Interfaz "Hacer pedido" y "Editar pedido" (pantalla Consultar Pedidos)

Copiá desde acá abajo y pegalo tal cual.

---

Sos un desarrollador front-end. Tenés que hacer SOLO LA INTERFAZ (HTML, CSS y JS del navegador) de dos ventanas nuevas
en la pantalla "Consultar Pedidos" del panel de Fast Good (viandas saludables). El servidor (las rutas) se hace DESPUÉS:
vos dejás el JS listo para llamar a las rutas que te paso abajo, con los datos exactos que van a esperar.

## Para quién es y para qué
La usa la administradora del negocio, en la compu y a veces en el celu. Le llega un pedido por WhatsApp o alguien viene al
local, y tiene que cargarlo RÁPIDO, más rápido que en un Excel: tocar el plan, tocar el combo, sumar platos con "+",
escribir nombre y teléfono, y guardar. También tiene que poder EDITAR un pedido ya hecho.
Tiene que ser SIMPLE: pocos pasos, botones grandes, todo a la vista, nada escondido.

## Cómo se vende (no lo cambies)
- Se vende solo por COMBOS. Cada combo es de UN plan y tiene una cantidad de viandas (ej: "Keto x10") y un precio.
- Cada combo tiene su menú de platos. Se eligen platos del menú, repitiendo, hasta llegar JUSTO a la cantidad del combo
  (ej: x10 = 4 de pollo + 6 de tarta). Ni uno más ni uno menos.
- Un pedido puede tener varios combos.
- Un plato puede ser PERSONALIZADO (un texto, ej: "sin sal"): mismo precio, no sale de la heladera, va a cocina y se
  entrega un día hábil más tarde. Los demás platos salen de la heladera.
- Cada plato del menú trae "disponibles" (cuántos hay en la heladera para ese combo). No se puede sumar más que eso,
  salvo que sea personalizado.
- Los precios y el total que muestra la pantalla son SOLO para mostrar: el servidor los vuelve a calcular.

## Los archivos
- `frontend/pantallas/pedidos/ConsultarPedidos.html` → agregar el botón y las 2 ventanas.
- `frontend/pantallas/pedidos/hacerPedido.js` → ARCHIVO NUEVO con todo el JS de las 2 ventanas.
- `frontend/pantallas/pedidos/hacerPedido.css` → ARCHIVO NUEVO con todo el CSS de las 2 ventanas.
- En ConsultarPedidos.html, cargar los dos nuevos DESPUÉS de los que ya están (`ListarPedidos.js` y `pagoPedido.js`).
- NO toques `ListarPedidos.js`, `pagoPedido.js`, `ConsultarPedidos.css`, `global.css` ni nada del servidor.
- NO renombres ningún id ni clase que ya exista. Si necesitás que la tabla se recargue después de guardar,
  llamá a la función que ya existe (`iniciarConsultarPedidos` vuelve a traer los pedidos; o explicá qué harías).

## La letra, los colores y el estilo (el del panel)
- Letra: **Inter** (ya la carga la página desde Google Fonts, pesos 400 a 800). Usá `font-family: var(--fuente);`.
  NO uses Figtree (esa es de la tienda del cliente).
- Colores: usá SIEMPRE las variables de `frontend/compartido/global.css`, nunca un color suelto:
  `--verde-principal` (#12893a, botones verdes y lo elegido) · `--verde-hondo` (al pasar el mouse) · `--verde-suave`
  (fondo verde clarito) · `--texto` · `--texto-gris` · `--texto-apagado` · `--borde-gris` · `--linea-suave` ·
  `--gris-boton` · `--blanco` · `--rojo` / `--rojo-suave` / `--rojo-texto` (errores) · `--naranja-texto` ·
  `--fondo-ventana` (lo oscuro detrás de una ventana).
- Medidas: `--alto-boton` (44 px), `--radio-pastilla` (botones redondos), `--radio-casillero` (12 px),
  `--radio-tarjeta` (12 px), `--radio-ventana` (20 px).
- Las ventanas tienen que verse como las que ya hay en esta pantalla: usá el mismo molde
  (`modal-overlay`, `ventana-numero`, `ventana-titulo`, `ventana-cuerpo`, `boton-cerrar`, `boton-principal`,
  `boton-secundario`). Mirá cómo está hecha la ventana "Detalles" en ConsultarPedidos.html y copiá esa forma.
- Rosa para lo personalizado (como el resto de esta pantalla): el renglón "⚠ sin sal" en un rosa suave.
- Diseño limpio, blanco, con aire, sin sombras pesadas ni degradados. Nada de emojis salvo "⚠" en los personalizados.

## 1. El botón
Arriba de la tabla, a la derecha de "Aplicar" y "Ver todos": un botón verde **"+ Hacer pedido"**
(id `botonHacerPedido`). Abre la ventana "Hacer pedido".

## 2. La ventana "Hacer pedido" (id `ventanaHacerPedido`)
Una ventana GRANDE (en compu casi toda la pantalla, en el celu pantalla completa), en DOS COLUMNAS en compu
y una debajo de la otra en el celu:

**Columna izquierda — elegir (lo más grande):**
1. Fila de PLANES como pastillas para tocar (MANTENIMIENTO, PLAN KETO…). Arranca elegido el primero.
2. Debajo, los COMBOS de ese plan como tarjetas chicas: nombre ("10 Viandas Mantenimiento"), cantidad y precio.
   Al tocar uno, se agrega al pedido y se abre su menú.
3. El MENÚ del combo abierto: un renglón por plato con su código ("F1"), nombre, "Quedan N" si quedan pocos,
   y los botones **−  cantidad  +** grandes. Arriba del menú, la cuenta: **"4 de 10"** y una barrita que se llena.
   El "+" se apaga cuando el combo está completo o el plato no tiene más. Botón **"✨ Completar solo"** que reparte
   lo que falta de a uno por plato, en orden.
   En cada plato, un enlace chico **"✎ Personalizar"**: abre un casillero ("Ej: sin sal") con "Agregar";
   lo personalizado aparece abajo del plato en un renglón rosa "⚠ sin sal" con su − / +.

**Columna derecha — el pedido (fija, siempre a la vista):**
1. **El pedido:** cada combo agregado en un recuadro: su nombre, "4 de 10" (en verde cuando está completo,
   en naranja "faltan 6" si no), los platos elegidos en renglones chicos, y un botón "Quitar".
   Tocar el recuadro vuelve a abrir su menú a la izquierda. Abajo: **Total $…** (solo para mostrar).
2. **El cliente:** Nombre y apellido · Teléfono · (Mail, opcional, más chico).
3. **La entrega:** dos botones grandes **"Retira en el local"** / **"Delivery"**. Con Delivery aparecen Dirección
   y Barrio (un select con los barrios). La **Fecha de entrega** (casillero de fecha) arranca en la primera fecha
   posible: usá `primeraFechaEntrega(hayPersonalizado)` de `frontend/compartido/fechas.js` (ya está cargado), que
   tiene en cuenta los días hábiles, la hora de corte y el día de más de los personalizados. Debajo, un texto chico
   que diga por qué ("Por los personalizados se entrega desde el jueves").
4. **El pago:** botones para elegir: Efectivo · Transferencia · Tarjeta Débito · Tarjeta Crédito · Mixto.
5. **Nota** (opcional): un casillero de varias líneas.
6. Abajo, fijo: **"Cancelar"** y **"Guardar pedido"** (verde). "Guardar pedido" se apaga mientras falte algo:
   algún combo incompleto, sin combos, sin nombre o sin teléfono, o Delivery sin dirección. El botón dice qué falta
   ("Te faltan 6 platos en Keto x10").

Si se cierra con cosas cargadas, preguntar "¿Salir sin guardar?" con "Seguir cargando" / "Salir".
Con Escape se cierra (con la misma pregunta).

## 3. Editar un pedido
En cada fila de la tabla ya hay botones (Detalles, Pago, Anular). Agregá **"Editar"** al lado de "Detalles"
(con la misma forma de esos botones). Para no tocar `ListarPedidos.js`, escuchá el clic con UN escuchador en
`#pedidosBody` (`evento.target.closest('.btn-editar-pedido')`) y sacá el número del pedido de su fila.
Si no se puede sin tocar ListarPedidos.js, decilo y mostrá la única línea que habría que agregar ahí.
Un pedido anulado (estado 5) o entregado (4) NO se edita: el botón aparece apagado.

"Editar" abre la ventana **"Editar pedido #081"** (id `ventanaEditarPedido`), con la MISMA columna derecha de arriba
ya llena con los datos del pedido (cliente, entrega, fecha, pago, nota) y dos botones:
- **"Guardar cambios"** → guarda solo los datos.
- **"Cambiar platos"** → abre la ventana "Hacer pedido" con los combos y platos de ese pedido ya cargados.
  Al guardar desde ahí, primero un aviso claro: "Se anula el pedido #081 (sus viandas vuelven a la heladera) y se
  crea uno nuevo con estos platos. ¿Seguir?" → "Sí, cambiar" / "Cancelar".

## 4. Las rutas (las de "nuevo" las hace el servidor después: usalas tal cual)
Todas con `apiFetch` (de `frontend/compartido/api.js`, ya manda el login). Nunca `fetch` directo en las del panel.
- `GET /api/v1/planes` (YA EXISTE) → `[{ id, nombre, imagen, descripcion, texto_tamanios }]`
- `GET /api/v1/combos` (YA EXISTE) → `[{ id, nombre, cantidad, precio, precio_por_vianda, id_plan, plan,
  menu: [{ id, nombre, codigo_plato, imagen, disponibles }] }]`
- `GET /api/barrios` (YA EXISTE) → `[{ id, nombre, … }]`
- `POST /api/panel/pedidos-combos` (NUEVA) → manda:
  ```json
  {
    "combos": [ { "id_combo": 13, "platos": [ { "producto_id": 6, "cantidad": 4, "personalizado": null },
                                              { "producto_id": 6, "cantidad": 6, "personalizado": "sin sal" } ] } ],
    "cliente_nombre": "Ana Pérez", "cliente_telefono": "351 555-0101", "cliente_email": "",
    "tipo_entrega": "Delivery", "cliente_direccion": "Av. Colón 1250", "barrio_id": 3,
    "fecha_entrega": "2026-11-30", "metodo_pago": "Efectivo", "observaciones": ""
  }
  ```
  Si es "Retiro en local": `cliente_direccion: ""` y `barrio_id: null`.
  Devuelve 200 con `{ pedido: { id, total } }`, o 400 con `{ error: "mensaje para mostrar" }`.
- `PUT /api/panel/pedidos/:id/datos` (NUEVA) → manda los mismos campos del cliente, la entrega, la fecha, el pago y
  la nota (sin `combos`). Devuelve 200 `{ mensaje }` o 400 `{ error }`.
- `POST /api/panel/pedidos/:id/rehacer` (NUEVA) → manda lo mismo que POST /api/panel/pedidos-combos.
  Anula el viejo y crea el nuevo en el servidor. Devuelve 200 `{ pedido: { id, total }, anulado: 81 }` o 400 `{ error }`.
- Para cargar un pedido a editar usá lo que ya trae la pantalla (la variable `todosPedidos` de ListarPedidos.js,
  que tiene `pedido_combos` y `pedido_detalles`), sin pedir nada nuevo al servidor.

Mostrá el `error` que mande el servidor tal cual, en rojo, arriba del botón "Guardar". Nunca muestres errores técnicos.
Después de guardar bien: cerrar la ventana, mostrar un cartel verde "✓ Pedido #082 guardado" y recargar la tabla.

## 5. Cómo escribir el JS (OBLIGATORIO, es la forma del proyecto)
- Abrí `docs/modelos/modelo-pantalla.js` y copiá EXACTAMENTE su forma: cabecera con EL RECORRIDO (con flechas) y
  LAS FUNCIONES, y las 7 partes en este orden: 1. LOS ARREGLOS · 2. LOS ELEMENTOS DEL HTML · 3. TRAER ·
  4. FILTRAR Y ARMAR · 5. RENDERIZAR · 6. GUARDAR · 7. LOS EVENTOS.
- Cada función es de UNA sola clase y su nombre empieza con esa palabra: `traer…` (pide y devuelve, si falla `[]`),
  `filtrar…`, `armar…`, `renderizar…(arreglo, contenedor)` (solo dibuja), `guardar…` (manda y devuelve
  `{ ok: true }` o `{ ok: false, error }`). Las funciones se encadenan SOLO en la parte 7.
- Los datos entran por parámetro y salen por return. Nombres en español.
- ANTES de escribir el archivo, mostrá la lista de funciones (nombre + una línea) y esperá el OK.
- Permitido: if / else con llaves, forEach, map, filter, find, return temprano, booleanos con nombre, `?.` con un
  comentario la primera vez.
- PROHIBIDO: if adentro de otro if · ternarios y switch (preguntá antes) · `some`, `reduce`, `flatMap`, `new Set`,
  `Math.min(...)`/`Math.max(...)`, `??`, `||` para valores por defecto, `classList.toggle` con condición,
  if de una línea sin llaves, `for…of` y `for` con contador, `forEach` adentro de otro `forEach` (cruzá con un objeto
  `{ id: valor }`), cuentas adentro de los template strings (se calculan antes, en una variable).
- Comentario en cada if: qué pregunta, un ejemplo SÍ y uno NO. Comentarios en español, cortos.
- Un solo escuchador por contenedor (`evento.target.closest('[data-id-plato]')`), no uno por botón.
  El número de cada cosa viaja en `data-id-combo`, `data-id-plato`, etc.

## 6. Seguridad (no negociable)
- Todo texto que venga de la base (nombres de planes, combos, platos, barrios, cliente) pasa por `escHtml`
  (de `frontend/compartido/escape.js`) antes de ir a un `innerHTML`. Lo que escribe la usuaria va con `value` /
  `textContent`.
- Los controles de la pantalla son una AYUDA: largos máximos nombre 100, teléfono 30, mail 100, dirección 200,
  nota 500, texto personalizado 150 (con `maxlength` y un aviso). El servidor vuelve a controlar todo.
- No mandes precios ni totales al servidor: solo ids, cantidades y textos.
- Nada de claves ni datos sensibles en el JS.

## 7. CSS
- Todo en `hacerPedido.css`. Nada de `<style>` en el HTML ni `style=""`.
- Clases nuevas en español y diciendo qué son (ej: `ventana-hacer-pedido`, `pastilla-plan-pedido`,
  `tarjeta-combo-pedido`, `renglon-plato-pedido`, `resumen-pedido`, `boton-editar-pedido`).
- Compu (768 px o más): dos columnas. Celu (menos de 768 px): una columna, pantalla completa, el resumen y
  "Guardar pedido" abajo, fijos. Botones de al menos 44 px de alto (dedo).

## 8. Al terminar, entregá
- Los 3 archivos (y el cambio en ConsultarPedidos.html), con el antes y el después de lo que tocaste.
- La lista de funciones con ENTRADA / SALIDA en una línea cada una.
- La tabla del recorrido: qué se toca → función → ruta → qué se vuelve a dibujar.
- El recorrido a mano para probarlo en compu y en celu.
