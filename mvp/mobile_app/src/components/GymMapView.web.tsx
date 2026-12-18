/** Интерактивная веб-карта OpenStreetMap + Leaflet для Expo Web (Web-версия GymMapView). */

import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { createMoscowOfflineLayer } from "../utils/leafletOfflineLayer";
import { GymMapFooter, GymMapOverlayControls } from "./GymMapFooter";
import {
  buildGymPopupHtml,
  type GymMapViewProps,
  serializeGymForMap,
} from "./GymMapView.types";

function ensureLeafletWebAssets(): void {
  if (typeof document === "undefined") return;

  if (!document.getElementById("fitagg-leaflet-mob-styles")) {
    const style = document.createElement("style");
    style.id = "fitagg-leaflet-mob-styles";
    style.textContent = `
      .fitagg-leaflet-mob-dark .leaflet-tile-pane {
        filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%);
      }
      .fitagg-leaflet-mob-dark .leaflet-popup-content-wrapper,
      .fitagg-leaflet-mob-dark .leaflet-popup-tip {
        background: #1C1A18;
        color: #F7F5F2;
        border: 1px solid #2E2A26;
      }
      .fitagg-mob-pin-wrap {
        background: transparent;
        border: none;
      }
      .fitagg-mob-pin {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 999px;
        background: #FFFFFF;
        color: #1C1A18;
        font-weight: 700;
        font-size: 11px;
        white-space: nowrap;
        border: 1px solid #E6E2DC;
        box-shadow: 0 3px 10px rgba(28, 26, 24, 0.16);
        cursor: pointer;
        font-family: 'Manrope', system-ui, -apple-system, sans-serif;
        transition: transform 0.14s ease, box-shadow 0.14s ease;
      }
      .fitagg-mob-pin-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
      }
      .fitagg-mob-pin.is-selected {
        background: #1C1A18;
        color: #FFFFFF;
        border: 2px solid #FFFFFF;
        transform: scale(1.1);
        box-shadow: 0 5px 14px rgba(28, 26, 24, 0.32);
      }
      .fitagg-mob-user {
        width: 15px;
        height: 15px;
        border-radius: 999px;
        background: #D95B38;
        border: 3px solid #FFFFFF;
        box-shadow: 0 0 0 6px rgba(217, 91, 56, 0.24);
      }
      .fitagg-popup-btn {
        margin-top: 8px;
        width: 100%;
        border: none;
        border-radius: 999px;
        padding: 7px 12px;
        background: #1C1A18;
        color: #FFFFFF;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .fitagg-popup-btn:hover {
        opacity: 0.92;
      }
    `;
    document.head.appendChild(style);
  }
}

