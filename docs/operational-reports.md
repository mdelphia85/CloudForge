# Operational reports

Administrators and operators can open **Operational reports** from **Operations**.
Choose an example, or enter a supported question and select **Run report**.
The report shows counts from the current organization, when CloudForge
generated them, and where to review the underlying records.

| Question | Data |
| --- | --- |
| Show maintenance work orders by status | Count of maintenance work orders in each current status. |
| How many maintenance work orders are overdue? | Count by status of work orders past their due time. Completed, verified, closed, and cancelled work orders are excluded. |
| Show field service work orders by status | Count of Field Service work orders in each current status. |
| Show purchase orders by status | Count of purchase orders in each current status. |
| Show production orders by status | Count of production orders in each current status. |
| How many inventory items are at or below their reorder point? | Count of active inventory items at or below the reorder point, using total on-hand quantity across bins. |

Each report requires the corresponding module entitlement. CloudForge answers
these supported questions using its own database, including on disconnected
installations. It records which report was accessed. The question text stays
out of the audit entry.

Use an example if CloudForge cannot match the question. If a report times
out, retry shortly. For record-level details, use the linked source workspace.
