-- =====================================================
-- LIMPIEZA PARA LA ENTREGA (11/12) — deja la base VACÍA para que tu prima empiece a cargar
--
-- Backup ANTES de esto: C:\Proyectos\backup-fastgood-2026-12-11 (los datos de las 21 tablas, del 11/12 a las 15:50).
--   Ojo: después del backup se agregaron la prueba de carga y los pedidos del test: esos no están, y se borran igual.
--
-- SE BORRA: todos los pedidos, combos, platos, planes, categorías, insumos, recetas, compras, lotes, pedidos a cocina,
--           movimientos (de stock y de heladera) y los usuarios de prueba.
-- QUEDA:    roles (6), estados (6), barrios (60) y categorías de insumos (8): son la "configuración" del sistema.
--           Y 3 usuarios: mauro_admin (vos), cele (tu prima, Dueña) y "Consumidor Final" (lo usa la web para los
--           pedidos sin login: si se borra, la tienda no puede crear pedidos).
-- NÚMEROS:  pedidos, compras, platos, etc. vuelven a empezar desde 1 (el primer pedido de tu prima es el #1).
--
-- EL ORDEN IMPORTA: se borra primero lo que APUNTA a otra tabla (las "hijas") y después a lo que apuntan (las "madres").
--   Ej: no se puede borrar un pedido si todavía hay pedido_detalles que dicen "soy del pedido 12": la base no deja.
--   Por eso va de abajo hacia arriba del DER: lotes → pedidos a cocina → movimientos → pedidos → combos → platos → planes.
--
-- TODO O NADA: está entre begin y commit. Si algo falla (o faltan los 3 usuarios), no se borra nada. Copiame el mensaje.
-- Cómo usarlo: Supabase → SQL Editor → pegar TODO → Run. Al final sale una tabla con lo que quedó.
-- =====================================================

begin;                                                                          -- empieza: si algo falla, se deshace todo

-- 0. Seguridad: los 3 usuarios que quedan TIENEN que existir (si no, se corta acá y no se borra nada)
do $$
begin
  if (select count(*) from usuarios                                             -- ¿están los 3?…
      where nombre_usuario in ('mauro_admin', 'cele')                           -- …vos y tu prima…
         or id = 'b344f2e8-cd3c-42af-953c-7d97cada6c63') <> 3 then              -- …y Consumidor Final
    raise exception 'No están los 3 usuarios que quedan (mauro_admin, cele y Consumidor Final): no se borró nada';
  end if;
end;
$$;

-- 1. Los lotes de insumos (apuntan a insumos y a movimientos_stock)
delete from lotes_insumo;

-- 2. Los pedidos a cocina: primero sus platos (apuntan a productos, pedido_detalles y movimientos_viandas), después la orden
delete from orden_produccion_detalles;
delete from ordenes_produccion;

-- 3. Los movimientos de insumos (apuntan a insumos, pedidos, compras y movimientos_viandas)
delete from movimientos_stock;

-- 4. Los movimientos de la heladera (apuntan a productos y pedidos)
delete from movimientos_viandas;

-- 5. Las compras (ya no las apunta ningún movimiento)
delete from compras;

-- 6. Los pedidos: primero los platos elegidos, después sus combos, después el pedido
delete from pedido_detalles;                                                    -- apuntan a pedidos, productos y pedido_combos
delete from pedido_combos;                                                      -- apuntan a pedidos y combos
delete from pedidos;                                                            -- apuntan a usuarios, estados y barrios (esos quedan)

-- 7. Los combos: primero su menú, después el combo
delete from combo_productos;                                                    -- apuntan a combos y productos
delete from combos;                                                             -- apuntan a planes

-- 8. Los platos: primero sus recetas, después el plato
delete from producto_insumo;                                                    -- apuntan a productos e insumos
delete from productos;                                                          -- apuntan a planes y usuarios

-- 9. Los insumos (sus categorías quedan)
delete from insumos;

-- 10. Los planes y sus categorías
delete from planes;                                                             -- apuntan a categorias y usuarios
delete from categorias;

-- 11. Los usuarios de prueba (ya nadie los apunta): quedan solo los 3
delete from usuarios
where nombre_usuario is distinct from 'mauro_admin'                             -- no es vos…
  and nombre_usuario is distinct from 'cele'                                    -- …ni tu prima…
  and id <> 'b344f2e8-cd3c-42af-953c-7d97cada6c63';                             -- …ni Consumidor Final

-- 12. Los números vuelven a empezar desde 1 (setval(..., 1, false) = "el próximo que se cree es el 1")
select setval(pg_get_serial_sequence('lotes_insumo', 'id'), 1, false);
select setval(pg_get_serial_sequence('orden_produccion_detalles', 'id'), 1, false);
select setval(pg_get_serial_sequence('ordenes_produccion', 'id'), 1, false);
select setval(pg_get_serial_sequence('movimientos_stock', 'id'), 1, false);
select setval(pg_get_serial_sequence('movimientos_viandas', 'id'), 1, false);
select setval(pg_get_serial_sequence('compras', 'id'), 1, false);
select setval(pg_get_serial_sequence('pedido_detalles', 'id'), 1, false);
select setval(pg_get_serial_sequence('pedido_combos', 'id'), 1, false);
select setval(pg_get_serial_sequence('pedidos', 'id'), 1, false);
select setval(pg_get_serial_sequence('combo_productos', 'id'), 1, false);
select setval(pg_get_serial_sequence('combos', 'id'), 1, false);
select setval(pg_get_serial_sequence('producto_insumo', 'id'), 1, false);
select setval(pg_get_serial_sequence('productos', 'id'), 1, false);
select setval(pg_get_serial_sequence('insumos', 'id'), 1, false);
select setval(pg_get_serial_sequence('planes', 'id'), 1, false);
select setval(pg_get_serial_sequence('categorias', 'id'), 1, false);

commit;                                                                         -- termina: se guarda todo junto

-- 13. Lo que quedó: todas en 0, menos roles 6, estados 6, barrios 60, categorias_insumos 8 y usuarios 3
select 'pedidos' as tabla, count(*) from pedidos
union all select 'pedido_detalles', count(*) from pedido_detalles
union all select 'pedido_combos', count(*) from pedido_combos
union all select 'combos', count(*) from combos
union all select 'combo_productos', count(*) from combo_productos
union all select 'productos', count(*) from productos
union all select 'producto_insumo', count(*) from producto_insumo
union all select 'planes', count(*) from planes
union all select 'categorias', count(*) from categorias
union all select 'insumos', count(*) from insumos
union all select 'lotes_insumo', count(*) from lotes_insumo
union all select 'compras', count(*) from compras
union all select 'movimientos_stock', count(*) from movimientos_stock
union all select 'movimientos_viandas', count(*) from movimientos_viandas
union all select 'ordenes_produccion', count(*) from ordenes_produccion
union all select 'orden_produccion_detalles', count(*) from orden_produccion_detalles
union all select 'usuarios (quedan 3)', count(*) from usuarios
union all select 'roles (quedan)', count(*) from roles
union all select 'estados (quedan)', count(*) from estados
union all select 'barrios (quedan)', count(*) from barrios
union all select 'categorias_insumos (quedan)', count(*) from categorias_insumos;