export function GymMapView({
  gyms,
  userLat,
  userLon,
  radiusKm,
  theme,
  onSelectGym,
  showUserLocation = true,
  showRadiusCircle = true,
  showOpenButton = true,
  showAllCityButton = false,
  onShowAllCity,
  onPickUserLocation,
  favoriteIds, onFavorite,
  height = 350,
}: GymMapViewProps) {
  const [focusedGymId, setFocusedGymId] = useState<string | null>(gyms[0]?.gym_id ?? null);
  const [offlineActive, setOfflineActive] = useState(false);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectGym);
  const onPickLocationRef = useRef(onPickUserLocation);
  const gymsRef = useRef(gyms);
  const lastViewportKeyRef = useRef<string>("");

  onSelectRef.current = onSelectGym;
  onPickLocationRef.current = onPickUserLocation;
  gymsRef.current = gyms;

  useEffect(() => {
    if (!gyms.some((g) => g.gym_id === focusedGymId)) {
      setFocusedGymId(gyms[0]?.gym_id ?? null);
    }
  }, [gyms, focusedGymId]);

  const focusedGym = gyms.find((g) => g.gym_id === focusedGymId) ?? gyms[0] ?? null;

  const serializedGyms = useMemo(() => gyms.map(serializeGymForMap), [gyms]);

  useEffect(() => {
    const el = mapDivRef.current;
    if (!el) return;

    ensureLeafletWebAssets();

    const map = L.map(el, {
      center: [userLat, userLon],
      zoom: 12,
      zoomControl: true,
    });

    map.attributionControl.setPrefix(false);
    const osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
      maxZoom: 19,
    });
    const offlineLayer = createMoscowOfflineLayer(theme.mode === "dark");
    let switchedOffline = false;
    let errCount = 0;
    osmLayer.on("tileerror", () => {
      errCount += 1;
      if (!switchedOffline && errCount >= 2) {
        switchedOffline = true;
        if (map.hasLayer(osmLayer)) map.removeLayer(osmLayer);
        offlineLayer.addTo(map);
        setOfflineActive(true);
      }
    });
    osmLayer.addTo(map);

    const handleMapClick = (ev: L.LeafletMouseEvent) => {
      if (onPickLocationRef.current) {
        onPickLocationRef.current(
          Number(ev.latlng.lat.toFixed(4)),
          Number(ev.latlng.lng.toFixed(4)),
        );
      }
    };
    map.on("click", handleMapClick);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const handlePopupOpen = (ev: L.PopupEvent) => {
      const popupEl = ev.popup.getElement();
      if (!popupEl) return;
      const btn = popupEl.querySelector<HTMLButtonElement>("[data-open-gym]");
      if (!btn) return;
      btn.onclick = () => {
        const gid = btn.getAttribute("data-open-gym");
        if (!gid) return;
        const match = gymsRef.current.find((g) => g.gym_id === gid);
        if (match) {
          onSelectRef.current(match.gym_id, match.name);
        }
      };
    };

    map.on("popupopen", handlePopupOpen);

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      clearTimeout(timer);
      map.off("popupopen", handlePopupOpen);
      map.off("click", handleMapClick);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      lastViewportKeyRef.current = "";
    };
  }, []);

  useEffect(() => {
    const el = mapDivRef.current;
    if (!el) return;
    el.classList.toggle("fitagg-leaflet-mob-dark", theme.mode === "dark");
  }, [theme.mode]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    if (showRadiusCircle) {
      L.circle([userLat, userLon], {
        radius: radiusKm * 1000,
        color: theme.accent,
        weight: 1.5,
        dashArray: "6 4",
        fillColor: theme.accent,
        fillOpacity: 0.06,
      }).addTo(group);
    }

    if (showUserLocation) {
      boundsPoints.push([userLat, userLon]);
      L.marker([userLat, userLon], {
        icon: L.divIcon({
          className: "fitagg-mob-pin-wrap",
          html: `<div class="fitagg-mob-user"></div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
        zIndexOffset: 200,
      })
        .bindTooltip("Ваша точка поиска")
        .addTo(group);
    }

    const activeId = focusedGym?.gym_id ?? null;

    for (const item of serializedGyms) {
      boundsPoints.push([item.lat, item.lon]);
      const isSelected = item.gym_id === activeId;
      const dotColor = isSelected ? "#DDF49C" : item.pinColor;
      const html = `<div class="fitagg-mob-pin${isSelected ? " is-selected" : ""}"><span class="fitagg-mob-pin-dot" style="background:${dotColor}"></span><span>${item.priceLabel}</span></div>`;

      const marker = L.marker([item.lat, item.lon], {
        icon: L.divIcon({
          className: "fitagg-mob-pin-wrap",
          html,
          iconSize: [86, 28],
          iconAnchor: [43, 14],
        }),
        zIndexOffset: isSelected ? 900 : 300,
      });

      if (!showUserLocation) marker.bindPopup(buildGymPopupHtml(item, showOpenButton), { closeButton: true });
      marker.on("click", () => {
        setFocusedGymId(item.gym_id);
      });
      marker.addTo(group);
    }

    const viewportKey = `${userLat.toFixed(4)}:${userLon.toFixed(4)}:${radiusKm}:${showUserLocation}:${showRadiusCircle}:${serializedGyms
      .map((g) => g.gym_id)
      .join(",")}`;

    if (lastViewportKeyRef.current !== viewportKey) {
      lastViewportKeyRef.current = viewportKey;
      map.invalidateSize({ pan: false });
      if (boundsPoints.length > 1) {
        map.fitBounds(L.latLngBounds(boundsPoints), {
          padding: [48, 54],
          animate: false,
          maxZoom: 14,
        });
      } else if (boundsPoints.length === 1 && boundsPoints[0]) {
        map.setView(boundsPoints[0], gyms.length === 1 ? 15 : 12);
      } else {
        map.setView([userLat, userLon], 12);
      }
    }

    // Смещаем подписи, а не географические координаты соседних клубов.
    const placeLabels = () => {
      const occupied: L.Point[] = [];
      const { x: width, y: height } = map.getSize();
      if (showUserLocation) occupied.push(map.latLngToContainerPoint([userLat, userLon]));
      group.eachLayer(layer => {
        if (!(layer instanceof L.Marker)) return;
        const element = layer.getElement();
        if (!element?.querySelector(".fitagg-mob-pin")) return;
        const point = map.latLngToContainerPoint(layer.getLatLng());
        let offset = 0;
        for (const dy of [0, -36, 36, -72, 72, -108, 108, -144, 144]) {
          const y = point.y + dy;
          if (y < 22 || y > height - 24 || (y < 60 && point.x > width - 200)) continue;
          if (!occupied.some(p => Math.abs(point.x - p.x) < 88 && Math.abs(y - p.y) < 34)) {
            offset = dy;
            break;
          }
        }
        occupied.push(L.point(point.x, point.y + offset));
        element.style.marginTop = (offset - 14) + "px";
        element.querySelector(".pin-line")?.remove();
        if (offset) {
          const line = document.createElement("span");
          line.className = "pin-line";
          line.style.cssText = "position:absolute;left:42px;width:2px;background:#88473399;pointer-events:none";
          line.style.top = (14 - Math.max(offset, 0)) + "px";
          line.style.height = Math.abs(offset) + "px";
          element.prepend(line);
        }
      });
    };
    placeLabels();
    map.on("moveend resize", placeLabels);
    return () => { map.off("moveend resize", placeLabels); };
  }, [
    serializedGyms,
    gyms.length,
    focusedGym?.gym_id,
    userLat,
    userLon,
    radiusKm,
    theme.mode,
    theme.accent,
    showUserLocation,
    showRadiusCircle,
    showOpenButton,
  ]);

  return (
    <View style={[styles.container, { borderColor: theme.border, backgroundColor: theme.card }]}>
      <View style={[styles.mapWrap, { height, backgroundColor: theme.mode === "dark" ? "#1C1A18" : "#EFEBE4" }]}>
        <div
          ref={mapDivRef}
          style={{ width: "100%", height: "100%", position: "relative" }}
        />
        <GymMapOverlayControls
          gymsCount={gyms.length}
          theme={theme}
          showAllCityButton={showAllCityButton}
          onShowAllCity={onShowAllCity}
        />
        {offlineActive && (
          <View
            style={{
              position: "absolute",
              bottom: 10,
              left: 10,
              backgroundColor: "rgba(28, 26, 24, 0.85)",
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
            }}
          >
            <Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "700" }}>
              Автономная схема
            </Text>
          </View>
        )}
      </View>

      <GymMapFooter
        favoriteIds={favoriteIds}
        onFavorite={onFavorite}
        focusedGym={focusedGym}
        radiusKm={radiusKm}
        theme={theme}
        showOpenButton={showOpenButton}
        onSelectGym={onSelectGym}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 12,
  },
  mapWrap: {
    position: "relative",
    width: "100%",
    overflow: "hidden",
  },
});
