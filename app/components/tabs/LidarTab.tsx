'use client';

// Вкладка лидара Delta-2A: полярная визуализация облака точек + диагностика.
// Основной канал - WebSocket ws://<esp>:81 (push каждого завершённого оборота,
// ~5-10 об/с у лидара, браузер подключается напрямую, как к камере). Пока WS не
// открыт/недоступен - HTTP-фоллбэк на GET /api/lidar раз в 500 мс.
// Точки рисуются на canvas со шлейфом затухания - предыдущие обороты плавно гаснут.

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLidarScan } from '@/lib/esp32-client';
import {
  LIDAR_MAX_RANGE_MM,
  LIDAR_POINT_LIMIT_DEFAULT,
  LIDAR_POLL_INTERVAL_MS,
  LIDAR_WS_URL,
} from '@/lib/constants';
import type { LidarPoint, LidarScan } from '@/types';

const RANGE_OPTIONS_M = [3, 6, 9];
const LIMIT_OPTIONS = [180, 360, LIDAR_POINT_LIMIT_DEFAULT];

// Повторная попытка WebSocket после разрыва (фоллбэк-поллинг работает и без WS)
const WS_RETRY_INTERVAL_MS = 5000;
// Диагностический HTTP-пробу при живом WS: WS молчит, когда лидар молчит, а
// ответ /api/lidar несёт ready/bytes_uart для предупреждения «лидар молчит»
const WS_PROBE_INTERVAL_MS = 3000;

// Шлейф: каждый кадр перерисовываем историю оборотов с затуханием по возрасту.
// (Не "заливка затуханием": при опросе раз в 500мс старый скан угасал бы до нуля
// между обновлениями - точки мигали бы стробоскопом.)
const HISTORY_MS = 2500; // глубина шлейфа, мс
const MAX_HISTORY = 12;  // максимум оборотов в истории

interface ScanEntry {
  pts: LidarPoint[];
  at: number; // performance.now() момента получения
}

// Цвет точки по относительной дистанции: зелёный (близко) -> жёлтый -> красный (далеко)
function distanceColor(ratio: number): string {
  const clamped = Math.min(Math.max(ratio, 0), 1);
  return `hsl(${Math.round(120 * (1 - clamped))} 100% 55%)`;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-white/5 rounded-lg px-3 py-2">
      <div className="text-xs text-gray-400">{label}</div>
      <div className="text-cyan-300 text-lg font-bold">{value}</div>
    </div>
  );
}

