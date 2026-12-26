export interface Coordinates {
  latitude: number;
  longitude: number;
}

// Geolocation helpers will be implemented here.
export function formatCoordinates(coords: Coordinates): string {
  return `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`;
}
