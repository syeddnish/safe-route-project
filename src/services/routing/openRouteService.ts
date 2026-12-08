// OpenRouteService Provider Implementation
import { IRoutingProvider, RouteRequestParams } from './routingProvider';
import { RoutingResponse, RouteAlternative, RouteWaypoint, GeoCoordinate } from '../../types/route';

interface ORSErrorPayload {
  error?: { message?: string };
  message?: string;
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  // ORS error bodies are not guaranteed to be JSON. Read them as text first
  // so a non-JSON error cannot trigger a second, misleading parsing failure.
  try {
    const text = await response.text();
    if (!text) return fallback;
    try {
      const payload = JSON.parse(text) as ORSErrorPayload;
      return payload.error?.message || payload.message || fallback;
    } catch {
      return text.slice(0, 500);
    }
  } catch {
    return fallback;
  }
}

function isCoordinatePair(value: unknown): value is GeoCoordinate {
  return Array.isArray(value) &&
    value.length === 2 &&
    value.every((part) => typeof part === 'number' && Number.isFinite(part)) &&
    value[0] >= -180 && value[0] <= 180 &&
    value[1] >= -90 && value[1] <= 90;
}

export class OpenRouteServiceProvider implements IRoutingProvider {
  public readonly id = 'openrouteservice';
  public readonly name = 'OpenRouteService (Live API)';
  public readonly isIllustrativeDemo = false;

  private apiKey: string;
  private baseUrl = 'https://api.openrouteservice.org';