export function LidarTab() {
  const [scan, setScan] = useState<LidarScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [source, setSource] = useState<'ws' | 'http'>('http');
  const [limit, setLimit] = useState(LIDAR_POINT_LIMIT_DEFAULT);
  const [rangeM, setRangeM] = useState(9);
  const [mirror, setMirror] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const gridCanvasRef = useRef<HTMLCanvasElement>(null);
  const pointsCanvasRef = useRef<HTMLCanvasElement>(null);

  // Данные и настройки для циклов отрисовки/опроса (refs, чтобы не пересоздавать RAF)
  const historyRef = useRef<ScanEntry[]>([]);
  const lastRevRef = useRef(-1);     // дедупликация: один оборот может прийти повторно
  const pausedRef = useRef(false);
  const pausedAtRef = useRef(0);     // замораживает возраст шлейфа на паузе
  const geometryRef = useRef({ size: 0, rangeMm: LIDAR_MAX_RANGE_MM, mirror: false });

  // Сетка: кольца по метрам, лучи каждые 30°, робот в центре (нос по 0°)
  const drawGrid = useCallback(() => {
    const canvas = gridCanvasRef.current;
    const { size, rangeMm } = geometryRef.current;
    if (!canvas || size <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 28; // место под подписи колец
    const meters = Math.max(1, Math.round(rangeMm / 1000));

    ctx.lineWidth = 1;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';

    for (let m = 1; m <= meters; m++) {
      const r = (m / meters) * radius;
      ctx.strokeStyle = 'rgba(0, 217, 255, 0.15)';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(160, 190, 210, 0.7)';
      ctx.fillText(`${m}м`, cx + 14, cy - r + 12);
    }

    for (let a = 0; a < 360; a += 30) {
      const rad = (a * Math.PI) / 180;
      const dx = Math.sin(rad);
      const dy = -Math.cos(rad); // 0° - вверх (нос робота), углы по часовой
      ctx.strokeStyle = a % 90 === 0 ? 'rgba(0, 217, 255, 0.35)' : 'rgba(0, 217, 255, 0.10)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + dx * radius, cy + dy * radius);
      ctx.stroke();
      if (a % 90 === 0) {
        ctx.fillStyle = 'rgba(0, 217, 255, 0.8)';
        ctx.fillText(`${a}°`, cx + dx * (radius + 14), cy + dy * (radius + 14) + 4);
      }
    }

    ctx.fillStyle = '#00d9ff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx - 8, cy + 8);
    ctx.lineTo(cx + 8, cy + 8);
    ctx.closePath();
    ctx.fill();
  }, []);

  const clearPoints = useCallback(() => {
    const canvas = pointsCanvasRef.current;
    const { size } = geometryRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx || size <= 0) return;
    ctx.clearRect(0, 0, size, size);
  }, []);

  // Отрисовка одного оборота (точки по углу/дистанции)
  const drawScanPoints = useCallback((pts: LidarPoint[], ctx: CanvasRenderingContext2D) => {
    const { size, rangeMm, mirror: needMirror } = geometryRef.current;
    if (size <= 0) return;

    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 28;

    for (const [angleDeg, distMm] of pts) {
      if (distMm <= 0 || distMm > rangeMm) continue;
      const rad = (angleDeg * Math.PI) / 180;
      const r = (distMm / rangeMm) * radius;
      const sx = Math.sin(rad);
      const sy = -Math.cos(rad);
      const x = needMirror ? cx - sx * r : cx + sx * r;
      const y = cy + sy * r;
      ctx.fillStyle = distanceColor(distMm / rangeMm);
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }, []);

  // Синхронизация refs
  useEffect(() => {
    pausedRef.current = paused;
    if (paused) pausedAtRef.current = performance.now(); // шлейф замирает на паузе
  }, [paused]);

  // Новый оборот -> в историю. WS-push и HTTP-пробу могут пересечься, HTTP-кадр
  // бывает устаревшим (пришёл после свежего WS-push), а после ребута ESP32
  // счётчик revolutions обнуляется - учитываем все три случая.
  useEffect(() => {
    if (!scan?.pts) return;
    const rev = scan.revolutions ?? -1;
    if (rev === -1) return;
    if (rev === lastRevRef.current) return;                              // дубликат
    if (rev < lastRevRef.current && lastRevRef.current - rev <= 10) return; // устаревший кадр
    lastRevRef.current = rev;                                            // (в т.ч. ребут: скачок назад)
    historyRef.current.push({ pts: scan.pts, at: performance.now() });
    if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift();
  }, [scan]);

  // Геометрия (масштаб/зеркало): перерисовать сетку, сбросить шлейф
  useEffect(() => {
    geometryRef.current.rangeMm = rangeM * 1000;
    geometryRef.current.mirror = mirror;
    drawGrid();
    clearPoints();
    historyRef.current = [];
    lastRevRef.current = -1;
  }, [rangeM, mirror, drawGrid, clearPoints]);

  // Размер canvas следит за контейнером
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver((entries) => {
      const width = Math.floor(entries[0].contentRect.width);
      if (width <= 0) return;
      geometryRef.current.size = width;
      drawGrid();
      const canvas = pointsCanvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        canvas.width = width * dpr;
        canvas.height = width * dpr;
        const ctx = canvas.getContext('2d');
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      historyRef.current = []; // геометрия изменилась - старые обороты несовместимы
      lastRevRef.current = -1;
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, [drawGrid]);

  // Цикл отрисовки: каждый кадр рисуем историю оборотов с альфой по возрасту
  useEffect(() => {
    let rafId = 0;
    const loop = () => {
      const ctx = pointsCanvasRef.current?.getContext('2d');
      const { size } = geometryRef.current;
      if (ctx && size > 0) {
        const now = pausedRef.current ? pausedAtRef.current : performance.now();
        ctx.clearRect(0, 0, size, size);
        for (const entry of historyRef.current) {
          const t = (now - entry.at) / HISTORY_MS;
          if (t >= 1) continue;
          // свежий оборот ~1.0, старый -> 0.05; степенная кривая = плавное затухание
          ctx.globalAlpha = Math.pow(1 - t, 1.5) * 0.95 + 0.05;
          drawScanPoints(entry.pts, ctx);
        }
        ctx.globalAlpha = 1;
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [drawScanPoints]);

  // Поток данных: WebSocket (push оборотов, формат JSON тот же, что /api/lidar)
  // с HTTP-фоллбэком. Частый поллинг работает, пока WS не открыт; когда открыт -
  // поллинг замедляется до диагностического проба раз в 3с (WS не пушит ничего,
  // если лидар молчит, а HTTP-ответ несёт ready/bytes_uart для предупреждения).
  // При разрыве WS возвращаемся к частому поллингу и раз в 5с пробуем WS снова.
  // Пауза и скрытая вкладка - канал глушится.
  useEffect(() => {
    if (paused) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let httpTimer: ReturnType<typeof setInterval> | null = null;
    let wsRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let busy = false;

    const stopHttp = () => {
      if (httpTimer) {
        clearInterval(httpTimer);
        httpTimer = null;
      }
    };

    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = await fetchLidarScan(limit);
        if (!closed) {
          setScan(data);
          setError(null);
        }
      } catch (err) {
        if (!closed) setError(err instanceof Error ? err.message : String(err));
      } finally {
        busy = false;
      }
    };

    const startHttp = (intervalMs: number) => {
      if (closed) return;
      stopHttp();
      httpTimer = setInterval(tick, intervalMs);
    };

    const connectWs = () => {
      if (closed || ws) return;
      const socket = new WebSocket(LIDAR_WS_URL);
      ws = socket;

      socket.onopen = () => {
        if (closed || ws !== socket) {
          socket.close();
          return;
        }
        setSource('ws');
        setError(null);
        startHttp(WS_PROBE_INTERVAL_MS); // редкий проб-диагностика вместо частого поллинга
        socket.send(JSON.stringify({ limit })); // плотность точек на сервере
      };

      socket.onmessage = (ev) => {
        // Скрытая вкладка: кадры приходят, но не разбираются (мимо React)
        if (closed || document.hidden) return;
        try {
          const data = JSON.parse(ev.data as string) as LidarScan;
          setScan(data);
        } catch {
          // мусорный кадр - пропускаем, следующий придёт через ~130 мс
        }
      };

      // onerror всегда сопровождается onclose, обрабатываем закрытие в одном месте
      const onDown = () => {
        if (closed || ws !== socket) return;
        ws = null;
        setSource('http');
        void tick();
        startHttp(LIDAR_POLL_INTERVAL_MS);
        wsRetryTimer = setTimeout(connectWs, WS_RETRY_INTERVAL_MS);
      };
      socket.onclose = onDown;
      socket.onerror = onDown;
    };

    setSource('http');
    void tick(); // сразу частым HTTP-поллингом, WS перехватит канал после рукопожатия
    startHttp(LIDAR_POLL_INTERVAL_MS);
    connectWs();

    return () => {
      closed = true;
      stopHttp();
      if (wsRetryTimer) clearTimeout(wsRetryTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
        ws = null;
      }
    };
  }, [paused, limit]);

  // Переключение зеркальности клавишей M (лат) / М (рус) - ориентация зависит от монтажа лидара
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'm' || key === 'ь') setMirror((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Статус линии данных
  const noBytes = (scan?.bytes_uart ?? 0) === 0 && scan !== null;
  const isStale = scan?.ready === true && (scan?.age_ms ?? 0) > 2000;
  let statusTitle = '⏳ Ожидание данных…';
  let statusHint = 'Первый оборот собирается 1-2 секунды после старта лидара.';
  let statusClass = 'bg-white/5 border-white/10 text-gray-300';
  if (error && !scan) {
    statusTitle = '❌ Нет связи с ESP32';
    statusHint = error;
    statusClass = 'bg-red-500/10 border-red-500/30 text-red-300';
  } else if (noBytes) {
    statusTitle = '⚠ Лидар молчит';
    statusHint = 'Проверьте питание VCC +5 В и мотора M+/M− 3,3 В, провод TX лидара → GPIO47, общий GND.';
    statusClass = 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300';
  } else if (isStale) {
    statusTitle = '⚠ Оборот не обновляется';
    statusHint = 'Лидар отвечает, но обороты перестали приходить - проверьте вращение башенки (ошибки скорости в Serial).';
    statusClass = 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300';
  } else if (scan?.ready) {
    statusTitle = '✅ Данные обновляются';
    statusHint = `Приём: GPIO${scan.rx_pin}, ${scan.baud} бод`;
    statusClass = 'bg-green-500/10 border-green-500/30 text-green-300';
  }

  return (
    <div className="animate-fade-in">
      <div className="bg-white/5 rounded-xl p-6 mb-6 border border-white/10">
        <h2 className="text-cyan-400 text-2xl mb-6 border-b-2 border-cyan-400 pb-3">📡 Лидар Delta-2A</h2>

        {/* Управление */}
        <div className="flex flex-wrap items-center gap-3 mb-5">
          <button
            onClick={() => setPaused((v) => !v)}
            className={`py-2 px-5 rounded-lg font-bold cursor-pointer transition-all duration-300 ${
              paused
                ? 'bg-green-500/20 border-2 border-green-400 text-green-300 hover:bg-green-500/30'
                : 'bg-white/10 border-2 border-white/20 text-gray-300 hover:bg-white/15'
            }`}
          >
            {paused ? '▶ Продолжить' : '⏸ Пауза'}
          </button>

          <label className="flex items-center gap-2 text-sm text-gray-400">
            Масштаб
            <select
              value={rangeM}
              onChange={(e) => setRangeM(Number(e.target.value))}
              className="bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white cursor-pointer"
            >
              {RANGE_OPTIONS_M.map((m) => (
                <option key={m} value={m}>{m} м</option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-sm text-gray-400">
            Точек
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white cursor-pointer"
            >
              {LIMIT_OPTIONS.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>

          <button
            onClick={() => setMirror((v) => !v)}
            className={`py-2 px-5 rounded-lg font-bold cursor-pointer transition-all duration-300 ${
              mirror
                ? 'bg-cyan-400/20 border-2 border-cyan-400 text-cyan-300'
                : 'bg-white/10 border-2 border-white/20 text-gray-300 hover:bg-white/15'
            }`}
          >
            ↔ Зеркало {mirror ? 'вкл' : 'выкл'} (M)
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Радар: снизу точки со шлейфом, сверху сетка */}
          <div
            ref={containerRef}
            className="lg:col-span-2 relative aspect-square w-full max-w-[560px] mx-auto"
          >
            <canvas
              ref={pointsCanvasRef}
              className="absolute inset-0 w-full h-full rounded-xl"
              style={{ background: '#040d18' }}
            />
            <canvas ref={gridCanvasRef} className="absolute inset-0 w-full h-full rounded-xl" />
          </div>

          {/* Статус и статистика */}
          <div className="flex flex-col gap-4">
            <div className={`rounded-lg p-4 border ${statusClass}`}>
              <div className="font-bold">{statusTitle}</div>
              <div className="text-sm opacity-80 mt-1 break-words">{statusHint}</div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Stat label="Скорость вращения" value={scan?.rps != null ? `${scan.rps.toFixed(2)} об/с` : '—'} />
              <Stat label="Точек/оборот" value={scan?.points ?? '—'} />
              <Stat label="Канал" value={source === 'ws' ? '⚡ WebSocket' : 'HTTP-поллинг'} />
              <Stat label="Мин. дистанция" value={scan?.min_mm != null ? `${(scan.min_mm / 1000).toFixed(2)} м` : '—'} />
              <Stat label="Макс. дистанция" value={scan?.max_mm != null ? `${(scan.max_mm / 1000).toFixed(2)} м` : '—'} />
              <Stat label="Возраст данных" value={scan?.age_ms != null ? `${scan.age_ms} мс` : '—'} />
              <Stat label="Оборотов" value={scan?.revolutions ?? '—'} />
              <Stat label="Кадров OK" value={scan?.frames_ok ?? '—'} />
              <Stat
                label="Ошибки CRC/длины"
                value={scan ? `${scan.checksum_errors ?? 0} / ${scan.length_errors ?? 0}` : '—'}
              />
            </div>

            <div className="text-xs text-gray-500 leading-relaxed">
              Норма: скорость 4–10 об/с, ошибки CRC = 0. Цвет точки: зелёный — близко, красный — далеко.
              Если картинка зеркальная относительно комнаты — кнопка «Зеркало» или клавиша M.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
