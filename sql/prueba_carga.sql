-- =====================================================
-- PRUEBA DE CARGA (11/12) — llena la base con datos FALSOS de "un año de uso" para medir qué tan rápido andan las pantallas
--
-- SOLO AGREGA. No cambia ni borra nada de lo que ya hay.
-- Todo lo que crea dice "PRUEBA-CARGA" (en el nombre, el cliente o el motivo), así se reconoce.
-- Se borra con la LIMPIEZA DE LA ENTREGA (que deja la base vacía para tu prima). Backup: C:\Proyectos\backup-fastgood-2026-12-11
--
-- Qué crea (aprox.):
--   1 categoría · 10 planes (códigos XA a XJ) · 100 platos · 200 insumos (cada uno con su lote, lo crea solo el disparador)
--   500 renglones de recetas · 30 combos (x5, x10 y x20) · 300 platos en los menús
--   300 compras con 900 entradas de insumos
--   4.000 pedidos (del último año y de los próximos 7 días) con su combo, ~20.000 platos elegidos y ~20.000 ventas en la heladera
--   1.095 pedidos a cocina hechos (3 por día) con su entrada a la heladera y su gasto de insumos
--
-- Cómo usarlo: Supabase → SQL Editor → pegar TODO → Run. UNA sola vez. Puede tardar entre 10 segundos y 1 minuto.
-- Al final sale una tabla con cuántas filas de PRUEBA-CARGA quedaron en cada tabla.
-- Si da error: no queda nada a medias (es todo o nada). Copiame el mensaje.
-- =====================================================

do $$                                                                           -- un bloque de código que corre todo junto (todo o nada)
declare
  v_admin      uuid;                                                            -- el usuario que "hizo" todo (un Administrador del sistema)
  v_cocinero   uuid;                                                            -- el cocinero de los platos
  v_cat        int;                                                             -- la categoría nueva
  v_cat_ins    int;                                                             -- una categoría de insumos que ya existe
  v_combos     int[];                                                           -- los 30 combos nuevos (sus id)
  v_barrios    int[];                                                           -- los barrios que ya existen (sus id)
  v_combo      record;                                                          -- el combo de la vuelta (id, plan, cantidad, precio)
  v_entrega    date;                                                            -- la fecha de entrega del pedido de la vuelta
  v_estado     int;                                                             -- el estado del pedido de la vuelta
  v_pedido     int;                                                             -- el id del pedido recién creado
  v_pc         int;                                                             -- el id del pedido_combo recién creado
  v_orden      int;                                                             -- el id del pedido a cocina recién creado
  v_mov        int;                                                             -- el id del movimiento de heladera recién creado
  v_plato      int;                                                             -- el plato que se cocina en la vuelta
  v_insumo     int;                                                             -- un insumo de la receta
  i            int;                                                             -- el número de vuelta
  d            int;                                                             -- el día (en la producción)
  k            int;                                                             -- cuál de los 3 platos del día
