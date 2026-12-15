import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from "react-leaflet";
import { usePalette } from "../charts";
import { CITY_CENTRE } from "../schedule/MapPicker";

export interface Cell {
  lat: number;
  lng: number;
  count: number;
}

function FitCells({ cells }: { cells: Cell[] }) {
  const map = useMap();
  useEffect(() => {
    if (cells.length)
      map.fitBounds(
        cells.map((c) => [c.lat, c.lng] as [number, number]),
        { padding: [24, 24], maxZoom: 14 },
      );
  }, [map, cells]);
  return null;
}

/** Pickup density: one circle per ~400 m cell, coloured on a one-hue ramp (light = few, dark = many). */
export default function DensityMap({ cells, max }: { cells: Cell[]; max: number }) {
  const p = usePalette();
  const step = (count: number) =>
    p.seq[Math.min(p.seq.length - 1, Math.floor((count / Math.max(1, max)) * (p.seq.length - 1) + 0.0001))];
  return (
    <MapContainer
      center={[CITY_CENTRE.lat, CITY_CENTRE.lng]}
      zoom={11}
      className="h-full w-full"
      scrollWheelZoom={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitCells cells={cells} />
      {cells.map((c) => (
        <CircleMarker
          key={`${c.lat},${c.lng}`}
          center={[c.lat, c.lng]}
          radius={6 + 8 * Math.sqrt(c.count / Math.max(1, max))}
          pathOptions={{ color: p.surface, weight: 1, fillColor: step(c.count), fillOpacity: 0.85 }}
        >
          <Tooltip>
            {c.count} pickup{c.count === 1 ? "" : "s"}
          </Tooltip>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}

/** The ramp's legend: few -> many. */
export function DensityLegend({ max }: { max: number }) {
  const p = usePalette();
  return (
    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
      <span>1</span>
      <span className="flex h-2.5 w-32 overflow-hidden rounded-sm" aria-hidden>
        {p.seq.map((c) => (
          <span key={c} className="flex-1" style={{ background: c }} />
        ))}
      </span>
      <span>{max} pickups per cell</span>
    </div>
  );
}
