'use client';

import { ServoCard } from '../ServoCard';
import { MotorCard } from '../MotorCard';
import { StopAllButton } from '../StopAllButton';
import { useRobot } from '@/context/RobotContext';
import { MOTOR_IDS } from '@/lib/constants';

const SERVO_IDS = [0, 1, 2, 3];

export function ParametersTab() {
  const { motors, servos } = useRobot();

  return (
    <div className="animate-fade-in">
      {/* Сервоприводы */}
      <div className="bg-white/5 rounded-xl p-6 mb-6 border border-white/10">
        <h2 className="text-cyan-400 text-2xl mb-6 border-b-2 border-cyan-400 pb-3">🔧 Сервоприводы</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {SERVO_IDS.map((id) => (
            <ServoCard key={id} id={id} angle={servos[`servo${id}` as keyof typeof servos]} />
          ))}
        </div>
      </div>

      {/* DC Моторы: только точная настройка скорости каждого колеса.
          Настройка одного мотора отправляет частичную команду - остальные продолжают крутиться. */}
      <div className="bg-white/5 rounded-xl p-6 mb-6 border border-white/10">
        <h2 className="text-cyan-400 text-2xl mb-6 border-b-2 border-cyan-400 pb-3">🚗 DC Моторы</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {MOTOR_IDS.map((id) => (
            <MotorCard key={id} motorId={id} speed={motors[`motor${id}` as keyof typeof motors]} />
          ))}
        </div>

        <div className="mt-6 text-center">
          <StopAllButton className="bg-red-500 text-white py-3 px-8 rounded-xl text-lg font-bold cursor-pointer transition-all duration-300 hover:bg-red-400 hover:shadow-lg hover:shadow-red-500/50" />
        </div>
      </div>
    </div>
  );
}
