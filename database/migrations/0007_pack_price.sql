-- Older pack configuration stored pack totals in the per-unit price columns.
UPDATE products
SET pack_price = sale_price,
    sale_price = (sale_price + pack_size / 2) / pack_size,
    cost_price = (cost_price + pack_size / 2) / pack_size,
    promo_price = CASE
        WHEN promo_price IS NULL THEN NULL
        ELSE (promo_price + pack_size / 2) / pack_size
    END
WHERE pack_size > 1;
