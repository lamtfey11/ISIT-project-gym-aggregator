/** Нативная карта OpenStreetMap + Leaflet через WebView для Android / iOS. */

import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { GymMapFooter, GymMapOverlayControls } from "./GymMapFooter";
import {
  buildGymPopupHtml,
  type GymMapViewProps,
  serializeGymForMap,
} from "./GymMapView.types";

interface BridgePayload {
  type?: string;
  gymId?: string;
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
  favoriteIds, onFavorite,
  height = 350,
}: GymMapViewProps) {
  const [focusedGymId, setFocusedGymId] = useState<string | null>(gyms[0]?.gym_id ?? null);
  const webViewRef = useRef<WebView<object> | null>(null);

  useEffect(() => {
    if (!gyms.some((g) => g.gym_id === focusedGymId)) {
      setFocusedGymId(gyms[0]?.gym_id ?? null);
    }
  }, [gyms, focusedGymId]);

  const focusedGym = gyms.find((g) => g.gym_id === focusedGymId) ?? gyms[0] ?? null;

  const serializedGyms = useMemo(() => gyms.map(serializeGymForMap), [gyms]);

  const mapHtml = useMemo(() => {
    const isDark = theme.mode === "dark";
    const markersJson = JSON.stringify(
      serializedGyms.map((g) => ({
        ...g,
        popupHtml: buildGymPopupHtml(g, showOpenButton),
      }))
    ).replace(/<\//g, "<\\/");

    return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: ${isDark ? "#0B1324" : "#E2EEF4"}; }
    ${isDark ? `
      .leaflet-tile-pane { filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%); }
      .leaflet-popup-content-wrapper, .leaflet-popup-tip { background: #1C1A18; color: #F7F5F2; border: 1px solid #2E2A26; }
    ` : ""}
    .fitagg-mob-pin-wrap { background: transparent; border: none; }
    .fitagg-mob-pin {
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
      box-shadow: 0 3px 10px rgba(28, 26, 24, 0.18);
      font-family: system-ui, -apple-system, sans-serif;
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
      box-shadow: 0 5px 14px rgba(28, 26, 24, 0.34);
    }
    .fitagg-mob-user {
      width: 15px;
      height: 15px;
      border-radius: 999px;
      background: #D95B38;
      border: 3px solid #fff;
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
    }
    .fitagg-fallback {
      display: flex;
      height: 100%;
      align-items: center;
      justify-content: center;
      padding: 16px;
      text-align: center;
      color: ${isDark ? "#94A3B8" : "#475569"};
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function() {
      var mapEl = document.getElementById("map");
      if (typeof L === "undefined") {
        mapEl.innerHTML = '<div class="fitagg-fallback">Для загрузки тайлов OpenStreetMap требуется доступ к сети. Список залов доступен ниже.</div>';
        return;
      }

      var gyms = ${markersJson};
      var userLat = ${userLat};
      var userLon = ${userLon};
      var radiusKm = ${radiusKm};
      var accent = ${JSON.stringify(theme.accent)};
      var showUser = ${showUserLocation ? "true" : "false"};
      var showCircle = ${showRadiusCircle ? "true" : "false"};

      var map = L.map("map", { center: [userLat, userLon], zoom: 12 });
      map.attributionControl.setPrefix(false);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
        maxZoom: 19
      }).addTo(map);

      var bounds = [];

      if (showCircle) {
        L.circle([userLat, userLon], {
          radius: radiusKm * 1000,
          color: accent,
          weight: 1.5,
          dashArray: "6 4",
          fillColor: accent,
          fillOpacity: 0.06
        }).addTo(map);
      }

      if (showUser) {
        bounds.push([userLat, userLon]);
        L.marker([userLat, userLon], {
          icon: L.divIcon({
            className: "fitagg-mob-pin-wrap",
            html: '<div class="fitagg-mob-user"></div>',
            iconSize: [22, 22],
            iconAnchor: [11, 11]
          }),
          zIndexOffset: 200
        }).addTo(map);
      }

      window.__markers = {};
      window.__gymsById = {};

      gyms.forEach(function(item) {
        window.__gymsById[item.gym_id] = item;
        bounds.push([item.lat, item.lon]);
        var marker = L.marker([item.lat, item.lon], {
          icon: L.divIcon({
            className: "fitagg-mob-pin-wrap",
            html: '<div id="pin-' + item.gym_id + '" class="fitagg-mob-pin"><span id="dot-' + item.gym_id + '" class="fitagg-mob-pin-dot" style="background:' + item.pinColor + '"></span><span>' + item.priceLabel + '</span></div>',
            iconSize: [86, 28],
            iconAnchor: [43, 14]
          }),
          zIndexOffset: 300
        });
        marker.bindPopup(item.popupHtml, { closeButton: true });
        marker.on("click", function() {
          window.__highlightPin(item.gym_id);
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: "select", gymId: item.gym_id }));
          }
        });
        marker.addTo(map);
        window.__markers[item.gym_id] = marker;
      });

      map.on("popupopen", function(ev) {
        var el = ev.popup.getElement();
        if (!el) return;
        var btn = el.querySelector("[data-open-gym]");
        if (!btn) return;
        btn.onclick = function() {
          var gid = btn.getAttribute("data-open-gym");
          if (gid && window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: "open", gymId: gid }));
          }
        };
      });

      window.__highlightPin = function(selectedId) {
        Object.keys(window.__gymsById).forEach(function(id) {
          var node = document.getElementById("pin-" + id);
          var dot = document.getElementById("dot-" + id);
          if (!node) return;
          var item = window.__gymsById[id];
          if (id === selectedId) {
            node.classList.add("is-selected");
            if (dot) dot.style.background = "#DDF49C";
          } else {
            node.classList.remove("is-selected");
            if (dot) dot.style.background = item.pinColor;
          }
        });
      };

      if (bounds.length > 1) {
        map.fitBounds(L.latLngBounds(bounds), { padding: [48, 54], maxZoom: 14 });
      } else if (bounds.length === 1) {
        map.setView(bounds[0], gyms.length === 1 ? 15 : 12);
      }
      function spreadLabels() {
        var used = showUser ? [map.latLngToContainerPoint([userLat,userLon])] : [];
        gyms.forEach(function(item) {
          var marker = window.__markers[item.gym_id];
          var point = map.latLngToContainerPoint(marker.getLatLng());
          var offset = [0,-36,36,-72,72,-108,108,-144,144].find(function(dy) {
            var y = point.y + dy;
            return y >= 24 && y < map.getSize().y - 24 &&
              !used.some(function(p) {return Math.abs(point.x-p.x)<88 && Math.abs(y-p.y)<34;});
          }) || 0;
          marker.getElement().style.marginTop = (offset-14)+'px';
          used.push({x:point.x,y:point.y+offset});
        });
      }
      spreadLabels();
      map.on("moveend resize", spreadLabels);
      if (gyms.length > 0) {
        window.__highlightPin(gyms[0].gym_id);
      }
    })();
  </script>
