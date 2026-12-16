-- =====================================================
-- VERIFICAR EL DER (10/12) — compara el DER con lo que hay de verdad en la base
--
-- SOLO LEE: no crea, no cambia y no borra nada. Se puede correr las veces que quieras.
--
-- Cómo usarlo: Supabase → SQL Editor → pegá TODO el archivo → "Run".
--   Sale UNA sola tabla con 4 clases de renglón (columna "que_pasa"):
--     1. FALTA TABLA       → una tabla del DER que no existe en la base
--     2. FALTA COLUMNA     → una columna del DER que no existe en esa tabla de la base
--     3. SOBRA COLUMNA     → una columna de la base que el DER no tiene (hay que agregarla al DER)
--     4. TABLA SIN DER     → una tabla de la base que no está en el DER
--   Si el DER es correcto, no sale ningún renglón.
--
-- Los nombres: el DER usa "IDProducto", "FechaPedido"… y la base usa "id", "fecha_pedido"…
--   Abajo, en la lista "der", cada columna del DER ya está escrita con el nombre que usa la base.
--   Las equivalencias que no son obvias tienen su comentario (ej: Producto.IDUsuario = productos.id_cocinero).
-- "Sistema" no va: en el DER es una clase con funciones (CerrarVentana…), no una tabla.
-- =====================================================

