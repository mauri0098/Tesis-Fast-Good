-- =====================================================
-- PEDIDO DE PRUEBA CON 100 PLATOS PERSONALIZADOS, QUE SE PRODUCE HOY (03/12)
--
-- QUÉ HACE: crea UN pedido "PRUEBA – NO PREPARAR" con 10 combos de 10 viandas = 100 viandas, TODAS personalizadas
--           ("sin sal", "sin pimienta, sin ajo"…), para probar el camino de un personalizado de punta a punta:
--           Consultar Pedidos ("📌 Pasar hoy") → En Preparación → Tareas de Cocina (Marta lo ve HOY) → ✓ Cocinado → Armado.
-- LA FECHA (sola, sin tocar nada): la entrega es MAÑANA, así se produce HOY (el día de producción es el anterior a la
--           entrega). Ej: hoy jueves 03/12 → entrega viernes 04/12 → se produce hoy.
--           Si mañana es domingo o lunes (no se entrega), va al martes: se produce el lunes.
--           "Hoy" es el día de Argentina, sin importar la hora del servidor.
-- CÓMO LO GUARDA: con la MISMA función de la base que usa el sistema (crear_pedido_combos): controla todo y guarda todo
--           junto o nada. Los personalizados NO salen de la heladera: el stock no cambia.
-- QUÉ ELIGE SOLO: el primer combo ACTIVO de 10 viandas (de un plan activo) y los platos activos de su menú (hasta 10).
--           Si el menú tiene menos de 10 platos, a algunos les toca más de una vianda: siempre suman 10 por combo.
-- A NOMBRE DE: "Consumidor Final" (el usuario de los pedidos sin login). Queda en estado 1 "Registrado".
-- SALIDA: una fila: { "ok": true, "id_pedido": 260, "total": …, "combos": [...] } o { "ok": false, "error": "…" }
--         (con "ok": false no se guardó nada).
--
-- Solo AGREGA un pedido: no borra ni cambia nada más. Cada vez que lo corrés crea un pedido nuevo.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- =====================================================

with hoy as (                                                        -- 0. hoy y mañana, en Argentina:
  select (now() at time zone 'America/Argentina/Cordoba')::date as dia   --    hoy (ej: 2026-12-03)
),
entrega as (                                                         --    la fecha de entrega:
  select case extract(dow from h.dia + 1)                            --    según qué día es mañana (0 = domingo … 6 = sábado):
           when 0 then h.dia + 2                                     --    mañana domingo → el martes
           when 1 then h.dia + 1                                     --    mañana lunes → el martes
           else h.dia + 1                                            --    si no, mañana (martes a sábado)
         end as dia
  from hoy h
),
combo_elegido as (                                                   -- 1. el combo que se va a usar:
  select c.id                                                        --    su número
  from combos c                                                      --    de la tabla de combos…
  join planes p on p.id = c.id_plan                                  --    …con su plan…
  where c.activo = true                                              --    …el combo activo…
    and p.activo = true                                              --    …de un plan activo…
    and c.cantidad = 10                                              --    …de 10 viandas
  order by c.id                                                      --    el de número más chico
  limit 1                                                            --    uno solo
),
menu as (                                                            -- 2. los platos de su menú (hasta 10):
  select cp.id_producto,                                             --    el número del plato
         row_number() over (order by cp.id_producto) as posicion     --    y su lugar en la lista (1, 2, 3…)
  from combo_productos cp                                            --    del menú…
  join productos pr on pr.id = cp.id_producto                        --    …con su plato…
  where cp.id_combo = (select id from combo_elegido)                 --    …del combo elegido…
    and cp.activo = true                                             --    …renglón de menú activo…
    and pr.activo = true                                             --    …y plato activo
  order by cp.id_producto                                            --    en orden de número
  limit 10                                                           --    como mucho 10 platos
),
cuantos as (                                                         -- 3. cuántos platos quedaron en el menú (ej: 6)
  select count(*) as total from menu
),
renglones as (                                                       -- 4. cada combo (1 a 10) con cada plato del menú:
  select n.numero_combo,                                             --    qué combo es (1 a 10)
         m.id_producto,                                              --    qué plato
         (10 / ct.total)                                             --    cuántas viandas le tocan a cada plato…
           + case when m.posicion <= (10 % ct.total) then 1 else 0 end as cantidad,  -- …y una más a los primeros: suman justo 10
         (array['sin sal',                                           --    el texto personalizado, rotando entre estos 5
                'sin pimienta, sin ajo',
                'sin cebolla',
                'sin lácteos',
                'sin condimentos, poca salsa'])[((n.numero_combo + m.posicion) % 5) + 1] as personalizado
  from generate_series(1, 10) as n(numero_combo)                     --    los 10 combos
  cross join menu m                                                  --    por cada plato del menú
  cross join cuantos ct                                              --    (con el total de platos)
),
combos_json as (                                                     -- 5. los 10 combos, armados como los manda el sistema:
  select jsonb_agg(                                                  --    una lista…
           jsonb_build_object(                                       --    …de combos { id_combo, platos }
             'id_combo', (select id from combo_elegido),
             'platos', (select jsonb_agg(jsonb_build_object(         --    …con sus platos { producto_id, cantidad, personalizado }
                                  'producto_id', r.id_producto,
                                  'cantidad', r.cantidad,
                                  'personalizado', r.personalizado))
                        from renglones r
                        where r.numero_combo = n.numero_combo)
           )
         ) as lista
  from generate_series(1, 10) as n(numero_combo)
)
select (select dia from entrega) as fecha_entrega,                   -- 6. se muestra la fecha que se usó…
       crear_pedido_combos(                                          --    …y se crea el pedido con la función del sistema:
         'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,               --    a nombre de "Consumidor Final"
         'PRUEBA – NO PREPARAR',                                     --    el nombre del cliente
         '',                                                         --    sin dirección (retira)
         '000',                                                      --    un teléfono de mentira
         '',                                                         --    sin email
         (select dia from entrega),                                  --    la entrega: mañana (se produce hoy)
         'Efectivo',                                                 --    método de pago
         'Retiro en local',                                          --    tipo de entrega
         null,                                                       --    sin barrio
         'Pedido de prueba: 100 viandas personalizadas',             --    observaciones
         (select lista from combos_json)                             --    los 10 combos de arriba
       ) as resultado;

-- Si dice { "ok": false, "error": "…" }: no se guardó nada. Lo más común:
--   · no hay ningún combo ACTIVO de 10 viandas → cambiá "c.cantidad = 10" (paso 1) por la cantidad de un combo que
--     tengas, y el "10" de los pasos 4 (las dos veces que aparece: "10 / ct.total" y "10 % ct.total") por esa misma cantidad.
--   · el menú del combo no tiene platos activos (entonces el paso 4 da "división por cero").
