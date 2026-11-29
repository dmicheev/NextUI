// Типы для ESP32 API

// Тип идентификатора мотора
export type MotorId = 'A' | 'B' | 'C' | 'D';

export interface ServoConfig {
  id: number;
  angle: number;
  // Параметры калибровки ESP32 в ответе /api/servo не отдаёт
  min?: number;
  max?: number;
}

export interface MotorSpeeds {
  motorA: number;
  motorB: number;
  motorC: number;
  motorD: number;
}

// Частичная команда: отсутствующие поля НЕ трогают мотор (он продолжает крутиться)
export interface PartialMotorSpeeds {
  motorA?: number;
  motorB?: number;
  motorC?: number;
  motorD?: number;
}

export interface CameraAngle {
  pan_angle: number;
  tilt_angle: number;
}

export interface CameraPWM {
  pan_pwm: number;
  tilt_pwm: number;
}

export interface SystemStatus {
  status: string;
  ip: string;
  servos_count: number;
  // Диагностика (появилась в прошивке с автопереподключением WiFi; в старой прошивке полей нет)
  wifi_connected?: boolean;
  rssi?: number;
  uptime_ms?: number;
  free_heap?: number;
  reset_reason?: string;
  // Диагностика лидара Delta-2A (в прошивках до v2.1 полей нет)
  lidar_ready?: boolean;
  lidar_rps?: number;
  lidar_bytes?: number;
  lidar_revolutions?: number;
}

// ===== Лидар Delta-2A =====

// Точка облака: [угол в градусах, дистанция в мм]
export type LidarPoint = [number, number];

// Ответ GET /api/lidar - последний завершённый оборот лидара
export interface LidarScan {
  ready: boolean;
  // Снимок на момент завершения оборота (при ready=false отсутствуют)
  rps?: number;              // скорость вращения, об/с (норма 4-10)
  min_mm?: number;
  max_mm?: number;
  points?: number;           // точек в обороте
  returned?: number;         // точек в ответе (после даунсемплинга)
  age_ms?: number;           // возраст оборота, мс
  revolutions?: number;
  bytes_uart?: number;       // 0 = линия электрически мертва
  frames_ok?: number;
  checksum_errors?: number;
  length_errors?: number;
  unknown_cmds?: number;
  rx_pin?: number;
  baud?: number;
  pts?: LidarPoint[];
}

// Ответ ESP32 содержит разные наборы полей в зависимости от эндпоинта
export interface APIResponse {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface SetServoRequest {
  id: number;
  angle: number;
}

export interface CalibrateServoRequest {
  id: number;
  min: number;
  max: number;
}

export interface SetMotorRequest extends PartialMotorSpeeds {}

export interface SetCameraAngleRequest extends CameraAngle {}

export interface SetCameraPWMRequest extends CameraPWM {}
