'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Circle,
  LayersControl,
  ScaleControl,
  Polyline,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GPSData } from '@/lib/mqtt-config';

// Leaflet's webpack-rewriter breaks the default marker images — point at the
// CDN copies so any *default* pin we ever fall back to still renders.
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// ─── Accuracy ↔ pixel-radius mapping ────────────────────────────────────────
//
// Hardware fix: HDOP × 2.5 m CEP, clamped 2–50 m.
// Network fix:  use the Pi-published network_accuracy_m directly (sub-meter
//               for manual override, ~50-200 m for WiFi, ~5 km for IP).
function effectiveAccuracyMeters(gps: GPSData | null): number {
  if (!gps) return 0;
  if (gps.source === 'network') {
    const a = gps.network_accuracy_m;
    if (typeof a === 'number' && a > 0) return a;
    return 5000; // unknown network tier → assume IP-level
  }
  // Hardware NEO-6M
  if (typeof gps.hdop === 'number' && gps.hdop > 0) {
    return Math.max(2, Math.min(80, gps.hdop * 2.5));
  }
  return 10;
}

// ─── Custom robot marker ────────────────────────────────────────────────────
//
// Returns a Leaflet DivIcon that renders an SVG robot badge with a directional
// arrow rotated to the current heading. We hand-build the markup so we can:
//   • drop a pulsing glow halo (CSS keyframe defined in `.kpatrol-pulse`)
//   • rotate just the arrow (not the body) so the badge stays upright as the
//     robot turns — feels closer to a compass needle than a spinning sticker.
// All shapes are pure SVG → no extra image fetch, no CORS, no flicker.
function buildRobotIcon(heading: number, color: string = '#22d3ee'): L.DivIcon {
  // Negative rotate because SVG y-axis points down; this keeps "heading=0
  // means North" matching the compass HUD elsewhere in the app.
  const arrowRotate = -heading;
  const html = `
    <div class="kpatrol-marker">
      <div class="kpatrol-marker__halo" style="--marker-color:${color}"></div>
      <svg viewBox="0 0 64 64" width="44" height="44" class="kpatrol-marker__body">
        <defs>
          <radialGradient id="bodyG" cx="50%" cy="40%" r="60%">
            <stop offset="0%"  stop-color="#0ea5e9" />
            <stop offset="60%" stop-color="#0c4a6e" />
            <stop offset="100%" stop-color="#0b1020" />
          </radialGradient>
          <linearGradient id="arrowG" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%"   stop-color="#fde047" />
            <stop offset="100%" stop-color="#f59e0b" />
          </linearGradient>
        </defs>
        <!-- Heading arrow rotates with yaw -->
        <g transform="rotate(${arrowRotate} 32 32)">
          <polygon points="32,4 38,18 32,14 26,18" fill="url(#arrowG)"
                   stroke="#0b1020" stroke-width="1.2" stroke-linejoin="round"/>
        </g>
        <!-- Robot chassis disc -->
        <circle cx="32" cy="32" r="18" fill="url(#bodyG)" stroke="${color}" stroke-width="2"/>
        <!-- Sensor lenses -->
        <circle cx="26" cy="29" r="3" fill="#f8fafc"/>
        <circle cx="38" cy="29" r="3" fill="#f8fafc"/>
        <circle cx="26" cy="29" r="1.3" fill="#0b1020"/>
        <circle cx="38" cy="29" r="1.3" fill="#0b1020"/>
        <!-- Antenna -->
        <line x1="32" y1="14" x2="32" y2="9" stroke="${color}" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="32" cy="8" r="1.6" fill="${color}"/>
        <!-- Treads at base -->
        <rect x="16" y="44" width="32" height="6" rx="3" fill="#1e293b" stroke="${color}" stroke-width="1.3"/>
        <line x1="20" y1="47" x2="44" y2="47" stroke="${color}" stroke-width="0.8" stroke-dasharray="2 2"/>
      </svg>
    </div>
  `;
  return L.divIcon({
    className: '',          // we own all the styling
    html,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: [0, -20],
  });
}

// ─── Hooks ──────────────────────────────────────────────────────────────────
// Auto-recenter on every significant lat/lon delta — animates a smooth pan
// rather than a jump. We re-zoom only on the very first fix; after that the
// operator's manual zoom is preserved so they can scout around.
function Recenter({ lat, lng, firstFix }: { lat: number; lng: number; firstFix: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (firstFix) {
      map.setView([lat, lng], 18, { animate: true });
    } else {
      map.panTo([lat, lng], { animate: true, duration: 0.6 });
    }
  }, [lat, lng, firstFix, map]);
  return null;
}

