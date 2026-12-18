/** Интерактивная карта OpenStreetMap + Leaflet для веб-панели (обзор всех залов и выбор координат). */

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GymListItemDto } from "@contracts/api";
import { formatRub, getOccupancyBadge, GYM_STATUS_META } from "../utils/format";
import { createMoscowOfflineLayer } from "../utils/leafletOfflineLayer";

interface LeafletGymsMapProps {
  mode: "overview" | "picker";
  gyms?: readonly GymListItemDto[];
  selectedGymId?: string | null;
  onSelectGym?: (gymId: string) => void;
  pickerLat?: number;
  pickerLon?: number;
  onPickCoordinates?: (lat: number, lon: number) => void;
  height?: number;
  themeMode?: "light" | "dark";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function LeafletGymsMap({
  mode,
  gyms = [],
  selectedGymId = null,
  onSelectGym,
  pickerLat = 55.7558,
  pickerLon = 37.6173,
  onPickCoordinates,
  height = 560,
  themeMode = "light",
}: LeafletGymsMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markersByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const didFitInitialBoundsRef = useRef(false);

  const onSelectGymRef = useRef(onSelectGym);
  onSelectGymRef.current = onSelectGym;
  const onPickRef = useRef(onPickCoordinates);
  onPickRef.current = onPickCoordinates;
  const [offlineActive, setOfflineActive] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      mode === "picker" ? [pickerLat, pickerLon] : [55.7558, 37.628];
    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: mode === "picker" ? 14 : 12,
      zoomControl: true,
    });

    map.attributionControl.setPrefix(false);
    const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
      maxZoom: 19,
    });
    const offlineLayer = createMoscowOfflineLayer(themeMode === "dark");
    let switchedOffline = false;
    let errorCount = 0;

    osmLayer.on("tileerror", () => {
      errorCount += 1;
      if (!switchedOffline && errorCount >= 2) {
        switchedOffline = true;
        if (map.hasLayer(osmLayer)) map.removeLayer(osmLayer);
        offlineLayer.addTo(map);
        setOfflineActive(true);
      }
    });
    osmLayer.addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    if (mode === "picker") {
      map.on("click", (ev: L.LeafletMouseEvent) => {
        const lat = Number(ev.latlng.lat.toFixed(4));
        const lon = Number(ev.latlng.lng.toFixed(4));
        onPickRef.current?.(lat, lon);
      });
    }

    // Небольшой invalidateSize после монтирования, чтобы тайлы корректно заполнили контейнер Ant Design
    const t = window.setTimeout(() => map.invalidateSize(), 80);

    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      markersByIdRef.current.clear();
      didFitInitialBoundsRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markersByIdRef.current.clear();

    if (mode === "picker") {
      const icon = L.divIcon({
        className: "fitagg-leaflet-pin-wrap",
        html: `<div style="width:24px;height:24px;border-radius:50%;background:#D95B38;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(28,26,24,0.38);"></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([pickerLat, pickerLon], { icon })
        .bindTooltip(`Координаты: ${pickerLat.toFixed(4)}, ${pickerLon.toFixed(4)}`, { direction: "top" })
        .addTo(group);
      map.panTo([pickerLat, pickerLon]);
      return;
    }

    const bounds: L.LatLngTuple[] = [];

    for (const gym of gyms) {
      const isSelected = gym.gym_id === selectedGymId;
      const occ = getOccupancyBadge(gym.occupancy.index);
      const statusMeta = GYM_STATUS_META[gym.status];
      const dotColor = isSelected ? "#DDF49C" : gym.status === "published" ? occ.color : "#7A756E";
      const badgeLabel =
        gym.status === "published"
          ? `${gym.occupancy.index ?? "—"}/10`
          : statusMeta.label;

      const icon = L.divIcon({
        className: "fitagg-leaflet-pin-wrap",
        html: `<div class="fitagg-map-pin ${isSelected ? "is-selected" : ""}">
          <span class="fitagg-map-pin-dot" style="background:${dotColor};"></span>
          <span>${escapeHtml(gym.name.split(" ")[0] ?? "Зал")} · ${escapeHtml(badgeLabel)}</span>
        </div>`,
        iconSize: [148, 30],
        iconAnchor: [74, 15],
      });

      const minPriceText = gym.min_price_kop !== null ? formatRub(gym.min_price_kop) : "—";
      const popupHtml = `
        <div style="min-width:220px;font-family:inherit;line-height:1.45;">
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${escapeHtml(gym.name)}</div>
          <div style="font-size:12px;color:#475569;margin-bottom:6px;">${escapeHtml(gym.address)}</div>
          <div style="font-size:12px;">
            <b>Партнёр:</b> ${escapeHtml(gym.partner_name)}<br/>
            <b>Статус:</b> ${escapeHtml(statusMeta.label)}<br/>
            <b>Загруженность:</b> ${gym.occupancy.index ?? "—"}/10 (${gym.occupancy.visitors ?? 0}/${gym.capacity} чел.)<br/>
            <b>Рейтинг:</b> ★ ${gym.rating > 0 ? gym.rating.toFixed(1) : "Новый"} (${gym.reviews_count})<br/>
            <b>Тарифы от:</b> ${escapeHtml(minPriceText)}
          </div>
        </div>
      `;

      const marker = L.marker([gym.lat, gym.lon], { icon })
        .bindPopup(popupHtml)
        .addTo(group);

      marker.on("click", () => {
        onSelectGymRef.current?.(gym.gym_id);
      });

      markersByIdRef.current.set(gym.gym_id, marker);
      bounds.push([gym.lat, gym.lon]);
    }

    if (bounds.length > 0 && !didFitInitialBoundsRef.current) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
      didFitInitialBoundsRef.current = true;
    }
  }, [mode, gyms, selectedGymId, pickerLat, pickerLon]);

  useEffect(() => {
    if (mode !== "overview" || !selectedGymId || !mapRef.current) return;
    const gym = gyms.find((g) => g.gym_id === selectedGymId);
    const marker = markersByIdRef.current.get(selectedGymId);
    if (gym) {
      mapRef.current.flyTo([gym.lat, gym.lon], Math.max(mapRef.current.getZoom(), 13), {
        duration: 0.45,
      });
    }
    if (marker) {
      marker.openPopup();
    }
  }, [mode, selectedGymId, gyms]);

  return (
    <div style={{ position: "relative" }}>
      <div
        ref={containerRef}
        className={themeMode === "dark" ? "fitagg-leaflet-dark" : ""}
        style={{
          width: "100%",
          height,
          borderRadius: 14,
          overflow: "hidden",
          border: "1px solid rgba(148,163,184,0.3)",
        }}
      />
      {offlineActive && (
        <div
          style={{
            position: "absolute",
            top: 10,
            right: 10,
            zIndex: 800,
            background: "rgba(28, 26, 24, 0.86)",
            color: "#F7F5F2",
            fontSize: 11,
            fontWeight: 600,
            padding: "4px 10px",
            borderRadius: 999,
          }}
        >
          Автономная векторная схема Москвы
        </div>
      )}
    </div>
  );
}
