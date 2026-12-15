import L from "leaflet";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { Hub } from "../../lib/hubs";
import { CATEGORY_LABEL } from "../../lib/waste";

const dot = (open: boolean, selected: boolean) =>
  L.divIcon({
    className: "",
    html: `<span style="display:block;width:${selected ? 22 : 16}px;height:${selected ? 22 : 16}px;border-radius:9999px;background:${open ? "#16a34a" : "#94a3b8"};border:3px solid ${selected ? "#0f172a" : "#fff"};box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>`,
    iconSize: selected ? [22, 22] : [16, 16],
    iconAnchor: selected ? [11, 11] : [8, 8],
  });

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Hub markers grouped into clusters when zoomed out (leaflet.markercluster, driven imperatively). */
function ClusterLayer({
  hubs,
  selectedId,
  onSelect,
}: {
  hubs: Hub[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const map = useMap();
  useEffect(() => {
    const group = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50 });
    for (const h of hubs) {
      const m = L.marker([h.lat, h.lng], { icon: dot(h.openNow, h.id === selectedId), title: h.name, keyboard: true });
      m.bindTooltip(
        `<strong>${esc(h.name)}</strong><br>${h.openNow ? "Open now" : "Closed"} · ${esc(h.materials.map((c) => CATEGORY_LABEL[c]).join(", "))}`,
      );
      m.on("click", () => onSelect(h.id));
      group.addLayer(m);
    }
    map.addLayer(group);
    return () => {
      map.removeLayer(group);
    };
  }, [map, hubs, selectedId, onSelect]);
  return null;
}

function Fit({ hubs, me }: { hubs: Hub[]; me: { lat: number; lng: number } | null }) {
  const map = useMap();
  const key = hubs.map((h) => h.id).join() + (me ? `${me.lat},${me.lng}` : "");
  useEffect(() => {
    const pts: [number, number][] = hubs.map((h) => [h.lat, h.lng]);
    if (me) pts.push([me.lat, me.lng]);
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

function FlyTo({ hub }: { hub: Hub | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (hub) map.flyTo([hub.lat, hub.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
  }, [map, hub]);
  return null;
}

export default function HubMap({
  hubs,
  me,
  selectedId,
  onSelect,
}: {
  hubs: Hub[];
  me: { lat: number; lng: number } | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <MapContainer center={[28.6315, 77.2167]} zoom={11} className="h-[28rem] w-full rounded-xl" scrollWheelZoom={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClusterLayer hubs={hubs} selectedId={selectedId} onSelect={onSelect} />
      <Fit hubs={hubs} me={me} />
      <FlyTo hub={hubs.find((h) => h.id === selectedId)} />
      {me && (
        <CircleMarker
          center={[me.lat, me.lng]}
          radius={8}
          pathOptions={{ color: "#2563eb", fillColor: "#3b82f6", fillOpacity: 0.9 }}
        >
          <Tooltip>You are here</Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