begin
  -- 1. Los usuarios y categorías que ya existen
  select id into v_admin from usuarios where id_rol = 6 order by nombre limit 1;     -- un Administrador del sistema
  select id into v_cocinero from usuarios where id_rol = 2 order by nombre limit 1;  -- un Cocinero
  if v_cocinero is null then                                                    -- ¿no hay cocineros? SÍ: base sin cocineros · NO: hay al menos uno
    v_cocinero := v_admin;                                                      -- entonces el admin hace de cocinero
  end if;
  select min(id) into v_cat_ins from categorias_insumos;                        -- la primera categoría de insumos
  select array_agg(id order by id) into v_barrios from barrios;                 -- todos los barrios, en una lista

  -- 2. La categoría y los 10 planes (XA, XB … XJ)
  insert into categorias (nombre, activo) values ('PRUEBA-CARGA Categoría', true) returning id into v_cat;
  insert into planes (nombre, id_categoria, activo, codigo_plan, ultimo_numero_plato, id_usuario, id_cocinero)
  select 'PRUEBA-CARGA Plan ' || chr(64 + n), v_cat, true, 'X' || chr(64 + n), 10, v_admin, v_cocinero   -- chr(65) = 'A'
  from generate_series(1, 10) as n;                                             -- n = 1, 2 … 10

  -- 3. Los 100 platos: 10 por plan (XA1 … XA10, XB1 …), cada uno con 30 en la heladera
  insert into productos (id_plan, nombre, codigo_plato, precio, descuento, activo, stock_heladera, stock_minimo, id_cocinero)
  select p.id, 'PRUEBA-CARGA Plato ' || p.codigo_plan || k2, p.codigo_plan || k2, 15000, 0, true, 30, 5, v_cocinero
  from planes p cross join generate_series(1, 10) as k2                        -- cada plan × 10
  where p.nombre like 'PRUEBA-CARGA%';

  -- 4. Los 200 insumos (el disparador lotes_insumo_fifo les crea su lote "inicial")
  insert into insumos (nombre, stock_actual, stock_minimo, unidad_medida, id_categoria_insumo, fecha_ingreso, activo)
  select 'PRUEBA-CARGA Insumo ' || n, 50000, 1000, 'g', v_cat_ins, current_date, true
  from generate_series(1, 200) as n;

  -- 5. Las recetas: cada plato lleva 5 insumos (500 renglones)
  insert into producto_insumo (id_producto, id_insumo, cantidad_necesaria, unidad_medida)
  select pl.id, ins.id, 150, 'g'
  from (select id, row_number() over (order by id) as fila from productos where nombre like 'PRUEBA-CARGA%') pl     -- los platos, numerados 1…100
  cross join generate_series(0, 4) as j                                         -- × 5 insumos
  join (select id, row_number() over (order by id) as fila from insumos where nombre like 'PRUEBA-CARGA%') ins     -- los insumos, numerados 1…200
    on ins.fila = ((pl.fila * 5 + j) % 200) + 1;                                -- el plato 1 usa los insumos 6…10, el 2 los 11…15, etc.

  -- 6. Los 30 combos: 3 por plan (x5, x10 y x20), a $15.000 la vianda
  insert into combos (id_plan, nombre, cantidad, precio, activo, destacado)
  select p.id, 'PRUEBA-CARGA Combo ' || p.codigo_plan || ' x' || c, c, c * 15000, true, false
  from planes p cross join unnest(array[5, 10, 20]) as c
  where p.nombre like 'PRUEBA-CARGA%';
  select array_agg(id order by id) into v_combos from combos where nombre like 'PRUEBA-CARGA%';

  -- 7. Los menús: cada combo tiene los 10 platos de su plan (300 renglones)
  insert into combo_productos (id_combo, id_producto, activo)
  select co.id, pr.id, true
  from combos co join productos pr on pr.id_plan = co.id_plan
  where co.nombre like 'PRUEBA-CARGA%' and pr.nombre like 'PRUEBA-CARGA%';

  -- 8. Las 300 compras del año, cada una con 3 insumos que entran
  insert into compras (proveedor, fecha, id_usuario)
  select 'PRUEBA-CARGA', current_date - n, v_admin from generate_series(1, 300) as n;
  insert into movimientos_stock (id_insumo, tipo, cantidad, unidad, motivo, fecha, id_usuario, id_compra, fecha_vencimiento)
  select ins.id, 'entrada', 5000, 'g', 'PRUEBA-CARGA Compra #' || co.id, co.fecha::timestamp + interval '10 hours', v_admin, co.id, co.fecha + 60
  from (select id, fecha, row_number() over (order by id) as fila from compras where proveedor = 'PRUEBA-CARGA') co
  cross join generate_series(0, 2) as j
  join (select id, row_number() over (order by id) as fila from insumos where nombre like 'PRUEBA-CARGA%') ins
    on ins.fila = ((co.fila * 3 + j) % 200) + 1;

  -- 9. Los 4.000 pedidos: del último año hasta 7 días adelante (~11 por día), cada uno con 1 combo y 5 platos distintos
  for i in 1..4000 loop
    -- 9a. La fecha de entrega y el estado
    v_entrega := current_date - 365 + (i * 372 / 4000);                         -- el 1 cae hace un año, el 4000 en 7 días
    if v_entrega < current_date then                                            -- ¿ya pasó? SÍ: entregado (o cancelado) · NO: está en curso
      v_estado := 4;                                                            -- Entregado
      if i % 15 = 0 then v_estado := 5; end if;                                 -- uno de cada 15, Cancelado
    else
      v_estado := (array[1, 2, 6, 3])[(i % 4) + 1];                             -- los de esta semana: Registrado, En preparación, Por armar o Listo
    end if;

    -- 9b. El combo (van rotando los 30)
    select id, id_plan, cantidad, precio into v_combo from combos where id = v_combos[(i % 30) + 1];

    -- 9c. El pedido
    insert into pedidos (id_usuario, id_estado, total, fecha_pedido, fecha_entrega, metodo_pago, cliente_nombre, cliente_direccion,
                         cliente_telefono, cliente_email, observaciones, pagado, tipo_entrega, barrio_id,
                         monto_efectivo, monto_transferencia, monto_tarjeta, pago_anticipado, transferencia_confirmada, armado_en, armado_por)
    values ('b344f2e8-cd3c-42af-953c-7d97cada6c63',                             -- Consumidor Final (el de los pedidos de la web)
            v_estado, v_combo.precio,
            (v_entrega - 2)::timestamp + make_interval(hours => 9 + (i % 10)),  -- pedido 2 días antes, entre las 9 y las 18
            v_entrega, 'Efectivo',
            'PRUEBA-CARGA Cliente ' || i, 'Calle Falsa ' || i, '351555' || lpad((i % 10000)::text, 4, '0'), '',
            'PRUEBA-CARGA', v_estado = 4, 'Delivery',
            v_barrios[(i % array_length(v_barrios, 1)) + 1],
            0, 0, 0, false, false,
            case when v_estado in (3, 4) then v_entrega::timestamp + interval '8 hours' end,   -- armado: solo los Listos y Entregados
            case when v_estado in (3, 4) then v_admin end)
    returning id into v_pedido;

    -- 9d. El combo del pedido
    insert into pedido_combos (id_pedido, id_combo, precio) values (v_pedido, v_combo.id, v_combo.precio) returning id into v_pc;

    -- 9e. Los 5 platos elegidos (cantidad del combo ÷ 5 de cada uno; todos de la heladera)
    insert into pedido_detalles (id_pedido, id_producto, cantidad, precio_unitario, listo, cantidad_de_heladera, id_pedido_combo, personalizado)
    select v_pedido, pr.id, v_combo.cantidad / 5, 15000, v_estado in (3, 4, 6), v_combo.cantidad / 5, v_pc, false
    from (select id from productos where id_plan = v_combo.id_plan order by id offset (i % 6) limit 5) pr;

    -- 9f. Las ventas en el cuaderno de la heladera (una por plato, en negativo)
    insert into movimientos_viandas (id_producto, id_usuario, id_pedido, tipo, cantidad, motivo, fecha)
    select pd.id_producto, v_admin, v_pedido, 'venta', -pd.cantidad, 'PRUEBA-CARGA Pedido #' || v_pedido, (v_entrega - 2)::timestamp + interval '9 hours'
    from pedido_detalles pd where pd.id_pedido = v_pedido;
  end loop;

  -- 10. La producción: 3 platos por día durante el año, cada uno con su pedido a cocina, su entrada a la heladera y su gasto de insumos
  for d in 1..365 loop
    insert into ordenes_produccion (id_usuario, fecha_pedido, fecha_para)
    values (v_admin, (current_date - d)::timestamp + interval '7 hours', current_date - d)
    returning id into v_orden;
    for k in 0..2 loop
      select id into v_plato from productos where nombre like 'PRUEBA-CARGA%' order by id offset ((d * 3 + k) % 100) limit 1;
      insert into movimientos_viandas (id_producto, id_usuario, tipo, cantidad, motivo, fecha)          -- entran 20 a la heladera
      values (v_plato, v_cocinero, 'produccion', 20, 'PRUEBA-CARGA Pedido a cocina #' || v_orden, (current_date - d)::timestamp + interval '12 hours')
      returning id into v_mov;
      insert into orden_produccion_detalles (id_orden_produccion, id_producto, id_cocinero, cantidad, hecho, fecha_hecho, id_movimiento_vianda)
      values (v_orden, v_plato, v_cocinero, 20, true, (current_date - d)::timestamp + interval '12 hours', v_mov);
      select id_insumo into v_insumo from producto_insumo where id_producto = v_plato order by id limit 1;
      insert into movimientos_stock (id_insumo, tipo, cantidad, unidad, motivo, fecha, id_usuario, id_movimiento_vianda)  -- se gasta el insumo
      values (v_insumo, 'salida', 3000, 'g', 'PRUEBA-CARGA Producción', (current_date - d)::timestamp + interval '12 hours', v_admin, v_mov);
    end loop;
  end loop;
end;
$$;

-- 11. Cuánto quedó (tiene que coincidir más o menos con lo de arriba)
select 'planes' as tabla, count(*) from planes where nombre like 'PRUEBA-CARGA%'
union all select 'productos', count(*) from productos where nombre like 'PRUEBA-CARGA%'
union all select 'insumos', count(*) from insumos where nombre like 'PRUEBA-CARGA%'
union all select 'combos', count(*) from combos where nombre like 'PRUEBA-CARGA%'
union all select 'compras', count(*) from compras where proveedor = 'PRUEBA-CARGA'
union all select 'pedidos', count(*) from pedidos where cliente_nombre like 'PRUEBA-CARGA%'
union all select 'pedido_detalles', count(*) from pedido_detalles pd join pedidos p on p.id = pd.id_pedido where p.cliente_nombre like 'PRUEBA-CARGA%'
union all select 'movimientos_viandas', count(*) from movimientos_viandas where motivo like 'PRUEBA-CARGA%'
union all select 'movimientos_stock', count(*) from movimientos_stock where motivo like 'PRUEBA-CARGA%'
union all select 'ordenes_produccion (total)', count(*) from ordenes_produccion;
