-- =====================================================
-- VERIFICAR LAS RELACIONES DEL DER (10/12) — compara las líneas del DER con las relaciones de verdad de la base
--
-- SOLO LEE: no crea, no cambia y no borra nada. Se puede correr las veces que quieras.
--
-- Qué es una "relación" en la base: una clave foránea (foreign key). Ej: combo_productos.id_combo → combos.id
--   quiere decir que la base NO deja guardar en combo_productos un id_combo que no exista en combos.
--   Cada línea del DER tendría que ser una de estas.
--
-- Cómo usarlo: Supabase → SQL Editor → pegá TODO el archivo → "Run". Sale UNA tabla (columna "que_pasa"):
--   A. FALTA EN LA BASE   → una línea del DER que en la base no es relación (la base no controla ese número)
--   B. FALTA EN EL DER    → una relación de la base que el DER no dibuja
--   C. APUNTA A OTRO LADO → la misma columna, pero en la base va a otra tabla que en el DER
--   D. OK                 → la línea del DER existe en la base (con su cardinalidad, para revisarla)
--   Si el DER está bien: solo salen renglones "D. OK".
--
-- Las cardinalidades (columna "se_lee_asi"), sacadas de la base:
--   · ¿la columna puede quedar vacía (null)?  SÍ → "0..1"  ·  NO → "1..1"   (el lado de la tabla que apunta)
--   · ¿la columna se puede repetir?           SÍ → "0..N"  ·  NO (es única) → "0..1"   (el otro lado)
--   Ej: combo_productos.id_combo no vacía y repetible → "cada combo_productos tiene 1..1 combos · cada combos tiene 0..N combo_productos"
--   Ojo: la base no puede obligar a tener AL MENOS uno del otro lado (el "1.N" del DER, ej: "un combo tiene al menos 1 plato").
--   Eso lo controla el servidor. Por eso del lado "muchos" la base siempre dice 0..N: si el DER dice 1.N, está bien igual.
--
-- No entran: Entregas (en el DER está tachada, a futuro) y Proveedores (no existe en la base).
-- =====================================================

