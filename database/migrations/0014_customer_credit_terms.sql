ALTER TABLE customers
    ADD COLUMN credit_days INTEGER NOT NULL DEFAULT 30 CHECK (credit_days BETWEEN 0 AND 3650);

ALTER TABLE sales
    ADD COLUMN credit_due_date TEXT;

UPDATE sales
SET credit_due_date = date(sale_date, '+30 days')
WHERE customer_id IS NOT NULL
  AND status IN ('completed', 'partially_refunded')
  AND total > COALESCE(
      (SELECT SUM(amount_main) FROM sale_payments WHERE sale_id = sales.id),
      0
  );
