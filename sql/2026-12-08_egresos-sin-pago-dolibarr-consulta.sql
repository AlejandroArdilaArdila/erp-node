-- SOLO LECTURA. Egresos a proveedores validados que pagan facturas o notas crédito y no tienen
-- pagos de Dolibarr (paiementfourn) registrados en integros_paiement_rel.
-- Son, sobre todo, los egresos creados en erp-node antes de da079db (2026-12-08 21:00 UTC), que no
-- creaban el paiementfourn. Sirve para decidir si se completan.
-- Una fila por factura: egreso, proveedor, factura, valor pagado con el egreso y lo que Dolibarr
-- ya tiene pagado de esa factura por otros pagos.

SELECT e.rowid AS id_egreso,
       e.ref AS egreso,
       DATE(e.fecha_recibido) AS fecha_egreso,
       e.date_creation AS creado,
       u.login AS creado_por,
       s.nom AS proveedor,
       f.rowid AS id_factura,
       f.ref AS factura,
       CASE f.type WHEN 2 THEN 'nota crédito' ELSE 'factura' END AS tipo,
       CAST(SUM(d.amount) AS DECIMAL(24,2)) AS valor_egreso,
       CAST(f.total_ttc AS DECIMAL(24,2)) AS total_factura,
       CAST(COALESCE((SELECT SUM(pf.amount) FROM llx_paiementfourn_facturefourn pf
                       WHERE pf.fk_facturefourn = f.rowid), 0) AS DECIMAL(24,2)) AS pagado_en_dolibarr,
       f.paye AS pagada_en_dolibarr
  FROM llx_integros_comprobantes_egresos e
  JOIN llx_integros_comprobantes_egresos_detail d ON d.fk_egreso = e.rowid AND d.fk_facture > 0
  JOIN llx_facture_fourn f ON f.rowid = d.fk_facture
  LEFT JOIN llx_societe s ON s.rowid = e.fk_soc
  LEFT JOIN llx_user u ON u.rowid = e.fk_user_creat
 WHERE e.estado = 10
   AND NOT EXISTS (SELECT 1 FROM llx_integros_paiement_rel r
                    WHERE r.fk_documento = e.rowid AND r.tipo_documento = 1)
 GROUP BY e.rowid, f.rowid
 ORDER BY e.date_creation, e.rowid, f.rowid;
