-- =====================================================
-- INSUMOS DE UN PEDIDO QUE NO ALCANZAN: SE DESCUENTAN IGUAL Y SE AVISA (03/12)
--
-- QUÉ CAMBIA: la función descontar_insumos_pedido (la de sql/insumos_pedido.sql). Antes, si un insumo no alcanzaba,
--   se cortaba con "Stock insuficiente de …" y no descontaba nada: el pedido no podía pasar a "Por armar".
--   Ahora (como el "Hecho" de los pedidos a cocina, producir_viandas): descuenta IGUAL, el insumo queda en NEGATIVO
--   (la señal de que falta cargar una compra) y devuelve la lista de avisos para que la pantalla diga "guarda con esto".
-- ENTRADA: la misma (p_id_pedido, p_id_usuario).
-- SALIDA:  { "ok": true, "ya_descontado": false, "insumos": 2,
--            "avisos": [ { "nombre": "Carne", "unidad": "g", "necesario": 1000, "disponible": 300, "falta": 700 } ] }
--          (avisos [] si alcanzó todo). Los errores de siempre siguen: pedido anulado o que no existe → { ok: false, error }.
-- LO QUE NO CAMBIA: descuenta una sola vez por pedido, todo junto, con candados, el mismo motivo
--   ("Consumo por producción pedido #250") y atado al pedido (id_pedido). Los lotes ya aceptan el negativo
--   (insumos_lotes_fifo.sql: la próxima compra "paga la deuda").
-- Solo REEMPLAZA esta función ("create or replace"): no borra ni cambia tablas ni datos. Se puede correr más de una vez.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- Nunca los dos signos de pesos juntos adentro del código de la función (ni en comentarios).
-- =====================================================

begin;                                                 -- abre el bloque: todo lo de abajo se aplica junto o no se aplica nada

create or replace function descontar_insumos_pedido(   -- crea la función (o la reemplaza si ya existe)
  p_id_pedido  integer,                                -- el pedido que pasa a 3 o 4
  p_id_usuario uuid                                    -- quién lo pasa: lo pone el SERVIDOR (sale del token)
)                                                      -- fin de lo que recibe
returns jsonb                                          -- devuelve un JSON: { ok, ... }
language plpgsql                                       -- está escrita en plpgsql (SQL con if, for y variables)
set search_path = public                               -- busca las tablas SIEMPRE en public (seguridad)
as $$                                                  -- desde acá hasta el cierre de abajo es el código de la función
declare                                                -- variables de la función:
  v_pedido  record;                                    -- el pedido leído de la base (número y estado)
  v_motivo  text;                                      -- el texto del motivo, igual al de antes: "Consumo por producción pedido #005"
  v_avisos  jsonb := '[]'::jsonb;                    -- (03/12) los insumos que no alcanzaron: se descuentan igual y se avisan
  v_insumo  record;                                    -- un insumo a descontar: cuánto hace falta y en qué unidad
  v_insumos integer := 0;                              -- cuántos insumos se descontaron (arranca en 0)
