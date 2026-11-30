/** The photos at the place last tapped on the map, for the screen that shows them. */
let ids: string[] = [];

export function setPlacePhotos(next: string[]): void {
  ids = next;
}

export function getPlacePhotos(): string[] {
  return ids;
}
