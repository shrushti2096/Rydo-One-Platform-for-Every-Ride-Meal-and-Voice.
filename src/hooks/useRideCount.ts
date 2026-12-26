import { useState } from 'react';

// Live ride count tracking will be implemented here.
export function useRideCount(tripId?: string) {
  const [count, setCount] = useState(0);

  return { tripId, count, setCount };
}