begin                                                  -- empieza el código

  -- ===================================================
  -- PARTE 1: CONTROLES Y CANDADOS (no escribe nada)
  -- ===================================================

  -- PASO 1. El usuario tiene que venir (lo pone el servidor)
  if p_id_usuario is null then                         -- si no vino...
    return jsonb_build_object('ok', false, 'error', 'Falta el usuario que cambia el estado del pedido');  -- ...se corta acá
  end if;                                              -- fin del paso 1

  -- PASO 2. CANDADO al pedido. Si dos personas lo pasan a 3 a la vez, la segunda espera acá y después
  --         lo encuentra ya descontado. Si alguien lo está anulando, esta función espera a que termine.
  select id, id_estado                                 -- número y estado del pedido
    into v_pedido                                      -- se guardan en v_pedido
    from pedidos                                       -- de la tabla de pedidos
   where id = p_id_pedido                              -- el pedido pedido
     for update;                                       -- con candado

  if not found then                                    -- si no existe...
    return jsonb_build_object('ok', false, 'error', 'El pedido no existe');  -- ...se corta acá
  end if;                                              -- fin de "no existe"
  if v_pedido.id_estado = 5 then                       -- si está anulado...
    return jsonb_build_object('ok', false, 'error', 'Un pedido anulado no descuenta insumos');  -- ...se corta acá
  end if;                                              -- fin del paso 2

  -- PASO 3. El motivo, con el número escrito como lo escribía el servidor: con ceros adelante hasta 3 cifras.
  --         Ej: 5 → "#005", 50 → "#050", 500 → "#500", 5000 → "#5000".
  --         Ojo: lpad CORTA el texto si es más largo (lpad de '5000' a 3 da '500'): por eso solo se usa debajo de 100.
  v_motivo := 'Consumo por producción pedido #'        -- el texto de siempre...
              || case when p_id_pedido < 100           -- "case when" = "según sea": con 1 o 2 cifras...
                      then lpad(p_id_pedido::text, 3, '0')  -- ...se completa con ceros (ej: 5 → 005)
                      else p_id_pedido::text end;      -- ...con 3 cifras o más, tal cual (ej: 250)

  -- PASO 4. ¿Ya se descontó? Por id_pedido (los renglones de esta función) o por el motivo EXACTO
  --         (los del servidor viejo de Render y los de antes). Exacto = el #500 nunca encuentra al #5000.
  if exists (select 1                                  -- ¿hay algún renglón...
               from movimientos_stock                  -- ...en la libreta de insumos...
              where id_pedido = p_id_pedido)           -- ...atado a este pedido?
     or exists (select 1                               -- ¿o algún renglón...
                  from movimientos_stock               -- ...en la libreta de insumos...
                 where motivo = v_motivo) then         -- ...con este motivo exacto?
    return jsonb_build_object('ok', true, 'ya_descontado', true, 'insumos', 0, 'avisos', '[]'::jsonb);  -- ya estaba: no se hace nada
  end if;                                              -- fin del paso 4

  -- PASO 5. CANDADO a los insumos que se van a usar, en orden de número (como en las otras funciones):
  --         si dos pedidos o una producción usan el mismo insumo, uno espera al otro en vez de trabarse.
  perform 1                                            -- no hace falta traer nada, solo poner los candados
     from insumos                                      -- de la tabla de insumos
    where id in (select rec.id_insumo                  -- los insumos de la receta...
                   from pedido_detalles det            -- ...de los platos del pedido...
                   join producto_insumo rec on rec.id_producto = det.id_producto  -- ...(cada plato con su receta)...
                  where det.id_pedido = p_id_pedido    -- ...de este pedido...
                    and det.cantidad - coalesce(det.cantidad_de_heladera, 0) > 0)  -- ...que cocina la cocina
    order by id                                        -- siempre en el mismo orden
      for update;                                      -- con candado

  -- ===================================================
  -- PARTE 2: GUARDAR (todo pasó los controles)
  -- Si algo falla desde acá, Postgres deshace todo lo que hizo la función.
  -- ===================================================

  -- PASO 6. (03/12: ya no hay un paso que corta si no alcanza) Por cada insumo: se resta del stock (aunque quede en
  --         negativo, con su aviso) y se anota su salida, atada al pedido.
  for v_insumo in                                      -- recorre los insumos a descontar, uno por vuelta:
    select ins.id,                                     -- número del insumo
           coalesce(ins.nombre, ins.id::text) as nombre, -- (03/12) su nombre (para el aviso)
           coalesce(ins.stock_actual, 0) as disponible,  -- (03/12) cuánto había antes de descontar (vacío = 0)
           ins.unidad_medida,                          -- su unidad (g, ml, u)
           sum(coalesce(rec.cantidad_necesaria, 0)     -- cuánto hace falta: receta...
               * (det.cantidad - coalesce(det.cantidad_de_heladera, 0))) as necesario  -- ...× viandas que cocina la cocina
      from pedido_detalles det                         -- los platos del pedido...
      join producto_insumo rec on rec.id_producto = det.id_producto  -- ...con su receta...
      join insumos ins on ins.id = rec.id_insumo       -- ...y cada insumo
     where det.id_pedido = p_id_pedido                 -- solo este pedido
       and det.cantidad - coalesce(det.cantidad_de_heladera, 0) > 0  -- solo lo que cocina la cocina
     group by ins.id, ins.nombre, ins.stock_actual, ins.unidad_medida  -- un renglón por insumo
     order by ins.id                                   -- en el mismo orden que los candados
  loop                                                 -- empieza la vuelta
    if v_insumo.necesario <= 0 then                    -- un insumo con 0 en la receta...
      continue;                                        -- ...no genera movimiento: saltea este y sigue con el siguiente
    end if;                                            -- fin de "0 en la receta"

    -- (03/12) ¿No alcanza? Se descuenta IGUAL (queda en negativo: las viandas ya están cocinadas) y se anota el aviso,
    --         como hace producir_viandas con el "Hecho". Ej: Carne 300 g y hacen falta 1000 g → queda en −700 y avisa.
    if v_insumo.disponible < v_insumo.necesario then   -- si no alcanza...
      v_avisos := v_avisos || jsonb_build_object(      -- ...se agrega un aviso:
        'nombre',     v_insumo.nombre,                 -- qué insumo (ej: Carne)
        'unidad',     v_insumo.unidad_medida,          -- su unidad (ej: g)
        'necesario',  v_insumo.necesario,              -- cuánto hacía falta (ej: 1000)
        'disponible', v_insumo.disponible,             -- cuánto había (ej: 300)
        'falta',      v_insumo.necesario - v_insumo.disponible);  -- cuánto faltó (ej: 700)
    end if;                                            -- fin de "no alcanza"

    update insumos                                     -- tabla de insumos
       set stock_actual = coalesce(stock_actual, 0) - v_insumo.necesario  -- ej: harina 8700 − 600 = 8100
     where id = v_insumo.id;                           -- solo este insumo

    insert into movimientos_stock (id_insumo, tipo, cantidad, unidad, motivo, fecha, id_usuario, id_pedido)  -- libreta de insumos, columnas:
    values (v_insumo.id,                               -- qué insumo
            'salida',                                  -- salió
            v_insumo.necesario,                        -- cuánto (ej: 600)
            v_insumo.unidad_medida,                    -- en qué unidad (ej: g)
            v_motivo,                                  -- el mismo texto de antes (ej: "Consumo por producción pedido #250")
            now(),                                     -- cuándo
            p_id_usuario,                              -- quién pasó el pedido a 3 o 4
            p_id_pedido);                              -- de qué pedido: así la próxima vez se sabe que ya se descontó

    v_insumos := v_insumos + 1;                        -- un insumo más descontado
  end loop;                                            -- fin del paso 6

  -- PASO 7. Listo: cuántos insumos se descontaron (0 si todo salía de la heladera o los platos no tienen receta)
  return jsonb_build_object(                           -- respuesta:
    'ok',            true,                             -- salió bien
    'ya_descontado', false,                            -- se descontó ahora
    'insumos',       v_insumos,                        -- cuántos insumos (ej: 2)
    'avisos',        v_avisos                          -- (03/12) los que quedaron en negativo ([] si alcanzó todo)
  );                                                   -- fin de la respuesta
end;                                                   -- fin del código de la función
$$;                                                    -- fin de la función

-- PERMISOS: los mismos de antes (solo el servidor la puede ejecutar)
revoke execute on function descontar_insumos_pedido(integer, uuid)  -- saca el permiso de ejecutarla...
  from public, anon, authenticated;                    -- ...a todos los de afuera
grant execute on function descontar_insumos_pedido(integer, uuid)   -- da el permiso de ejecutarla...
  to service_role;                                     -- ...solo al servidor

comment on function descontar_insumos_pedido(integer, uuid) is  -- el cartel
  'USAR. INSUMOS DE UN PEDIDO: al pasar a 6, 3 o 4 descuenta una sola vez receta × (cantidad − cantidad_de_heladera), todo junto, con id_pedido. (03/12) Si no alcanza, descuenta igual (queda en negativo) y lo devuelve en "avisos". La llama descontarStockPedido (server.js).';

commit;                                                -- cierra el bloque y confirma todo

-- Si después aparece "Could not find the function descontar_insumos_pedido", corré solo esta línea:
-- notify pgrst, 'reload schema';