with der (tabla, columna, apunta_a, verbo) as (                                 -- las líneas del DER: (tabla que apunta, su columna, a qué tabla, el verbo del DER)
  values
    ('planes',              'id_categoria',         'categorias',          'agrupa'),              -- Categoria 1.1 — 1.N Plan
    ('productos',           'id_plan',              'planes',              'tiene'),               -- Plan 1.1 — 1.N Producto
    ('productos',           'id_cocinero',          'usuarios',            'es cocinado por'),     -- Usuario 1.N — 1.1 Producto (en el DER: Producto.IDUsuario)
    ('combos',              'id_plan',              'planes',              'ofrece'),              -- Plan 1.N — 1.1 Combo
    ('combo_productos',     'id_combo',             'combos',              'incluye'),             -- Combo 1.N — 1.1 ComboProducto
    ('combo_productos',     'id_producto',          'productos',           'aparece en'),          -- Producto 0.N — 1.1 ComboProducto
    ('pedido_detalles',     'id_producto',          'productos',           'se elige en'),         -- Producto 1.N — 1.1 PedidoDetalle
    ('pedido_detalles',     'id_pedido',            'pedidos',             'contiene'),            -- Pedido 1.N — 1.1 PedidoDetalle
    ('pedido_detalles',     'id_pedido_combo',      'pedido_combos',       'se arma con'),         -- PedidoCombo 1.N — 1.1 PedidoDetalle
    ('pedido_combos',       'id_pedido',            'pedidos',             'compra'),              -- Pedido 1.N — 1.1 PedidoCombo
    ('pedido_combos',       'id_combo',             'combos',              'se vende como'),       -- Combo 0.N — 1.1 PedidoCombo
    ('pedidos',             'id_usuario',           'usuarios',            'hace'),                -- Usuario 1.N — 1.1 Pedido
    ('pedidos',             'id_estado',            'estados',             'está en'),             -- Estado 1.N — 1.1 Pedido
    ('usuarios',            'id_rol',               'roles',               'tiene'),               -- Roles 1.N — 1.1 Usuario
    ('producto_insumo',     'id_producto',          'productos',           'lleva'),               -- Producto 1.N — 1.1 ProductoInsumo
    ('producto_insumo',     'id_insumo',            'insumos',             'usa'),                 -- Insumos 1.N — 1.1 ProductoInsumo
    ('insumos',             'id_categoria_insumo',  'categorias_insumos',  'pertenece a'),         -- CategoriaInsumo 1.N — 1.1 Insumos
    ('movimientos_stock',   'id_insumo',            'insumos',             'registra'),            -- Insumos 1.N — 1.1 MovimientoStock
    ('movimientos_stock',   'id_pedido',            'pedidos',             'genera (revisar)'),    -- Pedido 1.N — 1.1 MovimientoStock (en rojo en el DER)
    ('movimientos_stock',   'id_movimiento_vianda', 'movimientos_viandas', 'se vincula con'),      -- MovimientoViandas 1.N — 1.1 MovimientoStock
    ('movimientos_stock',   'id_compra',            'compras',             'viene de'),            -- Compras 1.N — 1.1 MovimientoStock
    ('movimientos_stock',   'id_usuario',           'usuarios',            '(columna, sin línea)'),   -- en el DER está la columna idUsuario, sin línea dibujada
    ('movimientos_viandas', 'id_producto',          'productos',           'entra / sale de la heladera'),   -- (DER del 10/12) Producto 1.1 — 0.N MovimientoViandas
    ('movimientos_viandas', 'id_usuario',           'usuarios',            'registra'),            -- (DER del 10/12) Usuario 1.1 — 1.N MovimientoViandas
    ('movimientos_viandas', 'id_pedido',            'pedidos',             'se lleva viandas'),    -- (DER del 10/12) Pedido 0.1 — 0.N MovimientoViandas
    ('ordenes_produccion',  'id_usuario',           'usuarios',            '(columna, sin línea)'),   -- (DER del 10/12) IDUsuario, sin línea
    ('orden_produccion_detalles', 'id_orden_produccion', 'ordenes_produccion', 'tiene'),          -- (DER del 10/12) OrdenesProduccion 1.1 — 1.N detalles
    ('orden_produccion_detalles', 'id_producto',    'productos',           'se pide a cocina'),    -- (DER del 10/12) Producto — 0.N detalles
    ('orden_produccion_detalles', 'id_movimiento_vianda', 'movimientos_viandas', 'al tocar Hecho genera'),  -- (DER del 10/12) 1.1 — 0.1
    ('orden_produccion_detalles', 'id_cocinero',    'usuarios',            '(columna, sin línea)'),   -- (DER del 10/12) IDCocinero, sin línea
    ('orden_produccion_detalles', 'id_pedido_detalle', 'pedido_detalles',  '(columna, sin línea)'),   -- (DER del 10/12) IDPedidoDetalle, sin línea
    ('compras',             'id_usuario',           'usuarios',            '(columna, sin línea)')    -- IDUsuario, sin línea
),
fk as (                                                                         -- las relaciones de verdad de la base (claves foráneas de una sola columna):
  select                                                                        -- por cada relación:
    tabla_hija.relname::text           as tabla,                                -- la tabla que apunta (ej: combo_productos); ::text = como texto
    columna_hija.attname::text         as columna,                              -- su columna (ej: id_combo)
    tabla_padre.relname::text          as apunta_a,                             -- la tabla a la que apunta (ej: combos)
    not columna_hija.attnotnull        as puede_quedar_vacia,                   -- ¿la columna acepta vacío (null)? true / false
    exists (                                                                    -- ¿la columna es única (no se repite)? se mira si hay…
      select 1 from pg_index i                                                  -- …un índice…
      where i.indrelid = c.conrelid                                             -- …de esa tabla…
        and i.indisunique                                                       -- …que sea único…
        and i.indnatts = 1                                                      -- …de una sola columna…
        and i.indkey[0] = c.conkey[1]                                           -- …y que sea justo esa columna
    )                                  as es_unica                              -- true = no se repite · false = se repite
  from pg_constraint c                                                          -- las reglas de las tablas…
  join pg_class tabla_hija      on tabla_hija.oid  = c.conrelid                 -- …la tabla que tiene la regla…
  join pg_namespace esquema     on esquema.oid     = tabla_hija.relnamespace    -- …su esquema…
  join pg_class tabla_padre     on tabla_padre.oid = c.confrelid                -- …la tabla a la que apunta…
  join pg_attribute columna_hija                                                -- …y la columna que apunta:
       on columna_hija.attrelid = c.conrelid                                    --   de la tabla que tiene la regla…
      and columna_hija.attnum   = c.conkey[1]                                   --   …la primera (y única) columna de la regla
  where c.contype = 'f'                                                         -- solo las claves foráneas ('f' = foreign key)
    and esquema.nspname = 'public'                                              -- solo las del sistema
    and array_length(c.conkey, 1) = 1                                           -- de una sola columna (son todas así)
)

