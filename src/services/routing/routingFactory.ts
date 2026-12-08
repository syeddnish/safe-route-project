// Routing factory: never silently substitute illustrative routes for a requested live provider.
import { IRoutingProvider } from './routingProvider';
import { OpenRouteServiceProvider } from './openRouteService';
import { OSRMProvider } from './osrmProvider';
import { DemoRoutingProvider } from './demoRoutingProvider';

export function createRoutingProvider(): IRoutingProvider {
  const providerType = (import.meta.env.VITE_ROUTING_PROVIDER || 'demo').trim().toLowerCase();
  const orsApiKey = import.meta.env.VITE_OPENROUTESERVICE_API_KEY;
  const osrmBaseUrl = import.meta.env.VITE_OSRM_BASE_URL;

  if (providerType === 'openrouteservice') {
    if (!orsApiKey || !orsApiKey.trim()) {
      throw new Error(
        'OpenRouteService is selected, but VITE_OPENROUTESERVICE_API_KEY is missing. Add it to your local .env file and restart the development server.'
      );
    }
    return new OpenRouteServiceProvider(orsApiKey.trim());
  }

  if (providerType === 'osrm') {
    return new OSRMProvider(osrmBaseUrl || 'https://router.project-osrm.org');
  }

  if (providerType === 'demo') {
    return new DemoRoutingProvider();
  }

  throw new Error(
    `Unknown routing provider "${providerType}". Set VITE_ROUTING_PROVIDER to "openrouteservice", "osrm", or "demo".`
  );
}
