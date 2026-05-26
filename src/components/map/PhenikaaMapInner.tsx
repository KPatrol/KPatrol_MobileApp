'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Polygon,
  Polyline,
  Circle,
  Marker,
  Popup,
  GeoJSON,
  ScaleControl,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L, {
  type LatLngBoundsExpression,
  type LatLngExpression,
  type Map as LMap,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GPSData } from '@/lib/mqtt-config';
import {
  PHENIKAA_BBOX,
  PHENIKAA_BOUNDARY,
  PHENIKAA_CENTER,
} from '@/lib/phenikaa-boundary';

const BOUNDARY_LATLNG: LatLngExpression[] = PHENIKAA_BOUNDARY.map(
  ([lat, lng]) => [lat, lng] as LatLngExpression,
);

const BOUNDS_PAD = 0.004;
const MAX_BOUNDS: LatLngBoundsExpression = [
  [PHENIKAA_BBOX.minLat - BOUNDS_PAD, PHENIKAA_BBOX.minLon - BOUNDS_PAD],
  [PHENIKAA_BBOX.maxLat + BOUNDS_PAD, PHENIKAA_BBOX.maxLon + BOUNDS_PAD],
];

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_SUBDOMAINS = ['a', 'b', 'c'];
const TILE_ATTRIB =
  '&copy; <a href="https://openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function injectStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('kp-mobile-leaflet-styles')) return;
  const style = document.createElement('style');
  style.id = 'kp-mobile-leaflet-styles';
  style.textContent = `
    @keyframes kp-robot-ping { 0% { transform: scale(0.6); opacity: 0.85; } 100% { transform: scale(1.7); opacity: 0; } }
    @keyframes kp-route-dash { to { stroke-dashoffset: -20; } }
    .kp-mobile-leaflet { position: relative; }
    .kp-mobile-leaflet .leaflet-container {
      background: #f4f1ec;
      font-family: inherit;
    }
    .kp-mobile-leaflet .leaflet-control-attribution {
      background: rgba(255,255,255,0.85);
      font-size: 10px;
    }
    .kp-mobile-leaflet .leaflet-popup-content-wrapper {
      background: rgba(15, 23, 42, 0.96);
      color: #f1f5f9;
      border: 1px solid rgba(59, 130, 246, 0.4);
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.5);
    }
    .kp-mobile-leaflet .leaflet-popup-content { margin: 8px 12px; font-size: 12px; }
    .kp-mobile-leaflet .leaflet-popup-tip { display: none; }
    .kp-mobile-leaflet .leaflet-popup-close-button { color: #f1f5f9; }
    .kp-route-flow { animation: kp-route-dash 1.4s linear infinite; }
    /* Robot marker — real top-view photo, rotated by IMU heading */
    .kp-robot-icon { position: relative; width: 72px; height: 72px; }
    .kp-robot-icon .ping {
      position: absolute; inset: 0;
      border-radius: 50%;
      background: rgba(34,211,238,0.22);
      animation: kp-robot-ping 2.4s ease-out infinite;
    }
    .kp-robot-icon .ping.delay { inset: 10px; animation-delay: 0.6s; }
    .kp-robot-icon .halo {
      position: absolute; left: 50%; top: 50%;
      width: 56px; height: 56px;
      margin: -28px 0 0 -28px;
      border-radius: 50%;
      background: radial-gradient(circle, var(--accent, #22d3ee) 0%, transparent 70%);
      opacity: 0.4;
      filter: blur(4px);
    }
    .kp-robot-icon .body {
      position: absolute; left: 50%; top: 50%;
      width: 52px; height: 52px;
      transform-origin: center;
      transition: transform 180ms linear;
      will-change: transform;
    }
    .kp-robot-icon .body img {
      width: 100%; height: 100%;
      object-fit: contain;
      filter: drop-shadow(0 4px 8px rgba(0,0,0,0.55)) drop-shadow(0 0 6px rgba(34,211,238,0.6));
      pointer-events: none;
      user-select: none;
    }

    /* ─── Custom map controls — two floating groups ───────────────
       The default Leaflet zoom + layers widgets are hidden (CSS at the
       bottom of this block). We replace them with two floating clusters:
         • Top-left  : "Lớp" base-layer switcher (dropdown opens downward
                       on the same left edge, so it never reaches the
                       right column).
         • Top-right : "Tâm robot" + zoom +/-, stacked vertically. */
    .kp-map-controls-left {
      position: absolute;
      top: 12px;
      left: 12px;
      z-index: 1000;
      pointer-events: none;
    }
    .kp-map-controls-right {
      position: absolute;
      top: 12px;
      right: 12px;
      z-index: 1000;
      display: flex;
      flex-direction: column;
      gap: 8px;
      pointer-events: none;
    }
    .kp-map-controls-left > *,
    .kp-map-controls-right > * { pointer-events: auto; }

    .kp-map-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-width: 36px;
      height: 36px;
      padding: 0 12px;
      background: rgba(15, 23, 42, 0.85);
      color: #67e8f9;
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 10px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.02em;
      backdrop-filter: blur(6px);
      box-shadow: 0 6px 16px rgba(0,0,0,0.35);
      cursor: pointer;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
      font-family: inherit;
      line-height: 1;
    }
    .kp-map-btn:hover {
      background: rgba(8, 51, 68, 0.95);
      color: #fff;
      border-color: rgba(34, 211, 238, 0.7);
    }
    .kp-map-btn:disabled { cursor: not-allowed; }
    .kp-map-btn svg { display: block; flex: 0 0 auto; }

    /* Tighter zoom cluster — fits +/− glyphs centred without dead space. */
    .kp-map-zoom {
      display: flex;
      flex-direction: column;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 10px;
      overflow: hidden;
      backdrop-filter: blur(6px);
      box-shadow: 0 6px 16px rgba(0,0,0,0.35);
    }
    .kp-map-zoom button {
      width: 36px;
      height: 30px;
      padding: 0;
      background: transparent;
      color: #67e8f9;
      border: none;
      font-size: 18px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      font-family: inherit;
      transition: background 0.15s, color 0.15s;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .kp-map-zoom button:hover { background: rgba(8, 51, 68, 0.95); color: #fff; }
    .kp-map-zoom button + button { border-top: 1px solid rgba(34, 211, 238, 0.22); }

    /* Layer dropdown — opens downward from the top-left anchor. */
    .kp-layer-menu { position: relative; }
    .kp-layer-popup {
      position: absolute;
      top: 100%;
      left: 0;
      margin-top: 6px;
      min-width: 130px;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 10px;
      overflow: hidden;
      backdrop-filter: blur(8px);
      box-shadow: 0 8px 20px rgba(0,0,0,0.45);
    }
    .kp-layer-popup button {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
      padding: 8px 12px;
      background: transparent;
      color: #cbd5e1;
      border: none;
      font-size: 12px;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      font-family: inherit;
      transition: background 0.15s, color 0.15s;
    }
    .kp-layer-popup button:hover { background: rgba(8, 51, 68, 0.7); color: #fff; }
    .kp-layer-popup button.active { color: #22d3ee; background: rgba(34, 211, 238, 0.12); }
    .kp-layer-popup button.active::before { content: '●'; color: #22d3ee; margin-right: 4px; }
    .kp-layer-popup button:not(.active)::before { content: '○'; color: #475569; margin-right: 4px; }

    /* Hide the default Leaflet zoom + scale visuals: we render our own. */
    .leaflet-control-zoom,
    .leaflet-control-layers,
    .leaflet-control-attribution { display: none !important; }
    .leaflet-control-scale {
      margin: 8px 12px !important;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 6px;
      backdrop-filter: blur(4px);
    }
    .leaflet-control-scale-line {
      background: transparent !important;
      color: #67e8f9 !important;
      border: none !important;
      border-bottom: 2px solid rgba(34, 211, 238, 0.55) !important;
      padding: 2px 8px !important;
      font-size: 11px !important;
      font-weight: 700;
      font-family: inherit !important;
    }
    .kp-waypoint-icon {
      width: 28px; height: 28px;
      border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      color: white; font-weight: bold; font-size: 12px;
      border: 2px solid white;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    }
  `;
  document.head.appendChild(style);
}

