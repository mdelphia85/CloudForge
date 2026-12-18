SELECT count(*) AS recovered_work_order_materials
  FROM maintenance_work_orders work
  JOIN inventory_reservations held ON (held.organization_id,held.maintenance_work_order_id)=(work.organization_id,work.id)
  JOIN inventory_stock stock ON (stock.organization_id,stock.item_id,stock.location,stock.bin)=(held.organization_id,held.item_id,held.location,held.bin)
  JOIN purchase_requests request ON (request.organization_id,request.maintenance_work_order_id,request.item_id)=(work.organization_id,work.id,held.item_id)
  JOIN purchase_orders po ON (po.organization_id,po.purchase_request_id)=(request.organization_id,request.id)
  JOIN purchase_order_lines line ON (line.organization_id,line.purchase_order_id,line.item_id)=(po.organization_id,po.id,request.item_id)
 WHERE work.title='Recovered inspection' AND held.status='reserved' AND held.quantity=2 AND held.consumed_qty=0
   AND stock.on_hand=7.125 AND request.quantity=3 AND request.status='ordered'
   AND po.po_number='RESTORE-SPARE-PO' AND po.status='ordered' AND line.ordered_qty=3 AND line.unit_price=2.1250;
