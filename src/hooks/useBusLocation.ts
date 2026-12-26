import { useState } from 'react';
import type { BusLocation } from '../types';

// Realtime bus location subscription will be implemented here.
export function useBusLocation(routeId?: string) {
  const [location] = useState<BusLocation | null>(null);
  const [loading] = useState(false);

  return { routeId, location, loading };
}
