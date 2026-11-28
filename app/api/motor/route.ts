// API Route: GET/POST /api/motor
// Управление моторами (прокси к ESP32)

import { getMotors, setMotors } from '@/lib/esp32-client';
import { proxyESP32, badRequest } from '@/lib/api-proxy';
import { MOTOR_SPEED_MIN, MOTOR_SPEED_MAX } from '@/lib/constants';
import type { SetMotorRequest } from '@/types';

export async function GET() {
  return proxyESP32(getMotors, 'Failed to get motors');
}

export async function POST(request: Request) {
  const body: SetMotorRequest = await request.json();

  // Частичная команда: валидируем ТОЛЬКО указанные поля и отправляем как есть.
  // Отсутствующие поля ESP32 трактует как "не трогать" - мотор продолжает крутиться.
  const fields = ['motorA', 'motorB', 'motorC', 'motorD'] as const;
  const requested = fields.filter((f) => body[f] !== undefined);

  if (requested.length === 0) {
    return badRequest('No motor speeds provided (motorA..motorD)');
  }

  for (const field of requested) {
    const value = body[field];
    if (typeof value !== 'number' || value < MOTOR_SPEED_MIN || value > MOTOR_SPEED_MAX) {
      return badRequest(`Invalid ${field} speed (must be ${MOTOR_SPEED_MIN} to ${MOTOR_SPEED_MAX})`);
    }
  }

  return proxyESP32(() => setMotors(body), 'Failed to set motors');
}
