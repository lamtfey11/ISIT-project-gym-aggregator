/**
 * Автономная векторная Canvas-подложка Москвы для Leaflet (WGS-84 / Web Mercator).
 * Автоматически активируется при событии tileerror (отсутствие сети на защите)
 * или при ручном переключении в автономный режим, сохраняя точную привязку координат.
 */

import L from "leaflet";

type LatLon = readonly [number, number];

const MOSCOW_RIVER: readonly LatLon[] = [
  [55.815, 37.43],
  [55.775, 37.475],
  [55.752, 37.54],
  [55.735, 37.565],
  [55.716, 37.552],
  [55.724, 37.59],
  [55.747, 37.618],
  [55.744, 37.652],
  [55.726, 37.675],
  [55.695, 37.69],
  [55.665, 37.73],
];

const YAUZA_RIVER: readonly LatLon[] = [
  [55.75, 37.643],
  [55.764, 37.672],
  [55.78, 37.688],
  [55.805, 37.695],
];

const GARDEN_RING: readonly LatLon[] = [
  [55.7735, 37.619],
  [55.773, 37.648],
  [55.758, 37.658],
  [55.737, 37.652],
  [55.729, 37.624],
  [55.735, 37.595],
  [55.754, 37.583],
  [55.77, 37.596],
  [55.7735, 37.619],
];

const TTK_RING: readonly LatLon[] = [
  [55.794, 37.588],
  [55.793, 37.638],
  [55.776, 37.684],
  [55.746, 37.688],
  [55.71, 37.652],
  [55.706, 37.592],
  [55.726, 37.542],
  [55.766, 37.535],
  [55.794, 37.588],
];

const RADIAL_ROADS: readonly (readonly LatLon[])[] = [
  [[55.7558, 37.6173], [55.805, 37.51]],
  [[55.7558, 37.6173], [55.825, 37.64]],
  [[55.7558, 37.6173], [55.795, 37.73]],
  [[55.7558, 37.6173], [55.74, 37.76]],
  [[55.7558, 37.6173], [55.69, 37.62]],
  [[55.7558, 37.6173], [55.70, 37.53]],
];

const LANDMARKS: readonly { name: string; lat: number; lon: number; accent?: boolean }[] = [
  { name: "Кремль", lat: 55.752, lon: 37.6175 },
  { name: "МГТУ СТАНКИН", lat: 55.7897, lon: 37.5944, accent: true },
  { name: "м. Бауманская", lat: 55.7724, lon: 37.6791 },
  { name: "м. Тверская", lat: 55.7653, lon: 37.6048 },
  { name: "м. Таганская", lat: 55.7416, lon: 37.6648 },
  { name: "м. Сокольники", lat: 55.7892, lon: 37.6798 },
  { name: "Лужники", lat: 55.7158, lon: 37.5537 },
];

function projectToTilePx(
  lat: number,
  lon: number,
  tileX: number,
  tileY: number,
  zoom: number,
  tileSize: number,
): [number, number] {
  const n = Math.pow(2, zoom);
  const worldX = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const worldY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [(worldX - tileX) * tileSize, (worldY - tileY) * tileSize];
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  pts: readonly LatLon[],
  tileX: number,
  tileY: number,
  zoom: number,
  tileSize: number,
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  pts.forEach(([lat, lon], idx) => {
    const [px, py] = projectToTilePx(lat, lon, tileX, tileY, zoom, tileSize);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
}

export function createMoscowOfflineLayer(isDark = false): L.GridLayer {
  const OfflineLayer = L.GridLayer.extend({
    createTile(coords: L.Coords) {
      const tile = document.createElement("canvas");
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;
      const ctx = tile.getContext("2d");
      if (!ctx) return tile;

      const bg = isDark ? "#1C1A18" : "#F5F2EC";
      const grid = isDark ? "rgba(255,255,255,0.06)" : "rgba(28,26,24,0.07)";
      const road = isDark ? "#332E29" : "#E2DDD3";
      const ring = isDark ? "#4B443D" : "#D4CEC2";
      const river = isDark ? "#1D3549" : "#CFE3F5";
      const textCol = isDark ? "#C4BDB5" : "#5F5A53";

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size.x, size.y);

      // Координатная сетка WGS-84
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      for (let g = 64; g < size.x; g += 64) {
        ctx.beginPath();
        ctx.moveTo(g, 0);
        ctx.lineTo(g, size.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, g);
        ctx.lineTo(size.x, g);
        ctx.stroke();
      }

      // Москва-река и Яуза
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = river;
      ctx.lineWidth = Math.max(4, coords.z - 5);
      strokePolyline(ctx, MOSCOW_RIVER, coords.x, coords.y, coords.z, size.x);
      ctx.lineWidth = Math.max(2, coords.z - 7);
      strokePolyline(ctx, YAUZA_RIVER, coords.x, coords.y, coords.z, size.x);

      // Магистрали и кольца Москвы
      ctx.strokeStyle = road;
      ctx.lineWidth = 2;
      for (const line of RADIAL_ROADS) {
        strokePolyline(ctx, line, coords.x, coords.y, coords.z, size.x);
      }

      ctx.strokeStyle = ring;
      ctx.lineWidth = 2.5;
      strokePolyline(ctx, TTK_RING, coords.x, coords.y, coords.z, size.x);
      ctx.lineWidth = 3;
      strokePolyline(ctx, GARDEN_RING, coords.x, coords.y, coords.z, size.x);

      // Ориентиры на карте
      ctx.font = "600 11px sans-serif";
      ctx.textBaseline = "middle";
      for (const lm of LANDMARKS) {
        const [px, py] = projectToTilePx(lm.lat, lm.lon, coords.x, coords.y, coords.z, size.x);
        if (px < -80 || py < -20 || px > size.x + 80 || py > size.y + 20) continue;
        ctx.fillStyle = lm.accent ? "#D95B38" : textCol;
        ctx.beginPath();
        ctx.arc(px, py, lm.accent ? 3.5 : 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(lm.name, px + 6, py);
      }

      return tile;
    },
  });

  return new (OfflineLayer as unknown as new () => L.GridLayer)();
}
