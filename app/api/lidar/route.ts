// API Route: GET /api/lidar?limit=N
// Последний завершённый оборот лидара Delta-2A (прокси к ESP32)

import { fetchLidarScan } from '@/lib/esp32-client';
import { proxyESP32, badRequest } from '@/lib/api-proxy';
import { LIDAR_POINT_LIMIT_DEFAULT } from '@/lib/constants';

export async function GET(request: Request) {
  const rawLimit = new URL(request.url).searchParams.get('limit');
  const limit = rawLimit !== null && rawLimit !== '' ? Number(rawLimit) : LIDAR_POINT_LIMIT_DEFAULT;

  if (Number.isNaN(limit)) {
    return badRequest(`Invalid limit parameter: ${rawLimit} (must be a number)`);
  }

  return proxyESP32(() => fetchLidarScan(limit), 'Failed to get lidar scan');
}
