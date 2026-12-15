import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet";

export interface LatLng {
  lat: number;
  lng: number;
}

/** New Delhi; the map opens here until the household places a pin. */
export const CITY_CENTRE: LatLng = { lat: 28.6315, lng: 77.2167 };

function ClickToPlace({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

function FollowPin({ pin }: { pin: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (pin) map.panTo([pin.lat, pin.lng]);
  }, [map, pin]);
  return null;
}

/** OpenStreetMap with a click-to-place pin for the pickup location. */
export default function MapPicker({ value, onChange }: { value: LatLng | null; onChange: (p: LatLng) => void }) {
  const centre = value ?? CITY_CENTRE;
  return (
    <MapContainer
      center={[centre.lat, centre.lng]}
      zoom={value ? 16 : 12}
      className="h-64 w-full rounded-xl"
      scrollWheelZoom={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClickToPlace onPick={onChange} />
      <FollowPin pin={value} />
      {value && (
        <CircleMarker
          center={[value.lat, value.lng]}
          radius={10}
          pathOptions={{ color: "#16a34a", fillOpacity: 0.6 }}
        />
      )}
    </MapContainer>
  );
}