// Floating "Centre on robot" pill, top-right of the map.
function RecenterButton({ lat, lng, accuracyM }: { lat: number; lng: number; accuracyM: number }) {
  const map = useMap();
  const onClick = useCallback(() => {
    // Pick a zoom that comfortably contains the accuracy circle.
    const zoom = accuracyM < 30 ? 19 : accuracyM < 200 ? 17 : accuracyM < 2000 ? 14 : 11;
    map.flyTo([lat, lng], zoom, { duration: 0.8 });
  }, [lat, lng, accuracyM, map]);
  return (
    <button
      type="button"
      onClick={onClick}
      className="absolute right-2 top-2 z-[1000] flex items-center gap-1.5 rounded-lg bg-slate-900/85 px-2.5 py-1.5 text-xs font-semibold text-cyan-300 ring-1 ring-cyan-500/40 backdrop-blur-sm shadow-md transition hover:bg-cyan-500/20 hover:text-white"
      title="Tâm bản đồ vào robot"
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
  );
}

interface GPSMapInnerProps {
  gpsData: GPSData | null;
  heading?: number;       // imu yaw in degrees, compass convention (0=N, CW)
}

// V5.15c13 (2026-05-26): force the cockpit map to ALWAYS centre on the
// surveyed demo coordinate. The Pi's NEO-6M can't lock indoors and the
// ip-api fallback was reporting a Hanoi-centroid position several km
// off — making the cockpit "lệch ra tận đâu". For the defence demo we
// want a deterministic anchor point so the operator + audience see the
// robot exactly where it physically is. Set to false to restore the
// hardware-driven path.
const FORCE_DEMO_LOCATION = true;
const DEMO_LAT = 20.96068215441417;
const DEMO_LNG = 105.74625670909883;