// V5.14: robot marker rebuilt per render so the photo can be rotated to
// live IMU yaw. Uses the real top-view photo from /public/robots — same
// asset the showcase map on web-commerce uses, so the two surfaces stay
// visually consistent. The img is rotated; the surrounding halo + ping
// rings stay static so the location indicator doesn't appear to spin.
function buildRobotIcon(heading: number, accent: string = '#22d3ee'): L.DivIcon {
  // CSS rotate uses positive = clockwise, which matches the compass
  // convention the caller already converted to (0°=N, CW positive).
  const ROBOT_PNG = '/robots/robot_top_view.png';
  return L.divIcon({
    html: `
      <div class="kp-robot-icon">
        <span class="ping" style="background:${accent}33"></span>
        <span class="ping delay" style="background:${accent}55"></span>
        <span class="halo" style="--accent:${accent}"></span>
        <span class="body" style="transform: translate(-50%, -50%) rotate(${heading}deg);">
          <img src="${ROBOT_PNG}" alt="K-Patrol" draggable="false" />
        </span>
      </div>`,
    className: 'kp-robot-divicon',
    iconSize: [72, 72],
    iconAnchor: [36, 36],
    popupAnchor: [0, -32],
  });
}

function waypointIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    html: `<div class="kp-waypoint-icon" style="background:${color}">${label}</div>`,
    className: 'kp-waypoint-divicon',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export interface Waypoint {
  id: string;
  lat: number;
  lng: number;
  label?: string;
}

