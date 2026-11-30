(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }
  root.RouteMath = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** Converts decimal degrees to radians. */
  function toRadians(value) {
    return (value * Math.PI) / 180;
  }

  /** Computes the mean latitude used for a lightweight local projection. */
  function meanLatitude(coords) {
    if (!coords.length) return 0;
    return coords.reduce((sum, coord) => sum + coord[1], 0) / coords.length;
  }

  /** Projects lon/lat coordinates to approximate planar meters near the route. */
  function projectLonLatToMeters(coord, referenceLat) {
    const lng = coord[0];
    const lat = coord[1];
    const earthRadius = 6371008.8;
    const x = earthRadius * toRadians(lng) * Math.cos(toRadians(referenceLat));
    const y = earthRadius * toRadians(lat);
    return [x, y];
  }

  /** Computes the minimum distance from a point to a single route segment. */
  function distancePointToSegmentMeters(point, start, end, referenceLat) {
    const p = projectLonLatToMeters(point, referenceLat);
    const a = projectLonLatToMeters(start, referenceLat);
    const b = projectLonLatToMeters(end, referenceLat);
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const apx = p[0] - a[0];
    const apy = p[1] - a[1];
    const ab2 = abx * abx + aby * aby;
    if (ab2 === 0) {
      const dx = p[0] - a[0];
      const dy = p[1] - a[1];
      return Math.hypot(dx, dy);
    }
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / ab2));
    const closestX = a[0] + abx * t;
    const closestY = a[1] + aby * t;
    return Math.hypot(p[0] - closestX, p[1] - closestY);
  }

  /** Computes the minimum point-to-route distance in meters. */
  function pointToRouteDistanceMeters(point, coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length < 2) {
      return Number.POSITIVE_INFINITY;
    }
    const referenceLat = meanLatitude(coordinates);
    let minDistance = Number.POSITIVE_INFINITY;
    for (let i = 1; i < coordinates.length; i += 1) {
      const distance = distancePointToSegmentMeters(
        point,
        coordinates[i - 1],
        coordinates[i],
        referenceLat
      );
      if (distance < minDistance) {
        minDistance = distance;
      }
    }
    return minDistance;
  }

  /** Minimum grid cell size in meters for the route segment index. */
  const MIN_INDEX_CELL_METERS = 200;

  /** Upper bound on registered (cell, segment) entries before the index is abandoned. */
  const MAX_INDEX_ENTRIES = 200000;

  /** Tolerance in meters that absorbs floating-point error at cell boundaries. */
  const INDEX_CELL_EPSILON_METERS = 1e-6;

  /**
   * Buckets every route segment into the grid cells it actually passes through
   * (closed cells, so corner touches count) so that nearby-distance queries only
   * inspect a 3x3 cell neighborhood. Cells are at least `cellMeters` wide: the
   * closest point q of a segment to a point p within `cellMeters` lies in a
   * traversed cell, and |p - q| <= cellSize on each axis puts p's cell within one
   * cell of q's cell, so the 3x3 neighborhood of p contains that segment.
   * Returns null when the route is unusable or would exceed MAX_INDEX_ENTRIES;
   * callers then fall back to a full scan.
   */
  function buildRouteSegmentIndex(routeCoords, cellMeters) {
    if (!Array.isArray(routeCoords) || routeCoords.length < 2) return null;
    const cellSize = Math.max(
      Number.isFinite(cellMeters) ? cellMeters : 0,
      MIN_INDEX_CELL_METERS
    );
    const referenceLat = meanLatitude(routeCoords);
    const projected = routeCoords.map((coord) => projectLonLatToMeters(coord, referenceLat));
    if (!projected.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
    const cells = new Map();
    let entries = 0;
    for (let i = 1; i < routeCoords.length; i += 1) {
      let a = projected[i - 1];
      let b = projected[i];
      if (a[0] > b[0]) [a, b] = [b, a];
      const dx = b[0] - a[0];
      const minCx = Math.floor(a[0] / cellSize);
      const maxCx = Math.floor(b[0] / cellSize);
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const xl = Math.max(a[0], cx * cellSize);
        const xr = Math.min(b[0], (cx + 1) * cellSize);
        let yl = a[1];
        let yr = b[1];
        if (dx > 0) {
          yl = a[1] + ((b[1] - a[1]) * (xl - a[0])) / dx;
          yr = a[1] + ((b[1] - a[1]) * (xr - a[0])) / dx;
        }
        const minCy = Math.floor((Math.min(yl, yr) - INDEX_CELL_EPSILON_METERS) / cellSize);
        const maxCy = Math.floor((Math.max(yl, yr) + INDEX_CELL_EPSILON_METERS) / cellSize);
        for (let cy = minCy; cy <= maxCy; cy += 1) {
          entries += 1;
          if (entries > MAX_INDEX_ENTRIES) return null;
          const key = `${cx},${cy}`;
          let bucket = cells.get(key);
          if (!bucket) {
            bucket = [];
            cells.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
    return { routeCoords, referenceLat, cellSize, cells };
  }

  /**
   * Returns the exact minimum distance (same per-segment function as
   * pointToRouteDistanceMeters) when it is <= maxMeters, otherwise Infinity.
   * `maxMeters` must not exceed the index's cell size.
   */
  function distanceToIndexedRouteMeters(index, point, maxMeters) {
    if (!index) return Number.POSITIVE_INFINITY;
    const limit = Math.min(maxMeters, index.cellSize);
    const p = projectLonLatToMeters(point, index.referenceLat);
    const cx = Math.floor(p[0] / index.cellSize);
    const cy = Math.floor(p[1] / index.cellSize);
    let minDistance = Number.POSITIVE_INFINITY;
    const seen = new Set();
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = index.cells.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const i of bucket) {
          if (seen.has(i)) continue;
          seen.add(i);
          const distance = distancePointToSegmentMeters(
            point,
            index.routeCoords[i - 1],
            index.routeCoords[i],
            index.referenceLat
          );
          if (distance < minDistance) minDistance = distance;
        }
      }
    }
    return minDistance <= limit ? minDistance : Number.POSITIVE_INFINITY;
  }

  /** Computes the direct distance between two lon/lat points in meters. */
  function pointToPointDistanceMeters(pointA, pointB) {
    const isValidPoint = (point) =>
      Array.isArray(point) &&
      point.length >= 2 &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1]);
    if (!isValidPoint(pointA) || !isValidPoint(pointB)) {
      return Number.POSITIVE_INFINITY;
    }
    const referenceLat = (pointA[1] + pointB[1]) / 2;
    const a = projectLonLatToMeters(pointA, referenceLat);
    const b = projectLonLatToMeters(pointB, referenceLat);
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  /** Converts a meter padding value to degree deltas around a latitude. */
  function metersToDegreePadding(latitude, meters) {
    const latPadding = meters / 111320;
    const cosLat = Math.cos(toRadians(latitude));
    const lngPadding = meters / (111320 * Math.max(cosLat, 0.01));
    return { latPadding, lngPadding };
  }

  /** Computes a [minLng, minLat, maxLng, maxLat] bbox from route coordinates. */
  function computeBbox(coordinates) {
    if (!coordinates.length) return null;
    let minLng = coordinates[0][0];
    let minLat = coordinates[0][1];
    let maxLng = coordinates[0][0];
    let maxLat = coordinates[0][1];

    for (const coord of coordinates) {
      minLng = Math.min(minLng, coord[0]);
      minLat = Math.min(minLat, coord[1]);
      maxLng = Math.max(maxLng, coord[0]);
      maxLat = Math.max(maxLat, coord[1]);
    }

    return [minLng, minLat, maxLng, maxLat];
  }

  /**
   * Snaps a bbox to a grid of `gridDeg` cells so similar routes share the same
   * bounding box URL. With the Worker's edge cache (caches.default keyed on
   * URL), this dramatically improves hit rate as the user pans / reloads
   * routes within the same area, at the cost of a small over-fetch.
   */
  function quantizeBbox(bbox, gridDeg) {
    if (
      !Array.isArray(bbox) ||
      bbox.length !== 4 ||
      !bbox.every(Number.isFinite) ||
      bbox[0] > bbox[2] ||
      bbox[1] > bbox[3]
    ) {
      // 不正形状 (長さ不正 / NaN / min>max) を null で弾き、不正な
      // URL クエリの組み立てを防ぐ。
      return null;
    }
    const step = Number.isFinite(gridDeg) && gridDeg > 0 ? gridDeg : 0.01;
    return [
      Math.floor(bbox[0] / step) * step,
      Math.floor(bbox[1] / step) * step,
      Math.ceil(bbox[2] / step) * step,
      Math.ceil(bbox[3] / step) * step
    ];
  }

  /** Expands a bbox by a meter padding converted around the route center latitude. */
  function expandBbox(bbox, meters) {
    if (!bbox) return null;
    const [, minLat, , maxLat] = bbox;
    const centerLat = (minLat + maxLat) / 2;
    const padding = metersToDegreePadding(centerLat, meters);
    return [
      bbox[0] - padding.lngPadding,
      bbox[1] - padding.latPadding,
      bbox[2] + padding.lngPadding,
      bbox[3] + padding.latPadding
    ];
  }

  /** Computes the initial bearing in degrees [0, 360) from one lon/lat point to another. */
  function bearingDegrees(from, to) {
    if (
      !Array.isArray(from) || from.length < 2 || !Number.isFinite(from[0]) || !Number.isFinite(from[1]) ||
      !Array.isArray(to) || to.length < 2 || !Number.isFinite(to[0]) || !Number.isFinite(to[1])
    ) {
      return null;
    }
    const φ1 = toRadians(from[1]);
    const φ2 = toRadians(to[1]);
    const Δλ = toRadians(to[0] - from[0]);
    const x = Math.sin(Δλ) * Math.cos(φ2);
    const y = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    const θ = Math.atan2(x, y);
    return ((θ * 180) / Math.PI + 360) % 360;
  }

  /** Returns true if `target` bearing is within ±halfConeDeg of `heading` bearing. */
  function isWithinHeadingDeg(heading, target, halfConeDeg) {
    if (!Number.isFinite(heading) || !Number.isFinite(target) || !Number.isFinite(halfConeDeg)) {
      return false;
    }
    const diff = (((target - heading) + 540) % 360) - 180;
    return Math.abs(diff) <= halfConeDeg;
  }

  /** Returns cumulative meters [0, d1, d1+d2, ...] from the start of the route to each vertex. */
  function cumulativeDistancesMeters(coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length === 0) return [];
    const out = [0];
    for (let i = 1; i < coordinates.length; i += 1) {
      out.push(out[i - 1] + pointToPointDistanceMeters(coordinates[i - 1], coordinates[i]));
    }
    return out;
  }

  /**
   * Projects a lon/lat point onto a polyline route and returns the closest segment
   * along with cumulative meters from the start, perpendicular meters off the route,
   * and side ('L' / 'R' / 'C') relative to the local direction of travel.
   *
   * The route is interpreted as the direction-of-travel order (start -> goal).
   * `cumulative`, when provided, must match `cumulativeDistancesMeters(coordinates)`
   * and is reused to avoid recomputing the prefix sum on every call.
   */
  function routeProjection(point, coordinates, cumulative) {
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
    if (
      !Array.isArray(point) || point.length < 2 ||
      !Number.isFinite(point[0]) || !Number.isFinite(point[1])
    ) {
      return null;
    }

    const referenceLat = meanLatitude(coordinates);
    const projected = coordinates.map((coord) => projectLonLatToMeters(coord, referenceLat));
    const p = projectLonLatToMeters(point, referenceLat);

    let bestIndex = -1;
    let bestT = 0;
    let bestPerp = Number.POSITIVE_INFINITY;

    for (let i = 1; i < projected.length; i += 1) {
      const a = projected[i - 1];
      const b = projected[i];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const ab2 = abx * abx + aby * aby;
      if (ab2 === 0) continue;
      const apx = p[0] - a[0];
      const apy = p[1] - a[1];
      const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / ab2));
      const closestX = a[0] + abx * t;
      const closestY = a[1] + aby * t;
      const perp = Math.hypot(p[0] - closestX, p[1] - closestY);
      if (perp < bestPerp) {
        bestPerp = perp;
        bestIndex = i - 1;
        bestT = t;
      }
    }

    if (bestIndex < 0) return null;

    const cum = Array.isArray(cumulative) && cumulative.length === coordinates.length
      ? cumulative
      : cumulativeDistancesMeters(coordinates);
    const segLen = cum[bestIndex + 1] - cum[bestIndex];
    const alongMeters = cum[bestIndex] + segLen * bestT;

    const a = projected[bestIndex];
    const b = projected[bestIndex + 1];
    const fx = b[0] - a[0];
    const fy = b[1] - a[1];
    const closestX = a[0] + fx * bestT;
    const closestY = a[1] + fy * bestT;
    const ox = p[0] - closestX;
    const oy = p[1] - closestY;
    const cross = fx * oy - fy * ox;
    let side = 'C';
    if (cross > 0) side = 'L';
    else if (cross < 0) side = 'R';

    return {
      segmentIndex: bestIndex,
      alongMeters,
      perpMeters: bestPerp,
      side
    };
  }

  /**
   * Douglas-Peucker line simplification (iterative; meter-tolerance).
   * GPX route を /api/supply-points の route= query param に乗せる前に
   * decimate するため (URL 上限 8KB 制限内に収めつつ、shop の "ルート
   * からの距離" 計算精度はほぼ保持)。
   *
   * - coords: [[lon, lat], ...]
   * - toleranceMeters: 許容垂直距離 (m)。100m なら 5000 vertices → ~200-500
   *   程度に圧縮される (路線複雑度依存)。
   * - 戻り値: decimate 後の同形式配列 (新規 array)。
   * - 2 点以下なら原配列をそのまま返す。
   */
  function simplifyDouglasPeucker(coords, toleranceMeters) {
    if (!Array.isArray(coords) || coords.length <= 2 || !(toleranceMeters > 0)) {
      return coords.slice();
    }
    const referenceLat = meanLatitude(coords);
    const projected = coords.map((c) => projectLonLatToMeters(c, referenceLat));
    const n = coords.length;
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length > 0) {
      const [s, e] = stack.pop();
      if (e - s < 2) continue;
      const a = projected[s];
      const b = projected[e];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const ab2 = abx * abx + aby * aby;
      let maxD = -1;
      let maxIdx = s + 1;
      for (let i = s + 1; i < e; i += 1) {
        const p = projected[i];
        let d;
        if (ab2 === 0) {
          const dx = p[0] - a[0];
          const dy = p[1] - a[1];
          d = Math.hypot(dx, dy);
        } else {
          const apx = p[0] - a[0];
          const apy = p[1] - a[1];
          let t = (apx * abx + apy * aby) / ab2;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const cx = a[0] + abx * t;
          const cy = a[1] + aby * t;
          d = Math.hypot(p[0] - cx, p[1] - cy);
        }
        if (d > maxD) { maxD = d; maxIdx = i; }
      }
      if (maxD > toleranceMeters) {
        keep[maxIdx] = 1;
        stack.push([s, maxIdx]);
        stack.push([maxIdx, e]);
      }
    }
    const out = [];
    for (let i = 0; i < n; i += 1) {
      if (keep[i]) out.push(coords[i]);
    }
    return out;
  }

  return {
    computeBbox,
    expandBbox,
    quantizeBbox,
    pointToPointDistanceMeters,
    pointToRouteDistanceMeters,
    buildRouteSegmentIndex,
    distanceToIndexedRouteMeters,
    MAX_INDEX_ENTRIES,
    bearingDegrees,
    isWithinHeadingDeg,
    cumulativeDistancesMeters,
    routeProjection,
    simplifyDouglasPeucker
  };
});