with der (tabla, columna) as (                                                  -- la lista del DER: una fila por cada columna (tabla de la base, columna de la base)
  values
    -- Categoria
    ('categorias', 'id'), ('categorias', 'nombre'),                             -- IDcategoria, Nombre
    -- Plan
    ('planes', 'id'), ('planes', 'id_categoria'), ('planes', 'nombre'),         -- IDPlan, IDcategoria, Nombre
    ('planes', 'codigo_plan'), ('planes', 'descripcion_nutricional'),           -- CodigoPlan, DescripcionNutricional
    ('planes', 'activo'),                                                       -- Activo
    -- Producto (plato)
    ('productos', 'id'), ('productos', 'id_plan'),                              -- IDProducto, IDPlan
    ('productos', 'id_cocinero'),                                               -- IDUsuario ("es cocinado por") = id_cocinero
    ('productos', 'nombre'), ('productos', 'descripcion'), ('productos', 'imagen'),   -- Nombre, Descripcion, Imagen
    ('productos', 'precio'), ('productos', 'descuento'), ('productos', 'activo'),     -- Precio, Descuento, Activo
    ('productos', 'stock_heladera'), ('productos', 'stock_minimo'),             -- StockHeladera, StockMinimo (DER del 10/12)
    -- Combo
    ('combos', 'id'), ('combos', 'id_plan'), ('combos', 'nombre'),              -- IDCombo, IDPlan, Nombre
    ('combos', 'cantidad'), ('combos', 'precio'), ('combos', 'activo'),         -- Cantidad, Precio, Activo
    -- ComboProducto (el menú del combo)
    ('combo_productos', 'id'), ('combo_productos', 'id_combo'),                 -- IDComboProducto, IDCombo
    ('combo_productos', 'id_producto'), ('combo_productos', 'activo'),          -- IDProducto, Activo
    -- PedidoDetalle
    ('pedido_detalles', 'id'), ('pedido_detalles', 'id_pedido_combo'),         -- IDPedidoDetalle, IDPedidoCombo
    ('pedido_detalles', 'id_pedido'), ('pedido_detalles', 'id_producto'),       -- IDPedido, IDProducto
    ('pedido_detalles', 'cantidad'), ('pedido_detalles', 'personalizado'),      -- Cantidad, Personalizado
    ('pedido_detalles', 'precio_unitario'), ('pedido_detalles', 'subtotal'),    -- PrecioUnitario, Subtotal
    ('pedido_detalles', 'observaciones_plato'), ('pedido_detalles', 'listo'),   -- ObservacionesPlato, Listo (DER del 10/12)
    ('pedido_detalles', 'cantidad_de_heladera'),                                -- CantidadDeHeladera (DER del 10/12)
    -- PedidoCombo
    ('pedido_combos', 'id'), ('pedido_combos', 'id_pedido'),                    -- IDPedidoCombo, IDPedido
    ('pedido_combos', 'id_combo'), ('pedido_combos', 'precio'),                 -- IDCombo, Precio
    -- Pedido
    ('pedidos', 'id'), ('pedidos', 'id_usuario'), ('pedidos', 'id_estado'),     -- IDPedido, IDUsuario, IDEstado
    ('pedidos', 'fecha_pedido'), ('pedidos', 'fecha_entrega'),                  -- FechaPedido, FechaEntrega
    ('pedidos', 'observaciones'), ('pedidos', 'total'),                         -- Observaciones, Total
    ('pedidos', 'cliente_direccion'), ('pedidos', 'cliente_telefono'),          -- ClienteDireccion, ClienteTelefono
    ('pedidos', 'cliente_email'), ('pedidos', 'cliente_nombre'),                -- ClienteEmail, ClienteNombre
    ('pedidos', 'metodo_pago'),                                                 -- MetodoPago
    -- Usuario
    ('usuarios', 'id'), ('usuarios', 'id_rol'), ('usuarios', 'nombre'),         -- IDUsuario, IDRoles, Nombre
    ('usuarios', 'apellido'), ('usuarios', 'direccion'), ('usuarios', 'email'), -- Apellido, Direccion, Email
    ('usuarios', 'telefono'), ('usuarios', 'contrasena'),                       -- Telefono, Contraseña
    -- Roles
    ('roles', 'id'), ('roles', 'nombre'),                                       -- IDRoles, TipoRol (en la base se llama "nombre")
    -- Estado
    ('estados', 'id'), ('estados', 'nombre'),                                   -- IDEstado, Nombre
    -- Entregas (en el DER está tachada: "a futuro")
    ('entregas', 'id'), ('entregas', 'id_pedido'), ('entregas', 'id_barrio'),   -- IDEntrega, IDPedido, IDBarrio
    ('entregas', 'fecha_despacho'), ('entregas', 'repartidor'),                 -- FechaDespacho, Repartidor
    ('entregas', 'observaciones_entrega'),                                      -- ObservacionesEntrega
    -- Barrio
    ('barrios', 'id'), ('barrios', 'nombre'),                                   -- IDBarrio, Nombre
    -- Insumos
    ('insumos', 'id'), ('insumos', 'id_categoria_insumo'), ('insumos', 'nombre'),     -- IDInsumo, IDCategoriaInsumo, Nombre
    ('insumos', 'stock_actual'), ('insumos', 'stock_minimo'),                   -- StockActual, StockMinimo
    ('insumos', 'unidad_medida'), ('insumos', 'fecha_ingreso'),                 -- UnidadMedida, FechaIngreso
    ('insumos', 'fecha_caducidad'), ('insumos', 'activo'),                      -- FechaCaducidad, Activo
    -- ProductoInsumo (la receta)
    ('producto_insumo', 'id'), ('producto_insumo', 'id_insumo'),                -- IDProductoInsumo, IDInsumo
    ('producto_insumo', 'id_producto'), ('producto_insumo', 'unidad_medida'),   -- IDProducto, UnidadMedida
    ('producto_insumo', 'cantidad_necesaria'),                                  -- CantidadNecesaria
    -- CategoriaInsumo
    ('categorias_insumos', 'id'), ('categorias_insumos', 'nombre'),             -- IDCategoria, Nombre
    -- MovimientoStock
    ('movimientos_stock', 'id'), ('movimientos_stock', 'id_insumo'),            -- IDMovimientoStock, idInsumo
    ('movimientos_stock', 'id_usuario'), ('movimientos_stock', 'id_pedido'),    -- idUsuario, IDPedido
    ('movimientos_stock', 'id_movimiento_vianda'),                              -- idMovimientoViandas
    ('movimientos_stock', 'id_compra'), ('movimientos_stock', 'tipo'),          -- idCompras, tipo
    ('movimientos_stock', 'cantidad'), ('movimientos_stock', 'unidad'),         -- Cantidad, UnidadMedida (en la base: "unidad")
    ('movimientos_stock', 'motivo'), ('movimientos_stock', 'fecha'),            -- Motivo, FechaHora (en la base: "fecha")
    ('movimientos_stock', 'costo_unitario'), ('movimientos_stock', 'costo_total'),    -- CostoUnitario, CostoTotal
    ('movimientos_stock', 'fecha_vencimiento'),                                 -- FechaVencimiento
    -- MovimientoViandas
    ('movimientos_viandas', 'id'), ('movimientos_viandas', 'id_producto'),      -- IDMovimientoViandas, IdProducto
    ('movimientos_viandas', 'id_usuario'), ('movimientos_viandas', 'id_pedido'),      -- IDUsuario, IDPedido
    ('movimientos_viandas', 'tipo'), ('movimientos_viandas', 'cantidad'),       -- tipo, Cantidad
    ('movimientos_viandas', 'motivo'), ('movimientos_viandas', 'fecha'),        -- Motivo, FechaHora (en la base: "fecha")
    ('movimientos_viandas', 'id_lote'),                                         -- IDLote (DER del 10/12)
    -- OrdenesProduccion (DER del 10/12)
    ('ordenes_produccion', 'id'), ('ordenes_produccion', 'id_usuario'),         -- IDOrdenProduccion, IDUsuario
    ('ordenes_produccion', 'fecha_pedido'), ('ordenes_produccion', 'fecha_para'),   -- FechaPedido, FechaPara
    -- OrdenProduccionDetalle (DER del 10/12)
    ('orden_produccion_detalles', 'id'), ('orden_produccion_detalles', 'id_orden_produccion'),   -- IDDetalle, IDOrdenProduccion
    ('orden_produccion_detalles', 'id_producto'), ('orden_produccion_detalles', 'id_cocinero'),  -- IDProducto, IDCocinero
    ('orden_produccion_detalles', 'id_movimiento_vianda'),                      -- IDMovimientoVianda
    ('orden_produccion_detalles', 'id_pedido_detalle'),                         -- IDPedidoDetalle
    ('orden_produccion_detalles', 'cantidad'), ('orden_produccion_detalles', 'hecho'),   -- Cantidad, Hecho
    ('orden_produccion_detalles', 'fecha_hecho'),                               -- FechaHecho
    -- Compras/ingreso
    ('compras', 'id'), ('compras', 'id_usuario'),                               -- IDCompras, IDUsuario
    ('compras', 'proveedor'), ('compras', 'fecha'),                             -- Proveedor, Fecha ingreso (en la base: "fecha")
    -- Proveedores (en el DER está en rojo)
    ('proveedores', 'id'), ('proveedores', 'id_usuario'),                       -- IDCompras (el número de la fila), IDUsuario
    ('proveedores', 'id_categoria_insumo'), ('proveedores', 'proveedor'),       -- IDCategoriaInsumo, Proveedor
    ('proveedores', 'estado'), ('proveedores', 'fecha_pedido'),                 -- Estado, FechaPedido
    ('proveedores', 'fecha_recibida')                                           -- FechaRecibida
),
base as (                                                                       -- lo que hay de verdad en la base:
  select table_name as tabla, column_name as columna                            -- cada tabla con cada columna…
  from information_schema.columns                                               -- …leído de la descripción de las tablas…
  where table_schema = 'public'                                                 -- …solo las del sistema (public)…
    and table_name in (select table_name from information_schema.tables         -- …y solo tablas de verdad…
                       where table_schema = 'public' and table_type = 'BASE TABLE')  -- …(no vistas)
)