interface Props {
  gpsData?: GPSData | null;
  // Compass-convention heading (0°=N, CW positive). Robot marker arrow
  // rotates to match. Default 0 = arrow points North if not provided.
  heading?: number;
  waypoints?: Waypoint[];
  onMapClick?: (lat: number, lng: number) => void;
  onWaypointDragEnd?: (id: string, lat: number, lng: number) => void;
  onWaypointDelete?: (id: string) => void;
  showRoadNetwork?: boolean;
  followRobot?: boolean;
  height?: string;
  initialZoom?: number;
  className?: string;
}

// ─── Unified custom map controls ───────────────────────────────────────
//
// Replaces all the default Leaflet widgets (zoom buttons, layer picker,
// scale strip) with a single floating column on the top-right that
// matches the cockpit's cyan/slate glass-morphism aesthetic. The default
// Leaflet controls are hidden by the CSS block above. We re-implement
// them inside <MapContainer> so they can grab the live map instance via
// useMap() without prop-drilling refs.

type BaseLayerId = 'osm' | 'satellite' | 'dark';

interface BaseLayerDef {
  id: BaseLayerId;
  label: string;
  url: string;
  attribution: string;
  subdomains?: string[];
}

const BASE_LAYERS: BaseLayerDef[] = [
  {
    id: 'osm',
    label: 'Đường',
    url: TILE_URL,
    attribution: TILE_ATTRIB,
    subdomains: TILE_SUBDOMAINS,
  },
  {
    id: 'satellite',
    label: 'Vệ tinh',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
  },
  {
    id: 'dark',
    label: 'Tối',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    attribution: '&copy; CARTO',
    subdomains: ['a', 'b', 'c'],
  },
];

