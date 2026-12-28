-- Remove records created by the retired, explicitly loaded demo dataset.
DELETE FROM stock_movements WHERE id LIKE 'demo_m%';
DELETE FROM stock_lots
WHERE id LIKE 'demo_l%'
  AND NOT EXISTS (SELECT 1 FROM stock_movements WHERE lot_id = stock_lots.id)
  AND NOT EXISTS (SELECT 1 FROM losses WHERE lot_id = stock_lots.id);
DELETE FROM stock_levels WHERE id LIKE 'demo_sl%';
DELETE FROM product_barcodes WHERE id LIKE 'demo_bc%';
UPDATE products SET category_id=NULL WHERE category_id LIKE 'demo_c%';
UPDATE products SET brand_id=NULL WHERE brand_id LIKE 'demo_b%';
UPDATE products SET default_supplier_id=NULL WHERE default_supplier_id LIKE 'demo_s%';
UPDATE stock_lots SET supplier_id=NULL WHERE supplier_id LIKE 'demo_s%';
UPDATE supplier_documents SET supplier_id=NULL WHERE supplier_id LIKE 'demo_s%';
DELETE FROM products
WHERE id LIKE 'demo_p%'
  AND NOT EXISTS (SELECT 1 FROM stock_movements WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM purchase_items WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM goods_receipt_items WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM sale_items WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM count_session_items WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM count_rotation WHERE product_id = products.id)
  AND NOT EXISTS (SELECT 1 FROM losses WHERE product_id = products.id)
  AND NOT EXISTS (
      SELECT 1 FROM stock_lots
      WHERE product_id = products.id
        AND (EXISTS (SELECT 1 FROM stock_movements WHERE lot_id = stock_lots.id)
             OR EXISTS (SELECT 1 FROM losses WHERE lot_id = stock_lots.id))
  );
DELETE FROM suppliers
WHERE id LIKE 'demo_s%'
  AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = suppliers.id)
  AND NOT EXISTS (SELECT 1 FROM goods_receipts WHERE supplier_id = suppliers.id)
  AND NOT EXISTS (SELECT 1 FROM supplier_payments WHERE supplier_id = suppliers.id);
DELETE FROM customers
WHERE id LIKE 'demo_cu%'
  AND NOT EXISTS (SELECT 1 FROM sales WHERE customer_id = customers.id);
UPDATE categories SET parent_id=NULL WHERE parent_id LIKE 'demo_c%';
DELETE FROM categories WHERE id LIKE 'demo_c%';
DELETE FROM brands WHERE id LIKE 'demo_b%';