  constructor(apiKey: string) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('OpenRouteService API key is missing. Please configure VITE_OPENROUTESERVICE_API_KEY.');
    }
    this.apiKey = apiKey.trim();
  }

  public async calculateRoutes(params: RouteRequestParams): Promise<RoutingResponse> {
    const { origin, destination, originName, destinationName } = params;
    if (!isCoordinatePair(origin) || !isCoordinatePair(destination)) {
      throw new Error('Origin and destination must be valid [longitude, latitude] coordinates.');
    }
    if (origin[0] === destination[0] && origin[1] === destination[1]) {
      throw new Error('Choose distinct origin and destination locations.');
    }

    const url = `${this.baseUrl}/v2/directions/foot-walking/geojson`;
    const body = {
      coordinates: [origin, destination],
      alternative_routes: { target_count: 2, weight_factor: 1.4 },
      elevation: false,
      instructions: true,
      preference: 'recommended',
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: this.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const detail = await readErrorMessage(
        response,
        response.statusText || 'The routing provider returned an error.'
      );
      // Do not include request headers or the API key in thrown errors.
      throw new Error(`OpenRouteService HTTP ${response.status}: ${detail}`);
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new Error('OpenRouteService returned an unreadable route response.');
    }

    if (!Array.isArray(data?.features) || data.features.length === 0) {
      throw new Error('No route found between the specified coordinates.');
    }

    const originWaypoint: RouteWaypoint = {
      name: originName || 'Origin',
      coordinates: origin,
    };
    const destinationWaypoint: RouteWaypoint = {
      name: destinationName || 'Destination',
      coordinates: destination,
    };

    const routes: RouteAlternative[] = data.features.flatMap((feature: any, index: number) => {
      const summary = feature?.properties?.summary;
      const rawCoordinates = feature?.geometry?.coordinates;
      if (
        !summary ||
        !Number.isFinite(summary.distance) ||
        summary.distance <= 0 ||
        !Number.isFinite(summary.duration) ||
        summary.duration <= 0 ||
        !Array.isArray(rawCoordinates) ||
        rawCoordinates.length < 2 ||
        !rawCoordinates.every(isCoordinatePair)
      ) {
        return [];
      }

      const coords = rawCoordinates as GeoCoordinate[];
      const steps = feature.properties?.segments?.flatMap((segment: any) => segment.steps || []) || [];
      const segments = steps.flatMap((step: any) => {
        const wayPoints = step.way_points;
        if (
          !Array.isArray(wayPoints) ||
          wayPoints.length !== 2 ||
          !Number.isInteger(wayPoints[0]) ||
          !Number.isInteger(wayPoints[1]) ||
          wayPoints[0] < 0 ||
          wayPoints[1] < wayPoints[0] ||
          wayPoints[1] >= coords.length
        ) {
          return [];
        }
        const segmentCoordinates = coords.slice(wayPoints[0], wayPoints[1] + 1);
        if (segmentCoordinates.length < 2) return [];
        return [{
          distanceMeters: Number.isFinite(step.distance) ? step.distance : 0,
          durationSeconds: Number.isFinite(step.duration) ? step.duration : 0,
          roadType: 'unknown',
          streetName: step.name || 'Street',
          safetyObservationsCount: 0,
          coordinates: segmentCoordinates,
        }];
      });

      const distanceKm = Number((summary.distance / 1000).toFixed(2));
      const durationMinutes = Math.round(summary.duration / 60);
      return [{
        id: `ors-${index}-${Date.now()}`,
        name: `OpenRouteService Route ${index + 1}`,
        preference: 'alternative',
        summary: `Via ${segments[0]?.streetName || 'main roads'} (${distanceKm} km, ${durationMinutes} mins)`,
        distanceKm,
        durationMinutes,
        geometry: { type: 'LineString', coordinates: coords },
        segments: segments.length > 0 ? segments : [{
          distanceMeters: summary.distance,
          durationSeconds: summary.duration,
          roadType: 'unknown',
          safetyObservationsCount: 0,
          coordinates: coords,
        }],
        isSampleIllustrative: false,
        routingProvider: this.name,
      }];
    });

    if (routes.length === 0) {
      throw new Error('OpenRouteService returned route features without valid geometry or metrics.');
    }

    const fastestIndex = routes.reduce(
      (bestIndex, route, index) =>
        route.durationMinutes < routes[bestIndex].durationMinutes ? index : bestIndex,
      0
    );
    const shortestIndex = routes.reduce(
      (bestIndex, route, index) =>
        route.distanceKm < routes[bestIndex].distanceKm ? index : bestIndex,
      0
    );
    routes.forEach((route, index) => {
      if (index === fastestIndex && index === shortestIndex) {
        route.preference = 'fastest_shortest';
        route.name = 'Fastest & Shortest Route (ORS)';
      } else if (index === fastestIndex) {
        route.preference = 'fastest';
        route.name = 'Fastest Route (ORS)';
      } else if (index === shortestIndex) {
        route.preference = 'shortest';
        route.name = 'Shortest Route (ORS)';
      } else {
        route.preference = 'alternative';
        route.name = `Alternative Route ${index + 1} (ORS)`;
      }
    });

    return {
      provider: this.name,
      isIllustrative: false,
      origin: originWaypoint,
      destination: destinationWaypoint,
      routes,
      notices: [
        'Distances and durations retrieved directly from OpenRouteService live API.',
        'Road safety evidence is evaluated separately; a route is not guaranteed safe.',
        'Always verify road conditions and remain vigilant in unfamiliar environments.',
      ],
    };
  }

  public async geocode(query: string): Promise<RouteWaypoint[]> {
    if (!query || query.trim().length < 3) return [];

    const url = `${this.baseUrl}/geocode/search?api_key=${encodeURIComponent(this.apiKey)}&text=${encodeURIComponent(query.trim())}&size=5`;
    const response = await fetch(url);
    if (!response.ok) {
      // Keep the API key out of the user-facing error.
      throw new Error(`OpenRouteService location search failed: HTTP ${response.status}.`);
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new Error('OpenRouteService returned an unreadable location-search response.');
    }

    return (Array.isArray(data?.features) ? data.features : [])
      .filter((feature: any) =>
        typeof feature.properties?.label === 'string' &&
        isCoordinatePair(feature.geometry?.coordinates)
      )
      .map((feature: any) => ({
        name: feature.properties.label,
        address: feature.properties.locality || feature.properties.country,
        coordinates: feature.geometry.coordinates as GeoCoordinate,
      }));
  }
}