export default function GPSMapInner({ gpsData, heading = 0 }: GPSMapInnerProps) {
  // hasFix keeps the *real* gpsData-presence check — downstream code
  // (trail, accuracy circle, marker tooltip) dereferences gpsData!.*
  // when hasFix is true, so we must not force-true it.
  const hasFix = !!(
    gpsData &&
    gpsData.connected &&
    typeof gpsData.latitude === 'number' &&
    typeof gpsData.longitude === 'number' &&
    Number.isFinite(gpsData.latitude) &&
    Number.isFinite(gpsData.longitude)
  );

  // Centre + marker position. When FORCE_DEMO_LOCATION is on we ignore
  // anything the Pi publishes and pin the marker at the demo coordinate.
  const center = useMemo<[number, number]>(() => {
    if (FORCE_DEMO_LOCATION) return [DEMO_LAT, DEMO_LNG];
    if (hasFix) return [gpsData!.latitude as number, gpsData!.longitude as number];
    return [DEMO_LAT, DEMO_LNG];
  }, [hasFix, gpsData]);

  const accuracyM = effectiveAccuracyMeters(gpsData);
  const source = gpsData?.source ?? 'hardware';
  const isNetwork = source === 'network';
  const tier = gpsData?.network_tier;

  // Pick the marker / circle palette based on the fix source. Cyan = high
  // trust (hardware or manual override); orange = network fallback.
  const accentColor = isNetwork && tier !== 'manual' ? '#f97316' : '#22d3ee';
  const circleColor = isNetwork && tier !== 'manual' ? '#f97316' : '#22c55e';

  // Rebuild the divIcon only when colour or heading meaningfully changes —
  // L.DivIcon stringifies its HTML, so freshly rebuilding every render is
  // cheap but we still memoise to avoid pointless React re-renders of Marker.
  const robotIcon = useMemo(() => buildRobotIcon(heading, accentColor), [heading, accentColor]);

  // First-fix flag flips false after the initial zoom-in so subsequent fixes
  // pan smoothly without forcing the operator's zoom back to 18.
  const [firstFix, setFirstFix] = useState(true);
  useEffect(() => {
    if (hasFix && firstFix) setFirstFix(false);
  }, [hasFix, firstFix]);

  // Position-history breadcrumb trail (last 60 points). Built up over time
  // so the operator can see where the robot has been since the page opened.
  // Refs prevent the trail from triggering its own re-renders.
  const trailRef = useRef<[number, number][]>([]);
  const [trailSnapshot, setTrailSnapshot] = useState<[number, number][]>([]);
  useEffect(() => {
    if (!hasFix) return;
    const last = trailRef.current[trailRef.current.length - 1];
    const next: [number, number] = [center[0], center[1]];
    // Only add when the new point is >2 m from the last one to keep the trail
    // legible when the robot is stationary.
    if (!last || haversineMeters(last, next) > 2) {
      trailRef.current = [...trailRef.current, next].slice(-60);
      setTrailSnapshot(trailRef.current);
    }
  }, [hasFix, center]);

  return (
    <div className="relative h-[420px] w-full overflow-hidden rounded-lg border border-dark-border">
      {/* Embedded keyframe + marker styles. Kept inline so the file is
          drop-in — no need to wire a new global CSS bundle. */}
      <style jsx>{`
        :global(.kpatrol-marker) {
          position: relative;
          width: 44px;
          height: 44px;
          pointer-events: auto;
        }
        :global(.kpatrol-marker__body) {
          position: absolute;
          inset: 0;
          filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.6));
        }
        :global(.kpatrol-marker__halo) {
          position: absolute;
          inset: -4px;
          border-radius: 50%;
          background: var(--marker-color, #22d3ee);
          opacity: 0.35;
          animation: kp-marker-pulse 2.2s ease-out infinite;
        }
        @keyframes kp-marker-pulse {
          0%   { transform: scale(0.7); opacity: 0.55; }
          70%  { transform: scale(1.4); opacity: 0;    }
          100% { transform: scale(1.4); opacity: 0;    }
        }
      `}</style>

      <MapContainer
        center={center}
        zoom={hasFix ? 18 : 13}
        scrollWheelZoom
        className="h-full w-full"
        attributionControl
      >
        <LayersControl position="topleft">
          <LayersControl.BaseLayer checked name="OpenStreetMap">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Vệ tinh (Esri)">
            <TileLayer
              attribution="Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Bản đồ tối">
            <TileLayer
              attribution='&copy; <a href="https://carto.com/">CARTO</a>'
              url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png"
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
        </LayersControl>

        <ScaleControl position="bottomleft" imperial={false} />

        {(hasFix || FORCE_DEMO_LOCATION) && (
          <>
            <Recenter lat={center[0]} lng={center[1]} firstFix={firstFix} />
            <RecenterButton lat={center[0]} lng={center[1]} accuracyM={accuracyM} />

            {/* Accuracy circle */}
            <Circle
              center={center}
              radius={accuracyM}
              pathOptions={{
                color: circleColor,
                fillColor: circleColor,
                fillOpacity: 0.12,
                weight: 1.5,
                dashArray: '4 3',
              }}
            />

            {/* Breadcrumb trail — sub-2m moves filtered out so a stationary
                robot doesn't paint a chunky dot. */}
            {trailSnapshot.length > 1 && (
              <Polyline
                positions={trailSnapshot}
                pathOptions={{ color: accentColor, weight: 2.5, opacity: 0.7 }}
              />
            )}

            {/* Robot marker */}
            <Marker position={center} icon={robotIcon}>
              <Popup>
                <div className="text-xs font-mono leading-relaxed">
                  <div className="mb-1 text-sm font-bold text-cyan-700">
                    {FORCE_DEMO_LOCATION
                      ? 'Vị trí demo (cố định)'
                      : isNetwork
                        ? `Vị trí (${tier === 'manual' ? 'thủ công' : tier === 'wifi' ? 'WiFi' : 'mạng'})`
                        : 'Vệ tinh GPS'}
                  </div>
                  <div><strong>Lat:</strong> {center[0].toFixed(6)}</div>
                  <div><strong>Lon:</strong> {center[1].toFixed(6)}</div>
                  <div><strong>Sai số:</strong> ±{accuracyM < 1000 ? `${accuracyM.toFixed(0)} m` : `${(accuracyM / 1000).toFixed(1)} km`}</div>
                  {gpsData && typeof gpsData.altitude === 'number' && gpsData.altitude !== 0 && (
                    <div><strong>Độ cao:</strong> {gpsData.altitude.toFixed(1)} m</div>
                  )}
                  {!isNetwork && gpsData && typeof gpsData.satellites === 'number' && (
                    <div><strong>Vệ tinh:</strong> {gpsData.satellites}</div>
                  )}
                  {isNetwork && gpsData?.network_city && (
                    <div><strong>Khu vực:</strong> {gpsData.network_city}{gpsData.network_country ? `, ${gpsData.network_country}` : ''}</div>
                  )}
                  <div className="mt-1"><strong>Hướng:</strong> {heading.toFixed(0)}°</div>
                </div>
              </Popup>
            </Marker>
          </>
        )}
      </MapContainer>

      {!hasFix && !FORCE_DEMO_LOCATION && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-dark-bg/40 backdrop-blur-[1px]">
          <div className="rounded-lg bg-dark-card/90 px-4 py-3 text-center shadow-lg">
            <p className="font-medium text-dark-text">Chưa có tín hiệu GPS</p>
            <p className="text-xs text-dark-muted">
              {gpsData?.connected
                ? `Đang chờ fix… (sats: ${gpsData.satellites ?? 0})`
                : 'Module NEO-6M chưa kết nối'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// Distance between two lat/lon points using the haversine formula.
function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