-- 1. FALTA TABLA: una tabla del DER que no existe en la base
select '1. FALTA TABLA' as que_pasa, d.tabla, '' as columna                     -- el aviso, la tabla, sin columna
from (select distinct tabla from der) d                                         -- cada tabla del DER (una vez)…
where d.tabla not in (select tabla from base)                                   -- …que la base no tiene

union all                                                                       -- y abajo, en la misma tabla de resultados:

-- 2. FALTA COLUMNA: una columna del DER que no está en la base (de las tablas que sí existen)
select '2. FALTA COLUMNA', d.tabla, d.columna                                   -- el aviso, la tabla y la columna
from der d                                                                      -- cada columna del DER…
where d.tabla in (select tabla from base)                                       -- …de una tabla que existe…
  and (d.tabla, d.columna) not in (select tabla, columna from base)             -- …pero esa columna no está

union all                                                                       -- y abajo:

-- 3. SOBRA COLUMNA: una columna de la base que el DER no tiene (de las tablas que están en el DER)
select '3. SOBRA COLUMNA', b.tabla, b.columna                                   -- el aviso, la tabla y la columna
from base b                                                                     -- cada columna de la base…
where b.tabla in (select tabla from der)                                        -- …de una tabla que está en el DER…
  and (b.tabla, b.columna) not in (select tabla, columna from der)              -- …pero el DER no la tiene

union all                                                                       -- y abajo:

-- 4. TABLA SIN DER: una tabla de la base que el DER no tiene
select '4. TABLA SIN DER', t.tabla, ''                                          -- el aviso, la tabla, sin columna
from (select distinct tabla from base) t                                        -- cada tabla de la base (una vez)…
where t.tabla not in (select tabla from der)                                    -- …que no está en el DER

order by 1, 2, 3;                                                               -- ordenado: por clase de aviso, tabla y columna
