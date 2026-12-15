import "leaflet/dist/leaflet.css";
import { latLngBounds } from "leaflet";
import { Fragment, useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import { ROUTE_COLORS, type Route } from "../../lib/routes";

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length) map.fitBounds(latLngBounds(points), { padding: [24, 24] });
  }, [map, points]);
  return null;
}

/**
 * Routes as coloured lines with numbered stops. Legs are straight lines between stops:
 * the planner has no road network, so distances use a road factor instead.
 */
export default function RouteMap({ routes, height = "h-96" }: { routes: Route[]; height?: string }) {
  const all = routes.flatMap((r) => r.geometry ?? []);
  return (
    <MapContainer
      center={all[0] ?? [28.6315, 77.2167]}
      zoom={12}
      className={`${height} w-full rounded-xl`}
      scrollWheelZoom={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={all} />
      {routes.map((r, i) => {
        const color = ROUTE_COLORS[i % ROUTE_COLORS.length];
        const depot = r.geometry?.[0];
        return (
          <Fragment key={r.id}>
            {r.geometry && <Polyline positions={r.geometry} pathOptions={{ color, weight: 3, opacity: 0.8 }} />}
            {depot && (
              <CircleMarker
                center={depot}
                radius={9}
                pathOptions={{ color: "#0f172a", fillColor: "#0f172a", fillOpacity: 1 }}
              >
                <Tooltip>Depot · {r.vehicle.code}</Tooltip>
              </CircleMarker>
            )}
            {r.stops.map((s) => (
              <CircleMarker
                key={s.id}
                center={[s.address.lat, s.address.lng]}
                radius={7}
                pathOptions={{ color, fillColor: s.status === "pending" ? "#fff" : color, fillOpacity: 1, weight: 2 }}
              >
                <Tooltip>
                  {r.vehicle.code} #{s.seq} · {s.household} · {s.address.line1}
                </Tooltip>
              </CircleMarker>
            ))}
          </Fragment>
        );
      })}
    </MapContainer>
  );
}