</body>
</html>`;
  }, [serializedGyms, userLat, userLon, radiusKm, theme.mode, theme.accent, showUserLocation, showRadiusCircle, showOpenButton]);

  useEffect(() => {
    if (!focusedGymId || !webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `if (window.__highlightPin) { window.__highlightPin(${JSON.stringify(focusedGymId)}); } true;`
    );
  }, [focusedGymId]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as BridgePayload;
      if (!data.gymId) return;
      if (data.type === "select") {
        setFocusedGymId(data.gymId);
      } else if (data.type === "open") {
        const match = gyms.find((g) => g.gym_id === data.gymId);
        if (match) {
          onSelectGym(match.gym_id, match.name);
        }
      }
    } catch {
      // Игнорируем некорректные сообщения из WebView
    }
  };

  return (
    <View style={[styles.container, { borderColor: theme.border, backgroundColor: theme.card }]}>
      <View style={[styles.mapWrap, { height }]}>
        <WebView<object>
          ref={webViewRef}
          originWhitelist={["*"]}
          source={{ html: mapHtml }}
          onMessage={handleMessage}
          javaScriptEnabled
          domStorageEnabled
          nestedScrollEnabled
          style={{ flex: 1, backgroundColor: "transparent" }}
        />
        <GymMapOverlayControls
          gymsCount={gyms.length}
          theme={theme}
          showAllCityButton={showAllCityButton}
          onShowAllCity={onShowAllCity}
        />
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