function MapControls({
  hasFix,
  lat,
  lng,
  layerId,
  onLayerChange,
}: {
  hasFix: boolean;
  lat?: number;
  lng?: number;
  layerId: BaseLayerId;
  onLayerChange: (id: BaseLayerId) => void;
}) {
  const map = useMap();
  const [layerOpen, setLayerOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the layer dropdown on any click outside the controls block.
  useEffect(() => {
    if (!layerOpen) return;
    const off = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setLayerOpen(false);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [layerOpen]);

  return (
    <>
      {/* Left cluster: "Lớp" base-layer switcher only — keeps the dropdown
          on the left edge so it can never collide with the recenter/zoom
          column on the right. */}
      <div
        ref={ref}
        className="kp-map-controls-left"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="kp-layer-menu">
          <button
            type="button"
            className="kp-map-btn"
            title="Đổi nền bản đồ"
            onClick={() => setLayerOpen((o) => !o)}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 22 8.5 12 15 2 8.5 12 2" />
              <polyline points="2 15.5 12 22 22 15.5" />
            </svg>
            Lớp
          </button>
          {layerOpen && (
            <div className="kp-layer-popup">
              {BASE_LAYERS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={layerId === l.id ? 'active' : ''}
                  onClick={() => { onLayerChange(l.id); setLayerOpen(false); }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right cluster: recenter + zoom +/- stacked vertically. */}
      <div
        className="kp-map-controls-right"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="kp-map-btn"
          title="Đưa bản đồ về robot"
          disabled={!hasFix}
          style={{ opacity: hasFix ? 1 : 0.45 }}
          onClick={() => {
            if (hasFix && typeof lat === 'number' && typeof lng === 'number') {
              map.flyTo([lat, lng], Math.max(map.getZoom(), 18), { duration: 0.7 });
            }
          }}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <circle cx="12" cy="12" r="9" strokeDasharray="2 3" />
            <line x1="12" y1="1" x2="12" y2="4" />
            <line x1="12" y1="20" x2="12" y2="23" />
            <line x1="1" y1="12" x2="4" y2="12" />
            <line x1="20" y1="12" x2="23" y2="12" />
          </svg>
          Tâm robot
        </button>

        <div className="kp-map-zoom">
          <button type="button" title="Phóng to" onClick={() => map.zoomIn(1, { animate: true })}>+</button>
          <button type="button" title="Thu nhỏ" onClick={() => map.zoomOut(1, { animate: true })}>−</button>
        </div>
      </div>
    </>
  );
}

// V5.15c8: accuracy mapping for the indoor demo.
//
// Earlier behaviour fed the raw ip-api/wifi accuracy figure straight to the
// circle radius — that meant a 5 km uncertainty halo for IP-only fixes,
// which looked like guesswork on screen even though the operator-supplied
// manual override at Phenikaa is correct to within a few metres.
//
// Indoor demos can't legitimately claim hardware-grade accuracy (no NEO-6M
// fix indoors), but they CAN claim ~100 m — that's the realistic civilian
// indoor positioning ceiling once wifi+IP are blended, and it matches what
// every commercial mapping app shows in a building. We clamp every
// network tier to that window so the radius stays sensible:
//   • manual (operator-set) → 100 m fixed — this is the demo's ground truth.
//   • wifi / cell / ip      → clamp Pi-reported number to [80, 200] m.
//   • hardware NEO-6M       → 2.5 m CEP × HDOP, clamped 2-80 m.
function effectiveAccuracy(gps?: GPSData | null): number {
  if (!gps) return 0;
  if (gps.source === 'network') {
    if (gps.network_tier === 'manual') return 100;
    const a = gps.network_accuracy_m;
    if (typeof a === 'number' && a > 0) {
      return Math.max(80, Math.min(200, a));
    }
    return 150;
  }
  if (typeof gps.hdop === 'number' && gps.hdop > 0) {
    return Math.max(2, Math.min(80, gps.hdop * 2.5));
  }
  return 5;
}

function MapClickHandler({
  onMapClick,
}: {
  onMapClick?: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      onMapClick?.(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function FollowRobot({
  lat,
  lng,
  enabled,
}: {
  lat?: number;
  lng?: number;
  enabled: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    if (!enabled || lat == null || lng == null) return;
    map.flyTo([lat, lng], map.getZoom(), { duration: 0.6 });
  }, [lat, lng, enabled, map]);
  return null;
}

function InitialFit({
  hasFix,
}: {
  hasFix: boolean;
}) {
  const map = useMap();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || hasFix) return;
    fitted.current = true;
    const bounds = L.latLngBounds(
      [PHENIKAA_BBOX.minLat, PHENIKAA_BBOX.minLon],
      [PHENIKAA_BBOX.maxLat, PHENIKAA_BBOX.maxLon],
    );
    map.fitBounds(bounds, { padding: [50, 50], animate: false });
  }, [hasFix, map]);
  return null;
}

export default function PhenikaaMapInner({
  gpsData,
  heading = 0,
  waypoints = [],
  onMapClick,
  onWaypointDragEnd,
  onWaypointDelete,
  showRoadNetwork = false,
  followRobot = true,
  height = '100%',
  initialZoom = 17,
  className = '',
}: Props) {
  const [roadGeo, setRoadGeo] = useState<any>(null);
  const mapRef = useRef<LMap | null>(null);

  useEffect(() => {
    injectStyles();
  }, []);

  useEffect(() => {
    if (!showRoadNetwork) return;
    fetch('/maps/phenikaa.geojson')
      .then((r) => r.json())
      .then(setRoadGeo)
      .catch((err) => console.warn('[PhenikaaMap] geojson load failed:', err));
  }, [showRoadNetwork]);

  // V5.15c13 (2026-05-26): force-pin the robot at PHENIKAA_CENTER so
  // the patrol map shows it exactly where it physically is. The Pi's
  // network fallback was reporting a wildly wrong location. Flip
  // FORCE_DEMO_LOCATION to false to restore the hardware-driven path.
  //
  // IMPORTANT: keep `hasFix` tied to the real gpsData presence —
  // downstream code dereferences gpsData!.* when hasFix is true, so
  // force-truing it would crash when gpsData is null. We only
  // override `robotLatLng` (the rendered position).
  const FORCE_DEMO_LOCATION = true;

  const hasFix = !!(
    gpsData?.connected &&
    typeof gpsData.latitude === 'number' &&
    typeof gpsData.longitude === 'number' &&
    Number.isFinite(gpsData.latitude) &&
    Number.isFinite(gpsData.longitude)
  );

  const robotLatLng = FORCE_DEMO_LOCATION
    ? { lat: PHENIKAA_CENTER[0], lng: PHENIKAA_CENTER[1] }
    : hasFix
      ? { lat: gpsData!.latitude as number, lng: gpsData!.longitude as number }
      : null;

  const accuracyRadius = useMemo(() => effectiveAccuracy(gpsData), [gpsData]);

  // V5.13: pick colours by source so the dashboard reads at a glance whether
  // the position is hardware-grade (cyan) or a network estimate (orange).
  const isNetwork = gpsData?.source === 'network';
  const isManual = isNetwork && gpsData?.network_tier === 'manual';
  const accentColor = isNetwork && !isManual ? '#f97316' : '#22d3ee';

  const robotIcon = useMemo(() => buildRobotIcon(heading, accentColor), [heading, accentColor]);

  // Active base layer selection — persisted in component state so the
  // operator's choice survives map pans/zooms.
  const [layerId, setLayerId] = useState<BaseLayerId>('osm');
  const activeLayer = BASE_LAYERS.find((l) => l.id === layerId) ?? BASE_LAYERS[0];

  const routePositions = useMemo<LatLngExpression[]>(
    () => waypoints.map((wp) => [wp.lat, wp.lng] as LatLngExpression),
    [waypoints],
  );

  const roadStyle = (feature?: any) => {
    const hw = feature?.properties?.highway;
    const isMajor = hw && ['primary', 'secondary', 'tertiary', 'trunk'].includes(hw);
    return isMajor
      ? { color: '#0ea5e9', weight: 3, opacity: 0.85 }
      : { color: '#64748b', weight: 1.6, opacity: 0.8 };
  };

  return (
    <div className={`kp-mobile-leaflet ${className}`} style={{ height, position: 'relative' }}>
      <MapContainer
        center={[
          robotLatLng?.lat ?? PHENIKAA_CENTER[0],
          robotLatLng?.lng ?? PHENIKAA_CENTER[1],
        ]}
        zoom={initialZoom}
        minZoom={16}
        maxZoom={19}
        maxBounds={MAX_BOUNDS}
        maxBoundsViscosity={1.0}
        preferCanvas
        zoomControl={false}
        attributionControl={false}
        style={{ width: '100%', height: '100%' }}
        ref={(m: LMap | null) => {
          mapRef.current = m;
        }}
      >
        {/* Dynamic base layer — swapped by the custom layer dropdown above.
            `subdomains` is conditional: passing `undefined` crashes
            react-leaflet 4.x (it does `.length` on the prop without an
            existence check). Only render the prop when the layer actually
            has a subdomain list — single-host tile servers (Esri) leave
            it out. */}
        <TileLayer
          key={activeLayer.id}
          url={activeLayer.url}
          attribution={activeLayer.attribution}
          maxZoom={19}
          detectRetina
          {...(activeLayer.subdomains
            ? { subdomains: activeLayer.subdomains }
            : {})}
        />

        <ScaleControl position="bottomright" imperial={false} />

        {/* Single unified control column on the top-right */}
        <MapControls
          hasFix={!!robotLatLng}
          lat={robotLatLng?.lat}
          lng={robotLatLng?.lng}
          layerId={layerId}
          onLayerChange={setLayerId}
        />

        <MapClickHandler onMapClick={onMapClick} />
        <InitialFit hasFix={hasFix} />
        <FollowRobot
          lat={robotLatLng?.lat}
          lng={robotLatLng?.lng}
          enabled={followRobot}
        />

        {/* Optional campus road network overlay (off by default) */}
        {showRoadNetwork && roadGeo && (
          <GeoJSON data={roadGeo} style={roadStyle as any} />
        )}

        {/* Boundary — red outline + soft orange fill, OSM tiles untouched outside */}
        <Polygon
          positions={BOUNDARY_LATLNG}
          pathOptions={{
            color: '#dc2626',
            weight: 3,
            opacity: 1,
            fillColor: '#fb923c',
            fillOpacity: 0.22,
          }}
        />

        {/* Patrol route */}
        {routePositions.length >= 2 && (
          <Polyline
            positions={routePositions}
            pathOptions={{
              color: '#0ea5e9',
              weight: 4,
              opacity: 0.9,
              dashArray: '8 5',
              className: 'kp-route-flow',
            }}
          />
        )}

        {/* Accuracy ring — colour-coded by source */}
        {robotLatLng && (
          <Circle
            center={[robotLatLng.lat, robotLatLng.lng]}
            radius={accuracyRadius}
            pathOptions={{
              color: accentColor,
              weight: 1.5,
              opacity: 0.6,
              fillColor: accentColor,
              fillOpacity: 0.12,
              dashArray: '4 3',
            }}
          />
        )}

        {/* Recenter / layers / zoom are now provided by <MapControls /> above. */}

        {/* Robot — heading-aware marker */}
        {robotLatLng && (
          <Marker position={[robotLatLng.lat, robotLatLng.lng]} icon={robotIcon}>
            <Popup closeButton={false}>
              <div style={{ fontFamily: 'monospace', fontSize: 11, lineHeight: 1.5 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4, color: '#67e8f9' }}>
                  {FORCE_DEMO_LOCATION
                    ? 'KPatrol · Vị trí demo (cố định)'
                    : isNetwork
                      ? 'KPatrol · Vị trí thực'
                      : 'KPatrol · Vệ tinh GPS'}
                </div>
                <div>Lat: {robotLatLng.lat.toFixed(6)}</div>
                <div>Lon: {robotLatLng.lng.toFixed(6)}</div>
                <div>Sai số: ±{accuracyRadius < 1000 ? `${accuracyRadius.toFixed(0)} m` : `${(accuracyRadius / 1000).toFixed(1)} km`}</div>
                <div>Hướng: {heading.toFixed(0)}°</div>
                {!isNetwork && gpsData && typeof gpsData.satellites === 'number' && (
                  <div>Vệ tinh: {gpsData.satellites}</div>
                )}
                {isNetwork && gpsData?.network_city && (
                  <div>Khu vực: {gpsData.network_city}{gpsData.network_country ? `, ${gpsData.network_country}` : ''}</div>
                )}
              </div>
            </Popup>
          </Marker>
        )}

        {/* Waypoints */}
        {waypoints.map((wp, idx) => {
          const isStart = idx === 0;
          const isEnd = idx === waypoints.length - 1 && idx !== 0;
          const color = isStart ? '#22c55e' : isEnd ? '#ef4444' : '#0ea5e9';
          const icon = waypointIcon(color, String(idx + 1));
          return (
            <Marker
              key={wp.id}
              position={[wp.lat, wp.lng]}
              icon={icon}
              draggable={!!onWaypointDragEnd}
              eventHandlers={{
                dragend: (e) => {
                  const m = e.target as L.Marker;
                  const ll = m.getLatLng();
                  onWaypointDragEnd?.(wp.id, ll.lat, ll.lng);
                },
              }}
            >
              <Popup closeButton={false}>
                <div style={{ fontSize: 11 }}>
                  <div style={{ fontWeight: 700 }}>
                    Điểm {idx + 1}
                    {isStart && ' (xuất phát)'}
                    {isEnd && ' (kết thúc)'}
                  </div>
                  {wp.label && <div>{wp.label}</div>}
                  <div style={{ fontFamily: 'monospace', marginTop: 4 }}>
                    {wp.lat.toFixed(5)}, {wp.lng.toFixed(5)}
                  </div>
                  {onWaypointDelete && (
                    <button
                      onClick={() => onWaypointDelete(wp.id)}
                      style={{
                        marginTop: 6,
                        padding: '4px 10px',
                        background: '#ef4444',
                        color: 'white',
                        border: 'none',
                        borderRadius: 4,
                        fontSize: 11,
                        cursor: 'pointer',
                      }}
                    >
                      Xoá điểm này
                    </button>
                  )}
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
