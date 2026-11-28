import { GRID_SCALES, useGridSize } from '../hooks/useGridSize';
import './GridSizeControl.css';

/** − slider + for the photo grid's tile size. Pinch or Ctrl+scroll on the grid does the same. */
export function GridSizeControl() {
  const { level, label, setLevel, zoomIn, zoomOut, canZoomIn, canZoomOut } = useGridSize();

  return (
    <div className="grid-size" role="group" aria-label="Photo size">
      <button
        type="button"
        className="grid-size-step"
        onClick={zoomOut}
        disabled={!canZoomOut}
        aria-label="Smaller photos"
        title="Smaller photos"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="13" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="4" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
        </svg>
      </button>
      <input
        type="range"
        className="grid-size-slider"
        min={0}
        max={GRID_SCALES.length - 1}
        step={1}
        value={level}
        onChange={(event) => setLevel(Number(event.target.value))}
        aria-label="Photo size"
        aria-valuetext={label}
        title={`Photo size: ${label}`}
      />
      <button
        type="button"
        className="grid-size-step"
        onClick={zoomIn}
        disabled={!canZoomIn}
        aria-label="Larger photos"
        title="Larger photos"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2.5" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}
