import { useNavigate } from 'react-router';
import { TableGrid } from './TableGrid';

/** /pos/tables: tap a free table to start a dine-in order, an occupied one to open its order. */
export function TablesPage() {
  const navigate = useNavigate();
  return (
    <div className="h-full p-4">
      <TableGrid
        onFree={(tb) => void navigate(`/pos?table=${tb.id}`)}
        onOccupied={(occ) => void navigate(`/pos/order/${occ.orderId}`)}
      />
    </div>
  );
}
