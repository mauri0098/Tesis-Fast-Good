# Plan para terminar Fast Good

Entrega a la prima: **viernes 11/12/2026 como máximo**.
Si las pruebas del jueves encuentran algo grande, la entrega pasa al **lunes 14/12**.

**Quién:** 🤖 = lo hace Claude · 🙋 = lo hacés vos · 🤝 = entre los dos (Claude prepara, vos decidís o corrés).
Tachá cada tarea cuando quede lista: `[x]`.

---

## Parte 1 — Antes de entregar

### Miércoles 9/12 (hoy, a la vuelta del gimnasio)

| ✓ | Tarea | Quién | Qué tiene que quedar |
|---|---|---|---|
| [ ] | Decir "sí" o "cambiar algo" al plan del **código del menú** (intercambio en Generar receta) | 🙋 | Tu OK para arrancar el jueves |
| [ ] | Seguimiento: pasar los `\|\| ''` de la ruta a if / else | 🤖 | La ruta responde igual, sin `\|\|` |
| [ ] | Decir si estás conforme con el JS de Seguimiento | 🙋 | Si es "sí", queda anotado en CLAUDE.md |
| [ ] | Decirme **dónde está subido** el sistema (Render, Railway, VPS…) | 🙋 | Para armar los pasos de la subida |

### Jueves 10/12, mañana

| ✓ | Tarea | Quién | Qué tiene que quedar |
|---|---|---|---|
| [ ] | Código del menú: archivo SQL con la función `intercambiar_codigo_plato` | 🤖 | `sql/intercambiar_codigo_plato.sql`, comentado |
| [ ] | Correr ese SQL en Supabase | 🙋 | La función creada en la base |
| [ ] | Código del menú: la ruta `PUT /api/productos/:id/codigo` y la lista de códigos en Generar receta | 🤖 | Se puede pasar SG1 a otro plato y se intercambian |
| [ ] | Seguridad: cerrar el `POST /api/pedidos` viejo | 🤖 | La ruta vieja ya no responde |
| [ ] | Seguridad: sacar las rutas que no se usan | 🤖 | Lista de rutas borradas, con tu OK antes |
| [ ] | Seguridad: límite de pedidos por IP en `/api/barrios` | 🤖 | Igual que las otras rutas públicas |
| [ ] | Volver a contar las rutas (con auth y públicas) | 🤖 | El número nuevo, anotado en CLAUDE.md |

### Jueves 10/12, tarde

| ✓ | Tarea | Quién | Qué tiene que quedar |
|---|---|---|---|
| [ ] | Test heladera | 🤝 | 61/61 |
| [ ] | Script de **muchos pedidos** (de heladera, personalizados, anulados, sin stock) | 🤖 | El script listo, con el paso a paso |
| [ ] | Correr el script de muchos pedidos | 🙋 | El resultado (stock y heladera dan bien) |
| [ ] | Recorrido a mano de cada pantalla, en compu y celu | 🙋 | Lo que falle, anotado |
| [ ] | Entrar con cada rol: dueño, cocinero, armador | 🙋 | Cada uno ve solo lo suyo |
| [ ] | Arreglar lo que salga de las pruebas | 🤖 | Todo andando |
| [ ] | Lista de **qué se borra y qué se queda** de la base, tabla por tabla | 🤖 | La lista, para que la mires esa noche |

### Viernes 11/12, mañana

| ✓ | Tarea | Quién | Qué tiene que quedar |
|---|---|---|---|
| [ ] | Copia de seguridad (backup) de la base | 🙋 | El backup guardado |
| [ ] | SQL de limpieza (según la lista que aprobaste) | 🤖 | `sql/limpieza_entrega.sql`, comentado |
| [ ] | Correr el SQL de limpieza | 🙋 | La base sin datos de prueba |
| [ ] | Commit y merge a la rama `Rodriguez` | 🙋 | Producción con todo lo nuevo |
| [ ] | Subir al servidor y cargar las claves del `.env` | 🤝 | La web abre con su dominio y https |
| [ ] | Un pedido de prueba de punta a punta, ya subido | 🙋 | Pasa por todos los estados (después se anula) |

### Viernes 11/12, tarde

| ✓ | Tarea | Quién | Qué tiene que quedar |
|---|---|---|---|
| [ ] | Crear los usuarios reales: prima, cocineros, armador | 🙋 | Cada uno con su rol |
| [ ] | Guía corta de uso (plato, combo, compra, pedido, rotar códigos) | 🤖 | Un documento para tu prima |
| [ ] | **Entregarle el sistema a tu prima** 🎉 | 🙋 | Ella empieza a cargar datos reales |

---

## Parte 2 — Después de entregar (fechas tentativas)

| Cuándo | Tarea | Quién |
|---|---|---|
| 14 al 18/12 | Arreglar lo que reporte tu prima (rama `mejoras-fastgood`) | 🤝 |
| 14 al 18/12 | Si hace falta: historial de códigos (qué plato era SG1 cada semana) | 🤝 |
| 14 al 18/12 | Si hace falta: historial de Seguimiento (quién cambió cada estado y cuándo) | 🤝 |
| 21/12 a mediados de enero | **MVC de las 6 pantallas importantes** (vos escribís cada módulo; Claude te da la guía y lo revisa) | 🤝 |
| Desde mediados de enero | **React / Next.js**: primero Modal, Grilla y PastillaEstado; después pantalla por pantalla | 🤝 |
| Con React | Emparejar los modales y borrar las reglas CSS viejas que ya no hacen nada | 🤝 |

> Las fiestas pueden correr las fechas de la Parte 2. La Parte 1 es la que importa para el viernes.