-- A. FALTA EN LA BASE: la línea del DER no es relación en la base (y esa columna no apunta a ningún lado)
select 'A. FALTA EN LA BASE' as que_pasa, d.tabla, d.columna,                   -- el aviso, la tabla y la columna…
       d.apunta_a, d.verbo, '' as se_lee_asi                                    -- …a dónde apunta en el DER y su verbo
from der d                                                                      -- cada línea del DER…
where not exists (select 1 from fk f                                            -- …que en la base…
                  where f.tabla = d.tabla and f.columna = d.columna)            -- …no tiene relación en esa columna

union all                                                                       -- y abajo, en la misma tabla de resultados:

-- C. APUNTA A OTRO LADO: la columna sí es relación, pero va a otra tabla que en el DER
select 'C. APUNTA A OTRO LADO', d.tabla, d.columna,                             -- el aviso, la tabla y la columna…
       'DER: ' || d.apunta_a || ' · base: ' || f.apunta_a, d.verbo, ''          -- …las dos tablas, para comparar
from der d                                                                      -- cada línea del DER…
join fk f on f.tabla = d.tabla and f.columna = d.columna                        -- …con su relación en la base…
where f.apunta_a <> d.apunta_a                                                  -- …que va a otra tabla

union all                                                                       -- y abajo:

-- B. FALTA EN EL DER: una relación de la base que el DER no dibuja
select 'B. FALTA EN EL DER', f.tabla, f.columna, f.apunta_a, '',                -- el aviso, la tabla, la columna y a dónde apunta…
       'cada ' || f.tabla || ' tiene '                                          -- …y cómo se lee: "cada X tiene…
         || case when f.puede_quedar_vacia then '0..1 ' else '1..1 ' end        -- …0..1 (puede vacía) o 1..1 (obligatoria)…
         || f.apunta_a || ' · cada ' || f.apunta_a || ' tiene '                 -- …Y · cada Y tiene…
         || case when f.es_unica then '0..1 ' else '0..N ' end || f.tabla       -- …0..1 (única) o 0..N (se repite) X"
from fk f                                                                       -- cada relación de la base…
where not exists (select 1 from der d                                           -- …que el DER…
                  where d.tabla = f.tabla and d.columna = f.columna)            -- …no tiene

union all                                                                       -- y abajo:

-- D. OK: la línea del DER existe en la base, con su cardinalidad para compararla con el dibujo
select 'D. OK', d.tabla, d.columna, d.apunta_a, d.verbo,                        -- el aviso, la tabla, la columna, a dónde y el verbo…
       'cada ' || f.tabla || ' tiene '                                          -- …y cómo se lee (igual que en B)
         || case when f.puede_quedar_vacia then '0..1 ' else '1..1 ' end
         || f.apunta_a || ' · cada ' || f.apunta_a || ' tiene '
         || case when f.es_unica then '0..1 ' else '0..N ' end || f.tabla
from der d                                                                      -- cada línea del DER…
join fk f on f.tabla = d.tabla and f.columna = d.columna                        -- …con su relación en la base…
where f.apunta_a = d.apunta_a                                                   -- …que va a la misma tabla

order by 1, 2, 3;                                                               -- ordenado: por aviso, tabla y columna
