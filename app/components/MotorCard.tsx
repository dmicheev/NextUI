'use client';

import { useEffect, useState } from 'react';
import { setMotors } from '@/lib/esp32-client';
import { useToast } from '@/context/ToastContext';
import { useRobot } from '@/context/RobotContext';
import { constrain } from '@/lib/joystick-algorithms';
import { MOTOR_SPEED_MIN, MOTOR_SPEED_MAX } from '@/lib/constants';
import type { MotorId, PartialMotorSpeeds } from '@/types';

interface MotorCardProps {
  motorId: MotorId;
  speed: number;
}

// Сторона робота для подсказки (связки серво↔мотор см. AGENTS.md)
const MOTOR_SIDE: Record<MotorId, string> = {
  A: 'правое колесо',
  B: 'левое колесо',
  C: 'левое колесо',
  D: 'правое колесо',
};

export function MotorCard({ motorId, speed }: MotorCardProps) {
  const field = `motor${motorId}` as keyof PartialMotorSpeeds;

  // Локальное значение слайдера и текст поля ввода (строкой, чтобы можно было
  // свободно набирать "-255"; валидация и зажим диапазона — при отправке)
  const [value, setValue] = useState(speed);
  const [text, setText] = useState(String(speed));
  const [isApplying, setIsApplying] = useState(false);
  const { showError, showSuccess } = useToast();
  const { updateMotors } = useRobot();

  // Синхронизация с контекстом: загрузка реальных скоростей с робота, «Стоп все»
  useEffect(() => {
    setValue(speed);
    setText(String(speed));
  }, [speed]);

  // Отправляется ТОЛЬКО этот мотор - остальные продолжают крутиться
  const applySpeed = async (target: number) => {
    const newSpeed = constrain(target, MOTOR_SPEED_MIN, MOTOR_SPEED_MAX);
    setIsApplying(true);
    try {
      await setMotors({ [field]: newSpeed });
      setValue(newSpeed);
      setText(String(newSpeed));
      updateMotors({ [field]: newSpeed });
      showSuccess(`Motor ${motorId}: скорость ${newSpeed} (остальные моторы не тронуты)`);
    } catch (error) {
      console.error(`[MotorCard] Error setting motor ${motorId}:`, error);
      showError(`Не удалось установить скорость Motor ${motorId}: ` + (error instanceof Error ? error.message : 'Неизвестная ошибка'));
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="bg-white/8 rounded-xl p-5 border border-white/10">
      <h3 className="text-red-400 text-lg font-bold mb-1">Motor {motorId}</h3>
      <div className="text-xs text-gray-400 mb-4">{MOTOR_SIDE[motorId]}</div>

      <div className="text-center text-xl font-bold text-green-400 mb-4">
        Скорость: {value}
      </div>

      <label className="block mb-2 text-sm text-gray-400">Точная настройка скорости:</label>
      <input
        type="range"
        min={MOTOR_SPEED_MIN}
        max={MOTOR_SPEED_MAX}
        value={value}
        onChange={(e) => {
          const v = parseInt(e.target.value, 10);
          setValue(v);
          setText(String(v));
        }}
        // Применяем при отпускании слайдера, чтобы не спамить командами при перетаскивании
        onPointerUp={() => applySpeed(value)}
        onTouchEnd={() => applySpeed(value)}
        onKeyUp={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
            applySpeed(value);
          }
        }}
        disabled={isApplying}
        className="w-full h-3 rounded-lg outline-none appearance-none cursor-pointer disabled:opacity-50"
        style={{
          background: 'linear-gradient(to right, #ff6b6b 0%, #888 50%, #00ff88 100%)',
        }}
      />
      <div className="flex justify-between text-xs text-gray-500 mt-1 mb-4">
        <span>{MOTOR_SPEED_MIN}</span>
        <span>назад ◀ | ▶ вперёд</span>
        <span>{MOTOR_SPEED_MAX}</span>
      </div>

      <div className="flex gap-2">
        <input
          type="number"
          min={MOTOR_SPEED_MIN}
          max={MOTOR_SPEED_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              applySpeed(parseInt(text, 10));
            }
          }}
          disabled={isApplying}
          className="flex-1 py-2 px-3 border border-white/20 rounded-lg bg-white/10 text-white text-base text-center disabled:opacity-50"
        />
        <button
          onClick={() => applySpeed(parseInt(text, 10))}
          disabled={isApplying || text.trim() === '' || isNaN(parseInt(text, 10))}
          className="bg-cyan-400 text-gray-900 px-4 py-2 rounded-lg font-bold cursor-pointer transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-cyan-300"
        >
          {isApplying ? '...' : 'Применить'}
        </button>
      </div>
    </div>
  );
}
