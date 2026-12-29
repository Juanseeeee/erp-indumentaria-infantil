-- Los insumos (materiales) pueden quedar con stock negativo: el consumo de producción según la ficha
-- no se frena porque el stock esté desactualizado; el saldo negativo queda visible para corregirlo.
-- Las prendas (variantes) siguen sin admitir negativo salvo que el artículo lo permita.
CREATE OR REPLACE FUNCTION check_balance_non_negative() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.on_hand < 0 AND NOT (SELECT allow_negative OR kind = 'MATERIAL' FROM items WHERE id = NEW.item_id) THEN
    RAISE EXCEPTION 'Stock negativo no permitido para el artículo %', NEW.item_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
